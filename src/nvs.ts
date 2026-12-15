import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'

export type NvsParamValue = string | number | boolean | null
export type NvsParams = Record<string, NvsParamValue | undefined>
export type NvsResponse = Record<string, unknown>

export type LogLevel = 'error' | 'warn' | 'info' | 'debug'
export type LogFn = (level: LogLevel, message: string) => void

/** Most commands answer in a few dozen milliseconds, so the default stays short. */
const DEFAULT_TIMEOUT_MS = 5000

/**
 * Per-command quirks of this firmware, all measured on an NVS-33 (FW20210205NVS_V07):
 * APPS_SET_ENCODER_PROPERTY takes 8.5 s for a property group written with DoneCheck 1 and 19 s when
 * it also changes the video source, and it answers -5 while it applies the group (the device web UI
 * only treats -1 as an error for it), so the default timeout and error handling do not fit.
 */
const COMMAND_QUIRKS: Record<string, { timeoutMs?: number; benignReturns?: number[] }> = {
	APPS_SET_ENCODER_PROPERTY: { timeoutMs: 30000, benignReturns: [-5] },
}

/**
 * Starting a recording takes several seconds on the NVS-33 (5.8 to 6.8 s measured
 * on an SD card), so the record commands use a longer timeout.
 */
export const RECORD_COMMAND_TIMEOUT_MS = 30000

/** Failure codes of the recording commands, taken from the device web UI. */
const RECORD_RETURN_ERRORS: Record<number, string> = {
	[-1]: 'no recording storage mounted',
	[-2]: 'no free space left on the storage',
	[-3]: 'the device cannot write the MP4 file',
	[-4]: 'no input signal',
	[-5]: 'the recording engine is not running',
	[-6]: 'record start/stop failed',
	[-7]: 'unsupported input signal',
	[-8]: 'unsupported exFAT file system',
}

/** Only these commands use the error codes above; other functions may reuse the same numbers. */
const RECORD_COMMANDS = new Set(['APPS_SET_RECORD_STATUS', 'APPS_SET_RECORD_PROPERTY'])

/**
 * Failure codes of the encoder property write. Measured on the NVS-33: while a recording is
 * running, APPS_SET_ENCODER_PROPERTY answers -2 within about a second and keeps the current
 * values (the device web UI disables the encoder controls in that state for the same reason),
 * so a bitrate or profile preset pressed during a recording is refused, not silently dropped.
 */
const ENCODER_RETURN_ERRORS: Record<number, string> = {
	[-2]: 'the encoder is busy — a recording is probably running, stop it first',
}

/** Only this command uses the error codes above. */
const ENCODER_COMMANDS = new Set(['APPS_SET_ENCODER_PROPERTY'])

/** The NVS-33 HTTP JSON API always uses this realm in the login digest. */
const LOGIN_REALM = 'myrealm'

export class NvsError extends Error {}

export interface NvsConnectionDetails {
	host: string
	port: number
	username: string
	/** Password of the web interface, used for the HTTP basic authentication. */
	password: string
	/** Password of the API account, used in the /_devN login token. Defaults to the factory "000000". */
	apiPassword?: string
	/** The device answers on /_dev0 ... /_dev3. */
	channel: number
}

export function md5(input: string): string {
	return createHash('md5').update(input).digest('hex')
}

export function asNumber(value: unknown, fallback = 0): number {
	if (typeof value === 'number' && Number.isFinite(value)) return value
	if (typeof value === 'boolean') return value ? 1 : 0
	if (typeof value === 'string' && value.trim() !== '') {
		const parsed = Number(value)
		if (Number.isFinite(parsed)) return parsed
	}
	return fallback
}

export function asString(value: unknown, fallback = ''): string {
	if (typeof value === 'string') return value
	if (typeof value === 'number' || typeof value === 'boolean') return String(value)
	return fallback
}

export function asBoolean(value: unknown, fallback = false): boolean {
	return asNumber(value, fallback ? 1 : 0) !== 0
}

function stripUndefined(params: NvsParams): NvsParams {
	const result: NvsParams = {}
	for (const [key, value] of Object.entries(params)) {
		if (value !== undefined) result[key] = value
	}
	return result
}

/**
 * Thin client for the JSON-over-HTTP control API documented in
 * HTTP.COMMAND.APPS.txt / HTTP.COMMAND.SYSTEN.txt.
 */
export class NvsApi {
	private sessid: string | null = null
	private loginPromise: Promise<void> | null = null

	constructor(
		private readonly details: NvsConnectionDetails,
		private readonly log: LogFn,
	) {}

	get baseUrl(): string {
		return `http://${this.details.host}:${this.details.port}/_dev${this.details.channel}`
	}

	resetSession(): void {
		this.sessid = null
	}

	async login(): Promise<void> {
		if (!this.loginPromise) {
			this.loginPromise = this.doLogin().finally(() => {
				this.loginPromise = null
			})
		}
		await this.loginPromise
	}

	private async doLogin(): Promise<void> {
		const username = this.details.username || 'admin'
		const password = this.details.password || '0000'
		const apiPassword = this.details.apiPassword?.trim() || '000000'

		// The documented token is user:myrealm:md5(user:myrealm:password), but some NVS-33
		// firmware only accepts the plain user:password token that the device's own web UI
		// sends (admin:000000), and keeps the API account on the factory password even after
		// the web interface password was changed. Each form is tried until one logs in.
		const tokens: string[] = []
		const addDigest = (secret: string): void => {
			const token = `${username}:${LOGIN_REALM}:${md5(`${username}:${LOGIN_REALM}:${secret}`)}`
			if (!tokens.includes(token)) tokens.push(token)
		}
		const addPlain = (secret: string): void => {
			const token = `${username}:${secret}`
			if (!tokens.includes(token)) tokens.push(token)
		}

		addDigest(password)
		if (apiPassword !== password) addDigest(apiPassword)
		addPlain(password)
		if (apiPassword !== password) addPlain(apiPassword)

		let reason = 'no session id returned'
		for (const token of tokens) {
			const response = await this.post({ login: token })
			const sessid = response['sessid']
			if (typeof sessid === 'string' && sessid.length > 0) {
				this.sessid = sessid
				this.log('debug', 'Logged in to the device')
				return
			}
			reason = asString(response['_error_'], reason)
		}

		throw new NvsError(
			`Login rejected by the device (${reason}). Check the username, the password and the API password.`,
		)
	}

	private async post(body: NvsParams, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<NvsResponse> {
		const username = this.details.username || 'admin'
		const password = this.details.password || '0000'
		const credentials = Buffer.from(`${username}:${password}`, 'utf8').toString('base64')

		let response: Response
		try {
			response = await fetch(this.baseUrl, {
				method: 'POST',
				headers: {
					// The device expects a JSON body but the working examples use this content type.
					'Content-Type': 'application/x-www-form-urlencoded',
					Authorization: `Basic ${credentials}`,
				},
				body: JSON.stringify(body),
				signal: AbortSignal.timeout(timeoutMs),
			})
		} catch (error) {
			throw new NvsError(`Cannot reach ${this.baseUrl}: ${(error as Error).message}`)
		}

		const text = await response.text()
		if (!response.ok) {
			throw new NvsError(`The device answered HTTP ${response.status} ${response.statusText}`)
		}

		let parsed: unknown
		try {
			parsed = JSON.parse(text)
		} catch {
			throw new NvsError(`Unexpected response from the device: ${text.slice(0, 120)}`)
		}
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			throw new NvsError(`Unexpected response from the device: ${text.slice(0, 120)}`)
		}
		return parsed as NvsResponse
	}

	private isSessionError(message: string): boolean {
		const lower = message.toLowerCase()
		return lower.includes('session') || lower.includes('login') || lower.includes('auth')
	}

	private async postWithSession(fn: string, params: NvsParams, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<NvsResponse> {
		if (!this.sessid) await this.login()

		const sessid = this.sessid
		if (!sessid) throw new NvsError('Not logged in to the device')

		return this.post({ ...stripUndefined(params), Function: fn, sessid }, timeoutMs)
	}

	/**
	 * The device web server handles one request at a time and starts timing out when several are
	 * queued, so every call takes this lock instead of running in parallel. A state poll releases
	 * it between two requests and a command waiting for it is served before the remaining poll
	 * requests, so a button never waits for a whole poll to finish.
	 */
	private locked = false
	private waiters: { command: boolean; resolve: () => void }[] = []

	private async acquire(command: boolean): Promise<void> {
		if (!this.locked) {
			this.locked = true
			return
		}

		await new Promise<void>((resolve) => {
			// A command jumps ahead of the polls already waiting, but never ahead of a command.
			const index = command ? this.waiters.findIndex((waiter) => !waiter.command) : -1
			const waiter = { command, resolve }
			if (index === -1) this.waiters.push(waiter)
			else this.waiters.splice(index, 0, waiter)
		})
	}

	private release(): void {
		const next = this.waiters.shift()
		if (next) next.resolve()
		else this.locked = false
	}

	/** Sends a command to the device, logging in and retrying once if the session expired. */
	async call(
		fn: string,
		params: NvsParams = {},
		timeoutMs = DEFAULT_TIMEOUT_MS,
		priority: 'command' | 'poll' = 'command',
	): Promise<NvsResponse> {
		await this.acquire(priority === 'command')
		try {
			return await this.callNow(fn, params, timeoutMs)
		} finally {
			this.release()
		}
	}

	/** Reads one value as part of a state poll: a button command already waiting is served first. */
	async callInBackground(fn: string, params: NvsParams = {}): Promise<NvsResponse> {
		return await this.call(fn, params, DEFAULT_TIMEOUT_MS, 'poll')
	}

	private timeoutFor(fn: string, timeoutMs: number): number {
		if (timeoutMs !== DEFAULT_TIMEOUT_MS) return timeoutMs
		return COMMAND_QUIRKS[fn]?.timeoutMs ?? DEFAULT_TIMEOUT_MS
	}

	private async callNow(fn: string, params: NvsParams, timeoutMs: number): Promise<NvsResponse> {
		const timeout = this.timeoutFor(fn, timeoutMs)
		let response = await this.postWithSession(fn, params, timeout)

		const error = response['_error_']
		if (typeof error === 'string' && error.trim() !== '' && error.toLowerCase() !== 'ok') {
			if (this.isSessionError(error)) {
				this.sessid = null
				response = await this.postWithSession(fn, params, timeout)
			} else {
				throw new NvsError(`${fn} failed: ${error}`)
			}
		}

		return this.checkTextReturn(fn, response)
	}

	private checkTextReturn(fn: string, response: NvsResponse): NvsResponse {
		const result = response['Return']
		const numeric =
			typeof result === 'number' ? result : typeof result === 'string' ? Number(result.trim()) : Number.NaN

		// The device answers with 0 or 1 for success and with negative codes for failures.
		if (Number.isFinite(numeric)) {
			if (numeric < 0) {
				// Read commands answer a negative code while still returning the current values:
				// APPS_GET_ENCODER_PROPERTY answers -2 while a configuration is pending, and
				// APPS_GET_INPUT_FORMAT answers -1 when no signal is present (measured on
				// FW20210205NVS_V07). The payload is valid, so only _error_ can make a read fail.
				if (fn.includes('_GET_')) return response
				if (COMMAND_QUIRKS[fn]?.benignReturns?.includes(numeric)) return response
				const reason = RECORD_COMMANDS.has(fn)
					? (RECORD_RETURN_ERRORS[numeric] ?? `device error ${numeric}`)
					: ENCODER_COMMANDS.has(fn)
						? (ENCODER_RETURN_ERRORS[numeric] ?? `device error ${numeric}`)
						: `device error ${numeric}`
				throw new NvsError(`${fn} failed: ${reason}`)
			}
			return response
		}

		if (typeof result === 'string' && result.trim() !== '' && result.toLowerCase() !== 'ok') {
			throw new NvsError(`${fn} failed: ${result}`)
		}
		return response
	}

	/**
	 * Reads the current values of a property group, then writes them back with a few keys changed.
	 * Most of the SET functions require the whole property group, so this avoids clearing
	 * settings the user did not touch.
	 */
	async setWithMerge(
		getFn: string,
		getParams: NvsParams,
		setFn: string,
		writableKeys: string[],
		patch: NvsParams,
	): Promise<void> {
		const current = await this.call(getFn, getParams)

		const params: NvsParams = { ...getParams }
		for (const key of writableKeys) {
			const value = current[key]
			if (typeof value === 'string') {
				// The device pads some values with a trailing newline.
				params[key] = value.trim()
			} else if (typeof value === 'number' || typeof value === 'boolean') {
				params[key] = value
			}
		}

		await this.call(setFn, { ...params, ...stripUndefined(patch) })
	}
}

/**
 * Keys the Operation page of the device web UI sends in APPS_SET_ENCODER_PROPERTY (captured on
 * the device). The firmware is sensitive to the key set: the page never sends ColorRange or the
 * CropX/Y/W/H group, so they are left out here to keep the frame identical to the web UI. The
 * matching read does not return VideoSource, AudioSource or BitrateMode; those are added by
 * readEncoderGroup.
 */
export const ENCODER_GROUP_KEYS = ['Framerate', 'GOP', 'BitRate', 'Profile', 'Width', 'Height', 'AudioBitRate'] as const

/**
 * Keys the device web UI sends as strings in APPS_SET_ENCODER_PROPERTY (captured on the Operation
 * page; Width/Height and OperationMode stay numbers). The firmware is sensitive to the key set, so
 * the frame below mirrors those types.
 */
const ENCODER_STRING_KEYS = [
	'Framerate',
	'GOP',
	'BitRate',
	'Profile',
	'AudioBitRate',
	'VideoSource',
	'AudioSource',
	'BitrateMode',
]

/**
 * Reads one encoder property group and returns it ready to be written back with `patch` applied,
 * the way the device web UI does on its Operation page. Only the values the firmware really sends
 * are kept, so the read stays valid when the device omits a key.
 *
 * The frame must also carry the current VideoSource, AudioSource, OperationMode and BitrateMode,
 * which APPS_GET_ENCODER_PROPERTY never returns. Measured on the NVS-33: without OperationMode the
 * firmware defaults it to 0, so a plain bitrate change silently switched a Record Only device to
 * "Record and Stream" and left the front REC and STREAM LEDs blinking. Those values are therefore
 * read here and sent back unchanged (unless `patch` overrides them).
 */
export async function readEncoderGroup(api: NvsApi, encoder: number, patch: NvsParams = {}): Promise<NvsParams> {
	const current = await api.call('APPS_GET_ENCODER_PROPERTY', { EncoderNum: encoder })

	const params: NvsParams = { EncoderNum: encoder }
	for (const key of ENCODER_GROUP_KEYS) {
		const value = current[key]
		if (typeof value === 'number' || typeof value === 'boolean') params[key] = value
		else if (typeof value === 'string' && value.trim() !== '') params[key] = value.trim()
	}

	// The web UI sends the current sources and operation mode back with every encoder write. A key
	// the read did not answer is left out rather than written as -1, which the firmware rejects.
	const videoSource = await api.call('APPS_GET_VIDEO_SOURCE')
	const readSource = asNumber(videoSource['VideoSource'], -1)
	if (readSource >= 0) params['VideoSource'] = readSource
	const audioSource = await api.call('APPS_GET_AUDIO_SOURCE')
	const readAudio = asNumber(audioSource['AudioSource'], -1)
	if (readAudio >= 0) params['AudioSource'] = readAudio
	const operationMode = await api.call('APPS_GET_OPERATION_MODE')
	const readMode = asNumber(operationMode['OperationMode'], -1)
	if (readMode >= 0) params['OperationMode'] = readMode

	// Same source as writeVideoSource in actions.ts: the web UI default when it cannot be read.
	let bitrateMode = 0
	try {
		const defaults = await api.call('APPS_GET_DEFAULT_SETTINGS', { OperationMode: readMode >= 0 ? readMode : 0 })
		const value = defaults['bitrate_mode']
		if (typeof value === 'number') bitrateMode = value
	} catch {
		// Older firmware does not answer this command; the frame keeps the default value.
	}
	params['BitrateMode'] = bitrateMode

	const merged: NvsParams = { ...params, ...stripUndefined(patch) }
	for (const key of ENCODER_STRING_KEYS) {
		const value = merged[key]
		if (typeof value === 'number' || typeof value === 'boolean') merged[key] = String(value)
	}
	return merged
}

/**
 * Replays the last steps the device web UI runs after an encoder or input write: it saves the
 * stream and/or record state again with Status 2 for the current operation mode, then stops the
 * front panel LED animation with APPS_SET_OPM_LED_STOP (LedStopType -1 is the code the web UI
 * sends, on success as well as on failure).
 *
 * Measured on the NVS-33: an encoder write on its own leaves the REC and STREAM LEDs on the front
 * panel blinking, and the animation never ends because nothing tells the device it can stop, which
 * is what the module showed after a bitrate preset.
 */
export async function saveEncoderStateAndStopLed(api: NvsApi): Promise<void> {
	const mode = asNumber((await api.call('APPS_GET_OPERATION_MODE'))['OperationMode'], -1)

	if (mode === 0 || mode === 1) {
		const streaming = await api.call('APPS_GET_STREAMING_STATUS', { StreamNum: 1 })
		await api.call('APPS_SET_STREAMING_STATUS', {
			StreamNum: 1,
			StreamType: asNumber(streaming['StreamType']),
			EncoderNum: mode === 0 ? 2 : 1,
			OperationMode: mode,
			Status: 2,
		})
	}

	if (mode === 0 || mode === 2) {
		// Saving the record state while a recording is running would interrupt it.
		const status = asNumber((await api.call('APPS_GET_RECORD_STATUS'))['Status'])
		if (status !== 1) {
			const record = await api.call('APPS_GET_RECORD_PROPERTY', { RecordNum: 1 })
			// The read pads the name with a newline; the web UI sends it trimmed.
			const fileName = asString(record['FileName']).trim()
			// Without a file name the web UI only shows an error and saves nothing.
			if (fileName !== '') {
				await api.call('APPS_SET_RECORD_PROPERTY', {
					FileName: fileName,
					FileSize: asNumber(record['FileSize']),
					LoopRecord: 0,
				})
				await api.call('APPS_SET_RECORD_STATUS', {
					Status: 2,
					EncoderNum: mode === 2 ? 1 : undefined,
					OperationMode: mode,
				})
			}
		}
	}

	await api.call('APPS_SET_OPM_LED_STOP', { LedStopType: -1 })
}
