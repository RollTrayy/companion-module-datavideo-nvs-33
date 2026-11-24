import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'

export type NvsParamValue = string | number | boolean
export type NvsParams = Record<string, NvsParamValue | undefined>
export type NvsResponse = Record<string, unknown>

export type LogLevel = 'error' | 'warn' | 'info' | 'debug'
export type LogFn = (level: LogLevel, message: string) => void

/** Most commands answer in a few dozen milliseconds, so the default stays short. */
const DEFAULT_TIMEOUT_MS = 5000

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
	 * queued, so every call goes through this chain instead of running in parallel.
	 */
	private queue: Promise<unknown> = Promise.resolve()

	/** Sends a command to the device, logging in and retrying once if the session expired. */
	async call(fn: string, params: NvsParams = {}, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<NvsResponse> {
		const task = this.queue.then(
			async () => this.callNow(fn, params, timeoutMs),
			async () => this.callNow(fn, params, timeoutMs),
		)
		this.queue = task.then(
			() => undefined,
			() => undefined,
		)
		return task
	}

	private async callNow(fn: string, params: NvsParams, timeoutMs: number): Promise<NvsResponse> {
		let response = await this.postWithSession(fn, params, timeoutMs)

		const error = response['_error_']
		if (typeof error === 'string' && error.trim() !== '' && error.toLowerCase() !== 'ok') {
			if (this.isSessionError(error)) {
				this.sessid = null
				response = await this.postWithSession(fn, params, timeoutMs)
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
				const reason = RECORD_COMMANDS.has(fn)
					? (RECORD_RETURN_ERRORS[numeric] ?? `device error ${numeric}`)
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
