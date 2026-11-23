// Exercises the module's recording actions against the device, using the same
// code path as the module (dist/nvs.js) through tools/nvs-proxy.mjs.
//
// Usage: node tools/test-record.mjs

import { NvsApi, RECORD_COMMAND_TIMEOUT_MS, asNumber, asString } from '../dist/nvs.js'

const api = new NvsApi(
	{ host: '127.0.0.1', port: 8099, username: 'admin', password: 'via-proxy', apiPassword: '000000', channel: 0 },
	(level, message) => {
		if (level !== 'debug') console.log(`      [device ${level}] ${message}`)
	},
)

const RECORD_WRITABLE_KEYS = ['FileName', 'FileSize', 'LoopRecord']

const results = []
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function assert(condition, message) {
	if (!condition) throw new Error(message)
}

async function step(name, fn) {
	try {
		const detail = await fn()
		results.push({ name, ok: true })
		console.log(`PASS  ${name}${detail === undefined ? '' : ` -> ${detail}`}`)
	} catch (error) {
		results.push({ name, ok: false, detail: error.message })
		console.log(`FAIL  ${name} -> ${error.message}`)
	}
}

async function recordStatus(record) {
	const response = await api.call('APPS_GET_RECORD_STATUS', { RecordNum: record })
	return { status: asNumber(response['Status']), fileName: asString(response['RecordingFileName']) }
}

async function waitForStatus(record, expected, timeoutMs = 25000) {
	const started = Date.now()
	let last = null
	while (Date.now() - started < timeoutMs) {
		last = await recordStatus(record)
		if (last.status === expected) return `${Date.now() - started} ms (file: ${last.fileName || '-'})`
		await sleep(500)
	}
	throw new Error(`status is ${last?.status}, expected ${expected}`)
}

async function recordProperty(record) {
	const data = await api.call('APPS_GET_RECORD_PROPERTY', { RecordNum: record })
	return {
		FileName: asString(data['FileName']).trim(),
		FileSize: asNumber(data['FileSize']),
		LoopRecord: asNumber(data['LoopRecord']),
	}
}

const setRecordStatus = (record, status) =>
	api.call(
		'APPS_SET_RECORD_STATUS',
		{ RecordNum: record, EncoderNum: record === 2 ? 1 : 0, Status: status },
		RECORD_COMMAND_TIMEOUT_MS,
	)

console.log('== Login ==')
await api.login()
console.log(`PASS  login (record commands use a ${RECORD_COMMAND_TIMEOUT_MS / 1000} s timeout)`)

console.log('\n== 1. Reading the recording properties ==')
let original = null
await step('APPS_GET_RECORD_PROPERTY', async () => {
	original = await recordProperty(1)
	return JSON.stringify(original)
})

console.log('\n== 2. Reading the recording status ==')
for (const record of [1, 2]) {
	await step(`APPS_GET_RECORD_STATUS record ${record}`, async () => {
		const state = await recordStatus(record)
		return `Status=${state.status} file=${state.fileName || '-'}`
	})
}

console.log('\n== 3. Action "Recording: Set file properties" ==')
await step('set FileName=NVS33TEST and split size 2 GB', async () => {
	await api.setWithMerge(
		'APPS_GET_RECORD_PROPERTY',
		{ RecordNum: 1 },
		'APPS_SET_RECORD_PROPERTY',
		RECORD_WRITABLE_KEYS,
		{ FileName: 'NVS33TEST', FileSize: 2048 },
	)
	const readBack = await recordProperty(1)
	assert(readBack.FileName === 'NVS33TEST', `FileName=${JSON.stringify(readBack.FileName)}`)
	assert(readBack.FileSize === 2048, `FileSize=${readBack.FileSize}`)
	return JSON.stringify(readBack)
})

console.log('\n== 4. Actions "Recording: Stop" then "Recording: Start" ==')
await step('record_stop', async () => {
	await setRecordStatus(1, 0)
	return await waitForStatus(1, 0)
})

await step('record_start', async () => {
	await setRecordStatus(1, 1)
	return await waitForStatus(1, 1)
})

await step('recording keeps running for 5 s and reports a file name', async () => {
	await sleep(5000)
	const state = await recordStatus(1)
	assert(state.status === 1, `status dropped to ${state.status}`)
	assert(state.fileName.length > 0, 'no file name reported')
	return state.fileName
})

await step('recording media is readable during recording', async () => {
	const media = await api.call('APPS_GET_USB_INFO')
	const total = asNumber(media['TotalCapacity'])
	const remain = asNumber(media['RemainCapacity'])
	assert(total > 0, 'no total capacity reported')
	return `${(remain / 1024).toFixed(2)} GB free of ${(total / 1024).toFixed(2)} GB`
})

console.log('\n== 5. Action "Recording: Toggle" ==')
await step('toggle -> stop', async () => {
	const before = await recordStatus(1)
	await setRecordStatus(1, before.status === 1 ? 0 : 1)
	return await waitForStatus(1, 0)
})

await step('toggle -> start', async () => {
	const before = await recordStatus(1)
	await setRecordStatus(1, before.status === 1 ? 0 : 1)
	return await waitForStatus(1, 1)
})

await step('final stop', async () => {
	await setRecordStatus(1, 0)
	return await waitForStatus(1, 0)
})

console.log('\n== 6. Sub recording (record 2 / encoder 1) ==')
await step('record 2 start then stop', async () => {
	let startError = ''
	try {
		await setRecordStatus(2, 1)
		await sleep(2000)
	} catch (error) {
		startError = error.message
	}
	const after = await recordStatus(2)
	if (after.status === 1) await setRecordStatus(2, 0)
	return `status after start=${after.status}${startError ? ` (device error: ${startError})` : ''}`
})

console.log('\n== 7. Restoring the original file properties ==')
await step('restore FileName/FileSize', async () => {
	assert(original !== null, 'original properties unavailable')
	await api.setWithMerge(
		'APPS_GET_RECORD_PROPERTY',
		{ RecordNum: 1 },
		'APPS_SET_RECORD_PROPERTY',
		RECORD_WRITABLE_KEYS,
		original,
	)
	return JSON.stringify(await recordProperty(1))
})

const failed = results.filter((r) => !r.ok)
console.log(`\n== Summary: ${results.length - failed.length}/${results.length} passed ==`)
for (const failure of failed) console.log(`  FAILED: ${failure.name} -> ${failure.detail}`)
process.exit(failed.length === 0 ? 0 : 1)
