import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export type PreviewImageMode = 'png64' | 'imageBuffer'

export type PreviewRawImage = {
	/** Base64 encoded RGB24 pixel data (no header, no data URI prefix). */
	base64: string
	width: number
	height: number
}

export type PreviewGrabResult = {
	/** JPEG data URIs (full frame first, then the 9 tiles) for the png64 mode. */
	images?: string[]
	/** Raw RGB24 images (full frame first, then the 9 tiles) for the imageBuffer mode. */
	rawImages?: PreviewRawImage[]
	error?: string
}

/** The captured frame is cut into a 3 by 3 grid, one tile per key. */
export const PREVIEW_COLUMNS = 3
export const PREVIEW_ROWS = 3
export const PREVIEW_TILE_COUNT = PREVIEW_COLUMNS * PREVIEW_ROWS
/** Width of the captured frame; a multiple of 3 so every tile has whole pixels. */
export const PREVIEW_WIDTH = 384
export const PREVIEW_HEIGHT = 216
export const PREVIEW_TILE_WIDTH = PREVIEW_WIDTH / PREVIEW_COLUMNS
export const PREVIEW_TILE_HEIGHT = PREVIEW_HEIGHT / PREVIEW_ROWS

/**
 * The NVS-33 has no JPEG snapshot endpoint, so the only way to get a picture is to decode a
 * frame of its RTSP stream. That needs ffmpeg: the configured path is used first, then a copy
 * shipped in a ffmpeg folder next to main.js, then whatever `ffmpeg` is in the PATH.
 */
export function resolveFfmpeg(configured?: string): string {
	const custom = configured?.trim()
	if (custom) return custom

	try {
		const moduleDir = dirname(fileURLToPath(import.meta.url))
		const bundled = join(moduleDir, 'ffmpeg', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
		if (existsSync(bundled)) return bundled
	} catch {
		// import.meta.url is unavailable outside ESM; the PATH fallback below still applies.
	}

	return process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
}

/**
 * One ffmpeg pass decodes the stream once and writes the whole frame followed by the nine tiles
 * to the same pipe, so the 3 by 3 mosaic and the single-key preview stay in sync.
 */
function buildChain(): string[] {
	const tileLabels = Array.from({ length: PREVIEW_TILE_COUNT }, (_, index) => `s${index}`)
	const outputs = ['full', ...tileLabels.map((_, index) => `t${index}`)]

	const chain: string[] = [
		`[0:v]scale=${PREVIEW_WIDTH}:${PREVIEW_HEIGHT},split=${outputs.length}[full]${tileLabels
			.map((label) => `[${label}]`)
			.join('')}`,
	]

	for (let index = 0; index < PREVIEW_TILE_COUNT; index += 1) {
		const column = index % PREVIEW_COLUMNS
		const row = Math.floor(index / PREVIEW_COLUMNS)
		const x = column * PREVIEW_TILE_WIDTH
		const y = row * PREVIEW_TILE_HEIGHT
		chain.push(`[${tileLabels[index]}]crop=${PREVIEW_TILE_WIDTH}:${PREVIEW_TILE_HEIGHT}:${x}:${y}[t${index}]`)
	}

	return chain
}

function outputNames(): string[] {
	return ['full', ...Array.from({ length: PREVIEW_TILE_COUNT }, (_, index) => `t${index}`)]
}

function buildJpegArgs(url: string): string[] {
	const args = [
		'-hide_banner',
		'-loglevel',
		'error',
		'-rtsp_transport',
		'tcp',
		'-i',
		url,
		'-filter_complex',
		buildChain().join(';'),
	]

	for (const output of outputNames()) {
		args.push('-map', `[${output}]`, '-frames:v', '1', '-f', 'image2', '-vcodec', 'mjpeg', '-q:v', '4', 'pipe:1')
	}

	return args
}

function buildRawArgs(url: string): string[] {
	const args = [
		'-hide_banner',
		'-loglevel',
		'error',
		'-rtsp_transport',
		'tcp',
		'-i',
		url,
		'-filter_complex',
		buildChain().join(';'),
	]

	for (const output of outputNames()) {
		args.push('-map', `[${output}]`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1')
	}

	return args
}

/** Splits a buffer holding back to back JPEG images into one buffer per image. */
function splitJpegs(buffer: Buffer): Buffer[] {
	const images: Buffer[] = []
	let start = 0

	for (let index = 0; index + 1 < buffer.length; index += 1) {
		// 0xFF is stuffed inside the entropy coded data, so FFD9 only marks the end of an image.
		if (buffer[index] === 0xff && buffer[index + 1] === 0xd9) {
			images.push(buffer.subarray(start, index + 2))
			start = index + 2
			index += 1
		}
	}

	return images
}

/** Splits a buffer holding fixed-size RGB24 frames into one buffer per frame. */
function splitRaw(buffer: Buffer): PreviewRawImage[] {
	const sizes = [
		{ width: PREVIEW_WIDTH, height: PREVIEW_HEIGHT },
		...Array.from({ length: PREVIEW_TILE_COUNT }, () => ({ width: PREVIEW_TILE_WIDTH, height: PREVIEW_TILE_HEIGHT })),
	]

	const images: PreviewRawImage[] = []
	let offset = 0

	for (const { width, height } of sizes) {
		const size = width * height * 3
		if (offset + size > buffer.length) break
		images.push({ base64: buffer.subarray(offset, offset + size).toString('base64'), width, height })
		offset += size
	}

	return images
}

async function runFfmpeg(
	ffmpeg: string,
	args: string[],
	timeoutMs: number,
	parse: (buffer: Buffer) => PreviewGrabResult,
): Promise<PreviewGrabResult> {
	return new Promise((resolve) => {
		let settled = false
		const finish = (result: PreviewGrabResult): void => {
			if (settled) return
			settled = true
			resolve(result)
		}

		let child
		try {
			child = spawn(ffmpeg, args, { windowsHide: true })
		} catch (error) {
			finish({ error: error instanceof Error ? error.message : String(error) })
			return
		}

		const chunks: Buffer[] = []
		let stderr = ''

		const timer = setTimeout(() => {
			child.kill('SIGKILL')
			finish({ error: 'ffmpeg timed out' })
		}, timeoutMs)

		child.stdout?.on('data', (chunk: Buffer) => chunks.push(chunk))
		child.stderr?.on('data', (chunk: Buffer) => {
			if (stderr.length < 400) stderr += chunk.toString().slice(0, 400)
		})
		child.on('error', (error) => {
			clearTimeout(timer)
			finish({ error: error.message })
		})
		child.on('close', () => {
			clearTimeout(timer)
			const buffer = Buffer.concat(chunks)
			const parsed = parse(buffer)
			if (parsed.images || parsed.rawImages) {
				finish(parsed)
			} else {
				finish({ error: stderr.trim() || parsed.error || 'no image received' })
			}
		})
	})
}

/**
 * Decodes one frame of the RTSP stream into the full frame plus nine tile images.
 * In png64 mode the images are JPEG data URIs; in imageBuffer mode they are raw RGB24
 * pixel buffers for the imageBuffer feedback property.
 */
export async function grabFrame(
	ffmpeg: string,
	url: string,
	mode: PreviewImageMode = 'png64',
	timeoutMs = 15000,
): Promise<PreviewGrabResult> {
	if (mode === 'imageBuffer') {
		return runFfmpeg(ffmpeg, buildRawArgs(url), timeoutMs, (buffer) => {
			const rawImages = splitRaw(buffer)
			return rawImages.length >= PREVIEW_TILE_COUNT + 1
				? { rawImages }
				: { error: `only ${rawImages.length} of ${PREVIEW_TILE_COUNT + 1} images received` }
		})
	}

	return runFfmpeg(ffmpeg, buildJpegArgs(url), timeoutMs, (buffer) => {
		const images = splitJpegs(buffer)
		return images.length >= PREVIEW_TILE_COUNT + 1
			? { images: images.map((image) => `data:image/jpeg;base64,${image.toString('base64')}`) }
			: { error: `only ${images.length} of ${PREVIEW_TILE_COUNT + 1} images received` }
	})
}

/** Human readable status for the button, from the last grab attempt and the device state. */
export function previewStatusText(input: {
	enabled: boolean
	ffmpegPresent: boolean
	streaming: boolean
	signal: boolean
	hasImage: boolean
	error: string
}): string {
	if (!input.enabled) return 'Preview disabled'
	if (!input.ffmpegPresent) return 'ffmpeg not found'
	if (!input.streaming) return 'No stream\nStart streaming'
	if (!input.signal) return 'No signal'
	if (input.hasImage) return 'Ready'
	if (input.error) {
		const error = input.error.toLowerCase()
		if (error.includes('enoent') || error.includes('not found')) return 'ffmpeg not found'
		// Nothing came back from the stream: it is not serving yet, rather than a broken pipeline.
		if (
			error.includes('timed out') ||
			error.includes('connection') ||
			error.includes('only 0 of') ||
			error.includes('no image received')
		) {
			return 'No stream\nStart streaming'
		}
		return 'Preview error'
	}
	return 'Waiting for frame…'
}
