import { InstanceBase, InstanceStatus, type SomeCompanionConfigField } from '@companion-module/base'
import { GetConfigFields, type ModuleConfig, type ModuleSecrets } from './config.js'
import { UpdateVariableDefinitions, UpdateVariableValues, type VariablesSchema } from './variables.js'
import { UpgradeScripts } from './upgrades.js'
import { UpdateActions, type ActionsSchema } from './actions.js'
import { UpdateFeedbacks, type FeedbacksSchema } from './feedbacks.js'
import { UpdatePresets } from './presets.js'
import { grabFrame, previewStatusText, resolveFfmpeg, type PreviewImageMode, type PreviewRawImage } from './preview.js'
import {
	NvsApi,
	RECORD_COMMAND_TIMEOUT_MS,
	asBoolean,
	asNumber,
	asString,
	type NvsParams,
	type NvsResponse,
} from './nvs.js'

export type ModuleSchema = {
	config: ModuleConfig
	secrets: ModuleSecrets
	actions: ActionsSchema
	feedbacks: FeedbacksSchema
	variables: VariablesSchema
}

export type StreamState = {
	status: number
	streamType: number
	encoderNum: number
}

export type RecordState = {
	status: number
	encoderNum: number
	fileName: string
}

export type EncoderState = {
	bitrate: number
	width: number
	height: number
	framerate: number
	gop: number
	profile: number
}

export type InputState = {
	signal: boolean
	width: number
	height: number
	framerate: string
	interlaced: boolean
	channels: number
	sampleRate: number
	bitsPerSample: number
}

export type ModuleState = {
	streaming: Record<number, StreamState>
	recording: Record<number, RecordState>
	encoder: Record<number, EncoderState>
	videoSource: number
	audioSource: number
	input: InputState
	pgm: { type: number; arg1: number; arg2: number; scale: number; bgColor: string }
	multiview: { type: number; multiviewFps: number; pgmFps: number; multiviewVolume: number; pgmVolume: number }
	hlsPreview: boolean
	preview: {
		image: string
		tiles: string[]
		rawImage: PreviewRawImage | undefined
		rawTiles: PreviewRawImage[]
		at: number
		lastOkAt: number
		error: string
		status: string
		mode: PreviewImageMode
		/** Preview switched on at runtime, by the `preview_toggle` action. */
		active: boolean
		rtspPort: number
	}
	storage: { capacity: string; remain: string }
	version: { software: string; firmware: string; hardware: string }
	deviceName: string
}

const emptyStream = (): StreamState => ({ status: 0, streamType: 0, encoderNum: -1 })
const emptyRecord = (): RecordState => ({ status: 0, encoderNum: -1, fileName: '' })
const emptyEncoder = (): EncoderState => ({ bitrate: 0, width: 0, height: 0, framerate: 0, gop: 0, profile: 0 })

function createDefaultState(): ModuleState {
	return {
		streaming: { 1: emptyStream(), 2: emptyStream() },
		recording: { 1: emptyRecord(), 2: emptyRecord() },
		encoder: { 0: emptyEncoder(), 1: emptyEncoder() },
		videoSource: -1,
		audioSource: -1,
		input: {
			signal: false,
			width: 0,
			height: 0,
			framerate: '',
			interlaced: false,
			channels: 0,
			sampleRate: 0,
			bitsPerSample: 0,
		},
		pgm: { type: -1, arg1: -1, arg2: -1, scale: -1, bgColor: '' },
		multiview: { type: -1, multiviewFps: 0, pgmFps: 0, multiviewVolume: 0, pgmVolume: 0 },
		hlsPreview: false,
		preview: {
			image: '',
			tiles: [],
			rawImage: undefined,
			rawTiles: [],
			at: 0,
			lastOkAt: 0,
			error: '',
			status: 'Waiting for frame…',
			mode: 'png64',
			active: false,
			rtspPort: 0,
		},
		storage: { capacity: '', remain: '' },
		version: { software: '', firmware: '', hardware: '' },
		deviceName: '',
	}
}

function formatGigabytes(value: unknown): string {
	const megabytes = asNumber(value)
	return megabytes > 0 ? `${(megabytes / 1024).toFixed(2)} GB` : ''
}

function partitionValue(data: NvsResponse, field: 'capacity' | 'remain'): string {
	for (const [key, value] of Object.entries(data)) {
		const lower = key.toLowerCase()
		if (lower.startsWith('partition_') && lower.includes('_0_') && lower.endsWith(field)) {
			return asString(value)
		}
	}
	return ''
}

export { UpgradeScripts }

export default class ModuleInstance extends InstanceBase<ModuleSchema> {
	config!: ModuleConfig
	secrets: ModuleSecrets = {}
	readonly state: ModuleState = createDefaultState()

	api: NvsApi

	private recordingCommandInFlight = new Set<number>()
	private recordingCommandTarget = new Map<number, 0 | 1>()
	private pendingRecordingStatus = new Map<number, 0 | 1>()
	private pollTimer: NodeJS.Timeout | undefined
	private refreshTimer: NodeJS.Timeout | undefined
	private previewTimer: NodeJS.Timeout | undefined
	private previewFirstGrabTimer: NodeJS.Timeout | undefined
	private previewInFlight = false
	/** True when the module itself started the stream, so it may stop it again. */
	private previewStartedStream = false
	private polling = false
	private pollCount = 0

	constructor(internal: unknown) {
		super(internal)
		this.api = this.createApi()
	}

	private createApi(): NvsApi {
		const config = this.config
		return new NvsApi(
			{
				host: config?.host?.trim() || '127.0.0.1',
				port: Number(config?.port) || 80,
				username: config?.username?.trim() || 'admin',
				password: this.secrets?.password?.trim() || '0000',
				apiPassword: this.secrets?.apiPassword?.trim() || '000000',
				channel: Number(config?.channel) || 0,
			},
			(level, message) => this.log(level, message),
		)
	}

	async init(config: ModuleConfig, _isFirstInit: boolean, secrets: ModuleSecrets): Promise<void> {
		this.config = config
		this.secrets = secrets ?? {}
		this.api = this.createApi()

		this.updateActions()
		this.updateFeedbacks()
		this.updateVariableDefinitions()
		this.updatePresets()

		this.updateStatus(InstanceStatus.Connecting)
		await this.connect()
	}

	/**
	 * Grabs one frame of the RTSP stream at a fixed interval. The device exposes no snapshot
	 * endpoint, so a decoder (ffmpeg) is needed; the frame is published to the `video_preview`
	 * feedback, which draws it as the button image.
	 */
	private startPreview(firstGrabDelayMs = 0): void {
		this.stopPreview()
		// The configuration only sets the initial state (see connect); the toggle action owns it at runtime.
		if (!this.state.preview.active) return

		const configured = Number(this.config.previewInterval)
		const interval = Number.isFinite(configured) && configured > 0 ? Math.max(configured, 2000) : 10000

		this.state.preview.mode = this.previewImageMode()
		this.log(
			'info',
			`Preview: refresh every ${Math.round(interval / 1000)} s via ${resolveFfmpeg(this.config.ffmpegPath)} (${this.state.preview.mode})`,
		)
		if (firstGrabDelayMs > 0) {
			// Let the device bring its RTSP server up before asking for a frame.
			this.previewFirstGrabTimer = setTimeout(() => {
				this.previewFirstGrabTimer = undefined
				void this.refreshPreview()
			}, firstGrabDelayMs)
		} else {
			void this.refreshPreview()
		}
		this.previewTimer = setInterval(() => {
			void this.refreshPreview()
		}, interval)
	}

	/** Turns the preview on or off. Turning it on starts the RTSP stream when the device is idle. */
	async setPreviewActive(active: boolean): Promise<void> {
		const preview = this.state.preview
		if (preview.active === active) {
			this.log('info', `Preview: already ${active ? 'on' : 'off'}`)
			return
		}

		preview.active = active

		if (!active) {
			this.stopPreview()
			this.applyPreviewFailure('preview turned off')
			await this.releasePreviewStream()
			this.log('info', 'Preview: turned off')
			return
		}

		await this.ensurePreviewStream()
		// The device needs a few seconds before its RTSP server answers.
		this.startPreview(6000)
		this.log('info', 'Preview: turned on')
	}

	async togglePreview(): Promise<void> {
		await this.setPreviewActive(!this.state.preview.active)
	}

	/**
	 * The preview needs the device RTSP server, which only runs while a stream is active. When the
	 * device is idle the module starts the main RTSP stream itself and remembers that it did, so a
	 * preview switch-off never stops a stream the user started for other reasons.
	 */
	private async ensurePreviewStream(): Promise<void> {
		if (!this.streamingActive()) {
			try {
				// Starting a stream takes several seconds on this firmware, longer than the default timeout.
				await this.api.call(
					'APPS_SET_STREAMING_STATUS',
					{ StreamNum: 1, EncoderNum: 0, StreamType: 0, Status: 1 },
					30000,
				)
			} catch (error) {
				this.log(
					'warn',
					`Preview: the RTSP start call did not answer cleanly (${error instanceof Error ? error.message : String(error)})`,
				)
			}

			// The device can apply the start after the call returned or timed out, so the real state decides.
			this.previewStartedStream = await this.waitForStreaming(true, 10000)
			if (this.previewStartedStream) this.log('info', 'Preview: started the main RTSP stream for the preview')
			else this.log('warn', 'Preview: the main RTSP stream did not start, frames will not arrive')
			this.refreshSoon()
		} else {
			this.previewStartedStream = false
		}

		// Use the port the device actually serves RTSP on, when it reports one.
		try {
			const rtsp = await this.api.call('APPS_GET_RTSP_PROPERTY', { StreamNum: 1 })
			const port = asNumber(rtsp['RtspPort'])
			this.state.preview.rtspPort = port > 0 && port <= 65535 ? port : 0
			if (this.state.preview.rtspPort > 0) {
				this.log('debug', `Preview: device RTSP port is ${this.state.preview.rtspPort}`)
			}
		} catch (error) {
			this.log(
				'debug',
				`Preview: RTSP properties unavailable (${error instanceof Error ? error.message : String(error)})`,
			)
		}
	}

	private async waitForStreaming(status: boolean, timeoutMs: number): Promise<boolean> {
		const expected = status ? 1 : 0
		const started = Date.now()

		while (Date.now() - started < timeoutMs) {
			try {
				const current = await this.api.call('APPS_GET_STREAMING_STATUS', { StreamNum: 1 })
				if (asNumber(current['Status']) === expected) return true
			} catch {
				// The device can be busy while it starts streaming; keep polling.
			}
			await new Promise((resolve) => setTimeout(resolve, 1000))
		}

		return false
	}

	/** Stops the stream, but only when the module started it for the preview. */
	private async releasePreviewStream(): Promise<void> {
		if (!this.previewStartedStream) return
		this.previewStartedStream = false

		try {
			const current = await this.api.call('APPS_GET_STREAMING_STATUS', { StreamNum: 1 })
			if (asNumber(current['Status']) !== 1) return
			await this.api.call('APPS_SET_STREAMING_STATUS', {
				StreamNum: 1,
				EncoderNum: 0,
				StreamType: asNumber(current['StreamType']),
				Status: 0,
			})
			this.log('info', 'Preview: stopped the RTSP stream it had started')
			this.refreshSoon()
		} catch (error) {
			this.log(
				'warn',
				`Preview: could not stop the RTSP stream (${error instanceof Error ? error.message : String(error)})`,
			)
		}
	}

	private stopPreview(): void {
		if (this.previewTimer) {
			clearInterval(this.previewTimer)
			this.previewTimer = undefined
		}
		if (this.previewFirstGrabTimer) {
			clearTimeout(this.previewFirstGrabTimer)
			this.previewFirstGrabTimer = undefined
		}
	}

	private previewImageMode(): PreviewImageMode {
		return this.config?.previewImageMode === 'imageBuffer' ? 'imageBuffer' : 'png64'
	}

	/** True when the device runs a stream, which is what starts its RTSP server. */
	private streamingActive(): boolean {
		return this.state.streaming[1]?.status === 1 || this.state.streaming[2]?.status === 1
	}

	/**
	 * Keeps the readable status of the preview up to date: the button shows this text instead of a
	 * black square whenever there is no frame to draw.
	 */
	private updatePreviewStatus(): void {
		const preview = this.state.preview
		const status = previewStatusText({
			enabled: preview.active,
			ffmpegPresent: !preview.error.includes('ENOENT'),
			streaming: this.streamingActive(),
			signal: this.state.input.signal,
			hasImage: !!preview.image || !!preview.rawImage,
			error: preview.error,
		})

		if (status === preview.status) return
		preview.status = status
		UpdateVariableValues(this)
		this.checkFeedbacks(
			'video_preview',
			'video_preview_tile',
			'preview_active',
			'preview_available',
			'preview_unavailable',
		)
	}

	async refreshPreview(): Promise<void> {
		if (!this.state.preview.active || this.previewInFlight) return

		this.previewInFlight = true
		try {
			const preview = this.state.preview
			preview.mode = this.previewImageMode()

			// The device only runs its RTSP server while streaming, so a grab would just wait for a
			// connection that never comes: report it on the button instead.
			if (!this.streamingActive()) {
				this.applyPreviewFailure('no stream running on the device')
				return
			}

			const host = this.config.host?.trim() || '127.0.0.1'
			const port = preview.rtspPort || Number(this.config.previewRtspPort) || 554
			const ffmpeg = resolveFfmpeg(this.config.ffmpegPath)
			const result = await grabFrame(ffmpeg, `rtsp://${host}:${port}/live`, preview.mode)

			const images = result.images
			const rawImages = result.rawImages
			if (images && images.length > 0) {
				const [frame, ...tiles] = images
				if (!preview.image) this.log('info', 'Preview: first frame received from the device stream')
				preview.image = frame
				preview.tiles = tiles
				preview.rawImage = undefined
				preview.rawTiles = []
				preview.at = Date.now()
				preview.lastOkAt = preview.at
				preview.error = ''
				this.updatePreviewStatus()
			} else if (rawImages && rawImages.length > 0) {
				const [frame, ...tiles] = rawImages
				if (!preview.rawImage) this.log('info', 'Preview: first frame received from the device stream')
				preview.image = ''
				preview.tiles = []
				preview.rawImage = frame
				preview.rawTiles = tiles
				preview.at = Date.now()
				preview.lastOkAt = preview.at
				preview.error = ''
				this.updatePreviewStatus()
			} else {
				const error = result.error ?? 'no frame'
				if (!preview.error) this.log('info', `Preview frame unavailable: ${error}`)
				else this.log('debug', `Preview frame unavailable: ${error}`)
				this.applyPreviewFailure(error)
			}

			UpdateVariableValues(this)
			this.checkFeedbacks(
				'video_preview',
				'video_preview_tile',
				'preview_active',
				'preview_available',
				'preview_unavailable',
			)
		} finally {
			this.previewInFlight = false
		}
	}

	/**
	 * Drops the stale picture and stores the reason, so the buttons show the readable message rather
	 * than the last frame or an empty black key. The status text itself is always derived in
	 * updatePreviewStatus, so the button and the variables cannot disagree.
	 */
	private applyPreviewFailure(error: string): void {
		const preview = this.state.preview
		preview.image = ''
		preview.tiles = []
		preview.rawImage = undefined
		preview.rawTiles = []
		preview.at = Date.now()
		preview.error = error
		this.updatePreviewStatus()
		UpdateVariableValues(this)
		this.checkFeedbacks(
			'video_preview',
			'video_preview_tile',
			'preview_active',
			'preview_available',
			'preview_unavailable',
		)
	}

	async destroy(): Promise<void> {
		this.stopPolling()
		this.stopPreview()
		if (this.refreshTimer) {
			clearTimeout(this.refreshTimer)
			this.refreshTimer = undefined
		}
		this.log('debug', 'destroy')
	}

	async configUpdated(config: ModuleConfig, secrets: ModuleSecrets): Promise<void> {
		this.config = config
		this.secrets = secrets ?? {}
		this.api = this.createApi()
		this.pollCount = 0
		await this.connect()
	}

	getConfigFields(): SomeCompanionConfigField[] {
		return GetConfigFields()
	}

	updateActions(): void {
		UpdateActions(this)
	}

	updateFeedbacks(): void {
		UpdateFeedbacks(this)
	}

	updatePresets(): void {
		UpdatePresets(this)
	}

	updateVariableDefinitions(): void {
		UpdateVariableDefinitions(this)
	}

	/**
	 * Sends a recording command in the background. The device needs 5 to 8 s to answer while it
	 * finalises the file, which is longer than Companion allows for an action, so the action must
	 * not wait for it. The state is checked afterwards and the command is sent once more if the
	 * device did not change state.
	 *
	 * Only one command per recorder may run, because the device handles one request at a time and
	 * times out when several are queued. A surface can fire the same button several times in a
	 * second (key repeat, duplicated press events), so a press that asks for the state already being
	 * applied is dropped, while a press asking for the opposite state (a Stop during a Start) is
	 * kept and applied as soon as the current command finishes.
	 */
	async setRecording(record: number, status: 0 | 1): Promise<void> {
		const label = `Recording ${record}: ${status === 1 ? 'start' : 'stop'}`

		if (this.recordingCommandInFlight.has(record)) {
			if (this.recordingCommandTarget.get(record) === status) {
				this.log('info', `${label}: already being applied, press ignored`)
				return
			}

			this.pendingRecordingStatus.set(record, status)
			this.log('info', `${label}: queued until the running command finishes`)
			return
		}

		this.recordingCommandInFlight.add(record)
		this.recordingCommandTarget.set(record, status)
		// The device web UI always sends OperationMode 2 (Record Only) together with the
		// record command. Without it the device still records, but its encoding stage is
		// not switched to record-only and the front REC LED stays white instead of red.
		const params: NvsParams = {
			RecordNum: record,
			EncoderNum: record === 2 ? 1 : 0,
			Status: status,
			OperationMode: 2,
		}

		try {
			if (await this.isRecordingState(record, status)) {
				this.log('info', `${label}: the device is already in that state`)
				return
			}

			if (status === 1) {
				// First step of the web UI record sequence: switch the main encoder to
				// OperationMode 2 (Record Only), keeping every other encoder setting.
				// This is the step that arms the red REC LED on the front panel.
				try {
					await this.ensureRecordOperationMode()
				} catch (error) {
					this.log(
						'warn',
						`${label}: encoder mode switch failed (${error instanceof Error ? error.message : String(error)}), recording anyway`,
					)
				}
			}

			for (let attempt = 1; attempt <= 2; attempt += 1) {
				try {
					await this.api.call('APPS_SET_RECORD_STATUS', params, RECORD_COMMAND_TIMEOUT_MS)
				} catch (error) {
					this.log('error', `${label} failed: ${error instanceof Error ? error.message : String(error)}`)
				}

				if (await this.waitForRecording(record, status, 4000)) {
					this.applyRecordingState(record, status)
					this.log('info', `${label}: done`)
					return
				}

				if (attempt === 1) this.log('warn', `${label}: the device did not change state, sending it again`)
			}

			this.log('error', `${label}: the device kept its previous recording state`)
		} finally {
			this.recordingCommandInFlight.delete(record)
			this.recordingCommandTarget.delete(record)
			this.refreshSoon()

			const pending = this.pendingRecordingStatus.get(record)
			if (pending !== undefined) {
				this.pendingRecordingStatus.delete(record)
				void this.setRecording(record, pending)
			}
		}
	}

	/** Switches the main encoder to OperationMode 2 (Record Only), like the device web UI does before starting a recording. */
	private async ensureRecordOperationMode(): Promise<void> {
		const current = await this.api.call('APPS_GET_ENCODER_PROPERTY', { EncoderNum: 0 })

		// The firmware expects the whole encoder property group in APPS_SET_ENCODER_PROPERTY,
		// so every value is read back and written unchanged except OperationMode.
		const keys = [
			'Framerate',
			'GOP',
			'BitRate',
			'Profile',
			'Level',
			'Entropy',
			'Width',
			'Height',
			'AudioBitRate',
			'ColorRange',
			'CropX',
			'CropY',
			'CropW',
			'CropH',
			'VideoSource',
			'AudioSource',
			'BitrateMode',
			'ProfileSetting',
		]
		// DoneCheck: 1 is mandatory (measured on the NVS-33): without it the firmware answers
		// Return 0 instantly but silently ignores OperationMode, so the encoder never switches
		// to Record Only and the front REC LED stays white. With it the call takes ~2 s and
		// APPS_GET_OPERATION_MODE confirms the switch. The web UI always sends DoneCheck: 1
		// for a record start (set_encoder_property(..., 'record_start')).
		const params: NvsParams = { EncoderNum: 0, OperationMode: 2, DoneCheck: 1 }
		for (const key of keys) {
			const value = current[key]
			if (typeof value === 'number' || typeof value === 'boolean') params[key] = value
			else if (typeof value === 'string' && value.trim() !== '') params[key] = value.trim()
		}

		await this.api.call('APPS_SET_ENCODER_PROPERTY', params)

		// Verify the switch really happened: the firmware can answer success without applying it.
		const mode = await this.api.call('APPS_GET_OPERATION_MODE', {})
		if (asNumber(mode['OperationMode']) !== 2) {
			throw new Error(`operation mode is ${asNumber(mode['OperationMode'])}, expected 2 (Record Only)`)
		}
	}

	private async isRecordingState(record: number, status: number): Promise<boolean> {
		try {
			const current = await this.api.call('APPS_GET_RECORD_STATUS', { RecordNum: record })
			return asNumber(current['Status']) === status
		} catch {
			return false
		}
	}

	/** Publishes a state confirmed by the device, so the button colours react without waiting for a poll. */
	private applyRecordingState(record: number, status: 0 | 1): void {
		const current = this.state.recording[record]
		if (!current || current.status === status) return

		current.status = status
		UpdateVariableValues(this)
		this.checkFeedbacks('recording_active', 'recording_any')
	}

	private async waitForRecording(record: number, status: number, timeoutMs: number): Promise<boolean> {
		const started = Date.now()
		while (Date.now() - started < timeoutMs) {
			try {
				const current = await this.api.call('APPS_GET_RECORD_STATUS', { RecordNum: record })
				if (asNumber(current['Status']) === status) return true
			} catch {
				// The device can be busy for a moment; keep polling.
			}
			await new Promise((resolve) => setTimeout(resolve, 500))
		}
		return false
	}

	async toggleRecording(record: number): Promise<void> {
		try {
			const current = await this.api.call('APPS_GET_RECORD_STATUS', { RecordNum: record })
			await this.setRecording(record, asNumber(current['Status']) === 1 ? 0 : 1)
		} catch (error) {
			this.log('error', `Recording ${record}: ${error instanceof Error ? error.message : String(error)}`)
		}
	}

	/** Queues a refresh shortly after a command, so buttons update quickly without hammering the device. */
	refreshSoon(): void {
		if (this.refreshTimer) clearTimeout(this.refreshTimer)
		this.refreshTimer = setTimeout(() => {
			this.refreshTimer = undefined
			void this.poll()
		}, 250)
	}

	private async connect(): Promise<void> {
		this.stopPolling()
		try {
			await this.api.login()
		} catch (error) {
			this.reportFailure(error)
			this.startPolling()
			return
		}

		// The configuration decides the initial state; the `preview_toggle` action changes it at runtime.
		this.state.preview.active = this.config?.previewEnabled !== false
		await this.readDeviceInfo()
		await this.poll()
		this.startPolling()
		this.startPreview()
	}

	private startPolling(): void {
		this.stopPolling()

		const configured = Number(this.config?.pollInterval)
		if (!Number.isFinite(configured) || configured <= 0) return

		const interval = Math.max(configured, 500)
		this.pollTimer = setInterval(() => {
			void this.poll()
		}, interval)
	}

	private stopPolling(): void {
		if (this.pollTimer) {
			clearInterval(this.pollTimer)
			this.pollTimer = undefined
		}
	}

	private reportFailure(error: unknown): void {
		const message = error instanceof Error ? error.message : String(error)
		this.updateStatus(InstanceStatus.ConnectionFailure, message)
		this.log('debug', `Device connection failed: ${message}`)
	}

	private async readOptional(fn: string, params: NvsParams = {}): Promise<NvsResponse | null> {
		try {
			return await this.api.call(fn, params)
		} catch (error) {
			this.log('debug', `${fn} unavailable: ${error instanceof Error ? error.message : String(error)}`)
			return null
		}
	}

	private async readDeviceInfo(): Promise<void> {
		const version = await this.readOptional('SYSTEM_GET_VERSION_INFO')
		if (version) {
			this.state.version.software = asString(version['SoftwareVersion'])
			this.state.version.firmware = asString(version['FirmwareVersion'])
			this.state.version.hardware = asString(version['HardwareVersion'])
		} else {
			const firmware = await this.readOptional('SYSTEM_GET_FIRMWARE_VERSION')
			if (firmware) this.state.version.firmware = asString(firmware['strVersion'])
		}

		const board = await this.readOptional('SYSTEM_GET_BOARD_PROPERTY')
		if (board) this.state.deviceName = asString(board['BoardName'] ?? board['BoardID'])
	}

	async poll(): Promise<void> {
		if (this.polling) return
		this.polling = true

		try {
			await this.refreshState()
			this.updateStatus(InstanceStatus.Ok)
			UpdateVariableValues(this)
			this.checkFeedbacks(
				'streaming_active',
				'streaming_any',
				'recording_active',
				'recording_any',
				'video_source_is',
				'audio_source_is',
				'signal_present',
				'pgm_type_is',
				'multiview_type_is',
				'hls_preview_active',
			)

			// A finished stream keeps its last picture otherwise, which looks like a live feed.
			if (!this.streamingActive() && (this.state.preview.image || this.state.preview.rawImage)) {
				this.applyPreviewFailure('no stream running on the device')
			}
			this.updatePreviewStatus()
		} catch (error) {
			this.api.resetSession()
			this.reportFailure(error)
		} finally {
			this.polling = false
		}
	}

	private async refreshState(): Promise<void> {
		this.pollCount += 1

		// The first call is the connection check: any network or login problem surfaces here.
		const streamingMain = await this.api.call('APPS_GET_STREAMING_STATUS', { StreamNum: 1 })
		this.state.streaming[1] = {
			status: asNumber(streamingMain['Status']),
			streamType: asNumber(streamingMain['StreamType']),
			encoderNum: asNumber(streamingMain['EncoderNum'], -1),
		}

		const streamingSub = await this.readOptional('APPS_GET_STREAMING_STATUS', { StreamNum: 2 })
		if (streamingSub) {
			this.state.streaming[2] = {
				status: asNumber(streamingSub['Status']),
				streamType: asNumber(streamingSub['StreamType']),
				encoderNum: asNumber(streamingSub['EncoderNum'], -1),
			}
		}

		for (const record of [1, 2]) {
			const recordState = await this.readOptional('APPS_GET_RECORD_STATUS', { RecordNum: record })
			if (!recordState) continue
			this.state.recording[record] = {
				status: asNumber(recordState['Status']),
				encoderNum: asNumber(recordState['EncoderNum'], -1),
				fileName: asString(recordState['RecordingFileName']),
			}
		}

		const videoSource = await this.readOptional('APPS_GET_VIDEO_SOURCE')
		if (videoSource) this.state.videoSource = asNumber(videoSource['VideoSource'], -1)

		const audioSource = await this.readOptional('APPS_GET_AUDIO_SOURCE')
		if (audioSource) this.state.audioSource = asNumber(audioSource['AudioSource'], -1)

		const inputFormat = await this.readOptional('APPS_GET_INPUT_FORMAT')
		if (inputFormat) {
			this.state.input = {
				signal: asBoolean(inputFormat['Signal'], true),
				width: asNumber(inputFormat['Width']),
				height: asNumber(inputFormat['Height']),
				framerate: asString(inputFormat['Framerate']),
				interlaced: asNumber(inputFormat['Interleaved']) === 1,
				channels: asNumber(inputFormat['Channels']),
				sampleRate: asNumber(inputFormat['SampleFrequency']),
				bitsPerSample: asNumber(inputFormat['BitsPerSample']),
			}
		}

		const pgm = await this.readOptional('APPS_GET_PGM_STATUS')
		if (pgm) {
			this.state.pgm = {
				type: asNumber(pgm['PgmType'], -1),
				arg1: asNumber(pgm['PgmArg1'], -1),
				arg2: asNumber(pgm['PgmArg2'], -1),
				scale: asNumber(pgm['PgmScale'], -1),
				bgColor: asString(pgm['PgmBkColor']),
			}
		}

		const multiview = await this.readOptional('APPS_GET_MULTIVIEW_STATUS')
		if (multiview) this.state.multiview.type = asNumber(multiview['MultiviewType'], -1)

		const monitorVolume = await this.readOptional('APPS_GET_MONITOR_VOLUME')
		if (monitorVolume) {
			this.state.multiview.multiviewVolume = asNumber(monitorVolume['MultiviewVolume'])
			this.state.multiview.pgmVolume = asNumber(monitorVolume['PgmVolume'])
		}

		const monitorFps = await this.readOptional('APPS_GET_MONITOR_FPS')
		if (monitorFps) {
			this.state.multiview.multiviewFps = asNumber(monitorFps['MultiviewFps'])
			this.state.multiview.pgmFps = asNumber(monitorFps['PgmFps'])
		}

		const hlsPreview = await this.readOptional('SYSTEM_GET_HLS_PREVIEW')
		if (hlsPreview) this.state.hlsPreview = asBoolean(hlsPreview['HLSPreviewEnable'])

		// Encoder settings change rarely, so they are refreshed on the first poll and then periodically.
		if (this.pollCount === 1 || this.pollCount % 5 === 0) {
			for (const encoder of [0, 1]) {
				const encoderState = await this.readOptional('APPS_GET_ENCODER_PROPERTY', { EncoderNum: encoder })
				if (!encoderState) continue
				this.state.encoder[encoder] = {
					bitrate: asNumber(encoderState['BitRate']),
					width: asNumber(encoderState['Width']),
					height: asNumber(encoderState['Height']),
					framerate: asNumber(encoderState['Framerate']),
					gop: asNumber(encoderState['GOP']),
					profile: asNumber(encoderState['Profile']),
				}
			}

			// This firmware reports the recording media through APPS_GET_USB_INFO
			// (capacities in MB); SYSTEM_GET_DISK_INFO answers with an empty object.
			const media = await this.readOptional('APPS_GET_USB_INFO')
			if (media && asNumber(media['Return']) === 1) {
				this.state.storage = {
					capacity: formatGigabytes(media['TotalCapacity']),
					remain: formatGigabytes(media['RemainCapacity']),
				}
			} else {
				const disk = await this.readOptional('SYSTEM_GET_DISK_INFO', { DiskNum: 0 })
				if (disk) {
					this.state.storage = {
						capacity: partitionValue(disk, 'capacity'),
						remain: partitionValue(disk, 'remain'),
					}
				}
			}
		}
	}
}
