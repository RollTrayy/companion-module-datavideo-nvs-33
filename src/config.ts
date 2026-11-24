import type { SomeCompanionConfigField } from '@companion-module/base'

export type ModuleConfig = {
	host: string
	port: number
	username: string
	channel: number
	pollInterval: number
	previewEnabled: boolean
	previewInterval: number
	previewRtspPort: number
	ffmpegPath: string
	previewImageMode: 'png64' | 'imageBuffer'
}

export type ModuleSecrets = {
	password?: string
	apiPassword?: string
}

export function GetConfigFields(): SomeCompanionConfigField[] {
	return [
		{
			type: 'static-text',
			id: 'info',
			label: 'Information',
			width: 12,
			value:
				'Controls a Datavideo NVS-33 over its HTTP JSON API. The factory default address is 192.168.1.60, ' +
				'username "admin" and password "0000". Leave the password empty to use the factory default. ' +
				'The API login password is the password of the device API account: some firmware keeps it on the ' +
				'factory value "000000" even when the web interface password was changed.',
		},
		{
			type: 'textinput',
			id: 'host',
			label: 'Device address (IP or hostname)',
			width: 8,
			default: '192.168.1.60',
			minLength: 1,
		},
		{
			type: 'number',
			id: 'port',
			label: 'HTTP port',
			width: 4,
			min: 1,
			max: 65535,
			default: 80,
		},
		{
			type: 'textinput',
			id: 'username',
			label: 'Username',
			width: 6,
			default: 'admin',
		},
		{
			type: 'secret-text',
			id: 'password',
			label: 'Password (empty = factory default "0000")',
			width: 6,
		},
		{
			type: 'secret-text',
			id: 'apiPassword',
			label: 'API login password (factory default "000000")',
			width: 6,
			default: '000000',
		},
		{
			type: 'number',
			id: 'channel',
			label: 'Device channel (/ _devN endpoint)',
			width: 6,
			min: 0,
			max: 3,
			default: 0,
		},
		{
			type: 'number',
			id: 'pollInterval',
			label: 'Poll interval (ms, 0 = on demand only)',
			width: 6,
			min: 0,
			max: 60000,
			default: 3000,
		},
		{
			type: 'static-text',
			id: 'preview-info',
			label: 'Video preview',
			width: 12,
			value:
				'The NVS-33 has no JPEG snapshot function, so the preview decodes a single frame of its RTSP ' +
				'stream with ffmpeg and shows it on a button. The RTSP server of the device only runs while a ' +
				'stream is started (any protocol), so the preview shows a readable message otherwise ' +
				'(no stream, no signal, ffmpeg missing or error). ffmpeg is looked up in ' +
				'the path below, then in a "ffmpeg" folder next to the module, then in the system PATH. ' +
				'The image mode selects how the frame is drawn: png64 (JPEG image, default) or imageBuffer ' +
				'(raw RGB pixels). Switch to imageBuffer if the preview stays blank on your Companion version.',
		},
		{
			type: 'checkbox',
			id: 'previewEnabled',
			label: 'Enable the video preview',
			width: 4,
			default: true,
		},
		{
			type: 'number',
			id: 'previewInterval',
			label: 'Preview refresh interval (ms)',
			width: 4,
			min: 2000,
			max: 120000,
			default: 10000,
		},
		{
			type: 'number',
			id: 'previewRtspPort',
			label: 'RTSP port of the device',
			width: 4,
			min: 1,
			max: 65535,
			default: 554,
		},
		{
			type: 'textinput',
			id: 'ffmpegPath',
			label: 'ffmpeg path (empty = automatic)',
			width: 12,
			default: '',
		},
		{
			type: 'dropdown',
			id: 'previewImageMode',
			label: 'Preview image mode (png64 = JPEG, imageBuffer = raw RGB fallback)',
			width: 12,
			choices: [
				{ id: 'png64', label: 'png64 (JPEG data URI, default)' },
				{ id: 'imageBuffer', label: 'imageBuffer (raw RGB pixels, fallback)' },
			],
			default: 'png64',
		},
	]
}
