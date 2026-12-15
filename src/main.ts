import { InstanceBase, InstanceStatus, type SomeCompanionConfigField } from '@companion-module/base'
import { GetConfigFields, type ModuleConfig, type ModuleSecrets } from './config.js'
import { UpdateVariableDefinitions, UpdateVariableValues, type VariablesSchema } from './variables.js'
import { UpgradeScripts } from './upgrades.js'
import { UpdateActions, type ActionsSchema } from './actions.js'
import { UpdateFeedbacks, type FeedbacksSchema } from './feedbacks.js'
import { UpdatePresets } from './presets.js'
import {
	NvsApi,
	RECORD_COMMAND_TIMEOUT_MS,
	asBoolean,
	asNumber,
	asString,
	type NvsParams,
	type NvsResponse,
	readEncoderGroup,
	saveEncoderStateAndStopLed,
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
	/** Active bitrate mode of the current operation mode: 2 High, 1 Mid, 0 Low (-1 unknown). */
	bitrateMode: number
	videoSource: number
	audioSource: number
	input: InputState
	pgm: { type: number; arg1: number; arg2: number; scale: number; bgColor: string }
	multiview: { type: number; multiviewFps: number; pgmFps: number; multiviewVolume: number; pgmVolume: number }
	hlsPreview: boolean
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
		bitrateMode: -1,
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
	/** Operation mode the device was in before a recording forced Record Only, restored on stop. */
	private operationModeBeforeRecord: number | null = null
	/** Encoder property writes run one after the other; see setEncoderGroup. */
	private encoderWriteQueue: Promise<void> = Promise.resolve()
	/** True while the two-step encoder write that changes the input is running (~20 s). */
	sourceCommandInFlight = false
	/** Input being written by the running change. */
	sourceCommandTarget: number | null = null
	/** Input requested while a change is running, applied when the current one finishes. */
	pendingSourceRequest: number | null = null
	private pollTimer: NodeJS.Timeout | undefined
	private refreshTimer: NodeJS.Timeout | undefined
	private polling = false
	private pollCount = 0
	/** Encoder values are re-read on the next poll after an encoder write. */
	private encoderStateRefreshPending = false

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

	async destroy(): Promise<void> {
		this.stopPolling()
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
					if (status === 0) await this.restoreOperationModeAfterRecord()
					this.log('info', `${label}: done`)
					return
				}

				if (attempt === 1) this.log('warn', `${label}: the device did not change state, sending it again`)
			}

			this.log('error', `${label}: the device kept its previous recording state`)
			await this.restoreOperationModeAfterRecord()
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

	/**
	 * Writes an encoder property group, then checks that the device took it.
	 *
	 * The device silently drops an encoder write that arrives while the previous one is still being
	 * applied: three writes sent together left the second value in place while all three answered
	 * Return 0, so a quick press on another bitrate preset looked ignored. The write therefore runs
	 * one at a time, behind any write still running, and is sent again once when the readback does
	 * not show the requested value. `verifyKeys` names the keys to read back; an empty list skips
	 * the check.
	 *
	 * The trailing part of the device web UI sequence is replayed afterwards, which is also what ends
	 * the blinking front panel LEDs.
	 */
	async setEncoderGroup(encoder: number, patch: NvsParams, verifyKeys: string[] = []): Promise<void> {
		await this.enqueueEncoderWrite(async () => {
			try {
				for (let attempt = 1; attempt <= 2; attempt += 1) {
					const params = await readEncoderGroup(this.api, encoder, patch)
					await this.api.call('APPS_SET_ENCODER_PROPERTY', params)
					if (await this.encoderGroupApplied(encoder, patch, verifyKeys)) return

					this.log('warn', `Encoder ${encoder}: the device did not apply ${verifyKeys.join(', ')}, writing it again`)
				}

				throw new Error(`the device did not apply ${verifyKeys.join(', ')}`)
			} finally {
				// The encoder write restarts the encoding stage, which leaves the front panel LEDs
				// blinking until the device is told to stop that animation.
				try {
					await saveEncoderStateAndStopLed(this.api)
				} catch (error) {
					this.log(
						'warn',
						`Could not save the encoder state: ${error instanceof Error ? error.message : String(error)}`,
					)
				}
				// Read the encoder values back on the next poll so the bitrate and profile
				// feedbacks change the button colours without waiting for the periodic refresh.
				this.encoderStateRefreshPending = true
				this.refreshSoon()
			}
		})
	}

	/**
	 * Changes the device bitrate mode (Low/Mid/High) the way the device web UI does when its
	 * « Bitrate mode » select is changed and Apply is pressed: the mode is written together with
	 * the bitrate the device stores for that mode (APPS_GET_CUSTOMER_BITRATEMODE), then the usual
	 * encoder write sequence runs. Measured on the NVS-33: APPS_GET_DEFAULT_SETTINGS answers the
	 * active bitrate_mode, which is what moves the H/M/L LED on the front panel.
	 */
	async setBitrateMode(mode: number): Promise<void> {
		const operationMode = asNumber((await this.api.call('APPS_GET_OPERATION_MODE'))['OperationMode'], 2)
		const customer = await this.api.call('APPS_GET_CUSTOMER_BITRATEMODE')

		const patchFor = (key: string, doneCheck: number): NvsParams => {
			const patch: NvsParams = { BitrateMode: mode, DoneCheck: doneCheck }
			const stored = asNumber(customer[key], -1)
			if (stored >= 0) patch['BitRate'] = stored
			return patch
		}

		if (operationMode === 0) {
			// Stream and Record keeps a separate bitrate for the sub encoder in each mode; the web UI
			// writes the sub encoder first (DoneCheck 0) and commits with the main encoder.
			await this.setEncoderGroup(1, patchFor(`RS_sub_${mode}`, 0), [])
			await this.setEncoderGroup(0, patchFor(`RS_main_${mode}`, 1), ['BitrateMode', 'BitRate'])
			return
		}

		const key = operationMode === 1 ? `Stream_${mode}` : `Record_${mode}`
		await this.setEncoderGroup(0, patchFor(key, 1), ['BitrateMode', 'BitRate'])
	}

	/** Runs encoder property work one item at a time, in the order the requests arrived. */
	private async enqueueEncoderWrite(task: () => Promise<void>): Promise<void> {
		const queued = this.encoderWriteQueue.then(task, task)
		// A failed write must not block the next one.
		this.encoderWriteQueue = queued.catch(() => undefined)
		return queued
	}

	/** True when the device really stored the patched values of the encoder group. */
	private async encoderGroupApplied(encoder: number, patch: NvsParams, keys: string[]): Promise<boolean> {
		if (keys.length === 0) return true

		const current = await this.api.call('APPS_GET_ENCODER_PROPERTY', { EncoderNum: encoder })
		for (const key of keys) {
			const expected = patch[key]
			if (expected === undefined) continue
			if (key === 'BitrateMode') {
				// BitrateMode is not part of APPS_GET_ENCODER_PROPERTY: the device reports the active
				// mode as bitrate_mode of APPS_GET_DEFAULT_SETTINGS for the current operation mode.
				const operationMode = await this.currentOperationMode()
				if (operationMode === null) return false
				const defaults = await this.api.call('APPS_GET_DEFAULT_SETTINGS', { OperationMode: operationMode })
				if (asNumber(defaults['bitrate_mode'], Number.NaN) !== asNumber(expected, Number.NaN)) return false
				continue
			}
			if (typeof expected === 'number') {
				if (asNumber(current[key], Number.NaN) !== expected) return false
			} else if (asString(current[key]) !== String(expected).trim()) {
				return false
			}
		}
		return true
	}

	/** Current operation mode of the device, or null when it cannot be read. */
	private async currentOperationMode(): Promise<number | null> {
		try {
			const response = await this.api.call('APPS_GET_OPERATION_MODE', {})
			const mode = asNumber(response['OperationMode'], -1)
			return mode >= 0 ? mode : null
		} catch {
			return null
		}
	}

	/**
	 * Writes the whole encoder property group with another operation mode, like the device web UI
	 * does when it applies the Operation Mode page.
	 */
	private async writeOperationMode(mode: number): Promise<void> {
		// The firmware expects the whole encoder property group in APPS_SET_ENCODER_PROPERTY, so the
		// current group is read back and written back unchanged except OperationMode.
		//
		// DoneCheck: 1 is mandatory (measured on the NVS-33): without it the firmware answers
		// Return 0 instantly but silently ignores OperationMode, so the encoder never switches
		// to Record Only and the front REC LED stays white. With it the call takes 8.5 s (it
		// answers -5, which this firmware sends for a group it applied) and
		// APPS_GET_OPERATION_MODE confirms the switch.
		// The trailing record/stream save is left out here: it is not part of the web UI record
		// sequence, which starts the recording right after the mode write.
		await this.enqueueEncoderWrite(async () => {
			const params = await readEncoderGroup(this.api, 0, { OperationMode: mode, DoneCheck: 1 })
			await this.api.call('APPS_SET_ENCODER_PROPERTY', params)

			// Verify the switch really happened: the firmware can answer success without applying it.
			const check = await this.api.call('APPS_GET_OPERATION_MODE', {})
			if (asNumber(check['OperationMode']) !== mode) {
				throw new Error(`operation mode is ${asNumber(check['OperationMode'])}, expected ${mode}`)
			}
			// Each operation mode has its own bitrate mode; refresh it on the next poll.
			this.encoderStateRefreshPending = true
		})
	}

	/** Switches the main encoder to Record Only, remembering the mode to return to afterwards. */
	private async ensureRecordOperationMode(): Promise<void> {
		if (this.operationModeBeforeRecord === null) {
			this.operationModeBeforeRecord = await this.currentOperationMode()
		}
		await this.writeOperationMode(2)
	}

	/**
	 * Puts the device back into the mode it had before the recording. Measured on the NVS-33: the
	 * encoder stays in Record Only afterwards, and in that mode the stream controls stay dead until
	 * the mode is changed back, which is why streaming looked broken after a recording.
	 */
	private async restoreOperationModeAfterRecord(): Promise<void> {
		const mode = this.operationModeBeforeRecord
		this.operationModeBeforeRecord = null
		if (mode === null || mode === 2) return

		try {
			await this.writeOperationMode(mode)
			this.log('info', `Operation mode restored to ${mode}`)
		} catch (error) {
			this.log(
				'warn',
				`Could not restore the operation mode ${mode}: ${error instanceof Error ? error.message : String(error)}`,
			)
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

		await this.readDeviceInfo()
		await this.poll()
		this.startPolling()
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
			return await this.api.callInBackground(fn, params)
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
				'encoder_bitrate_is',
				'encoder_bitrate_mode_is',
				'encoder_profile_is',
				'audio_source_is',
				'signal_present',
				'pgm_type_is',
				'multiview_type_is',
				'hls_preview_active',
			)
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
		const streamingMain = await this.api.callInBackground('APPS_GET_STREAMING_STATUS', { StreamNum: 1 })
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

		// Encoder settings change rarely, so they are refreshed on the first poll, after an
		// encoder write, and then periodically.
		if (this.pollCount === 1 || this.pollCount % 5 === 0 || this.encoderStateRefreshPending) {
			this.encoderStateRefreshPending = false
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

			// The bitrate mode (front H/M/L LED) belongs to the current operation mode and is only
			// answered by APPS_GET_DEFAULT_SETTINGS, not by APPS_GET_ENCODER_PROPERTY.
			const operationMode = await this.readOptional('APPS_GET_OPERATION_MODE')
			if (operationMode) {
				const mode = asNumber(operationMode['OperationMode'], -1)
				if (mode >= 0) {
					const defaults = await this.readOptional('APPS_GET_DEFAULT_SETTINGS', { OperationMode: mode })
					if (defaults) this.state.bitrateMode = asNumber(defaults['bitrate_mode'], -1)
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
