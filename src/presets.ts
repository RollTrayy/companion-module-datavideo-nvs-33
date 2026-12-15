import type { CompanionPresetDefinitions, CompanionPresetSection } from '@companion-module/base'
import type ModuleInstance from './main.js'
import type { ModuleSchema } from './main.js'

const MODULE_ID = 'datavideo-nvs-33'

export function UpdatePresets(self: ModuleInstance): void {
	const presets: CompanionPresetDefinitions<ModuleSchema> = {}

	presets['stream_toggle_rtmp'] = {
		type: 'simple',
		name: 'Main stream: RTMP on/off',
		style: {
			text: `RTMP\\n$(${MODULE_ID}:streaming_main_status)`,
			size: '14',
			color: 0xffffff,
			bgcolor: 0x000000,
		},
		steps: [{ down: [{ actionId: 'streaming_toggle', options: { stream: 1, streamType: 1 } }], up: [] }],
		feedbacks: [
			{
				feedbackId: 'streaming_active',
				options: { stream: 1, streamType: 1 },
				style: { bgcolor: 0x00ff00, color: 0x000000 },
			},
		],
	}

	presets['stream_toggle_rtsp'] = {
		type: 'simple',
		name: 'Main stream: RTSP on/off',
		style: {
			text: `RTSP\\n$(${MODULE_ID}:streaming_main_status)`,
			size: '14',
			color: 0xffffff,
			bgcolor: 0x000000,
		},
		steps: [{ down: [{ actionId: 'streaming_toggle', options: { stream: 1, streamType: 0 } }], up: [] }],
		feedbacks: [
			{
				feedbackId: 'streaming_active',
				options: { stream: 1, streamType: 0 },
				style: { bgcolor: 0x00ff00, color: 0x000000 },
			},
		],
	}

	presets['stream_toggle_hls'] = {
		type: 'simple',
		name: 'Main stream: HLS on/off',
		style: {
			text: `HLS\\n$(${MODULE_ID}:streaming_main_status)`,
			size: '14',
			color: 0xffffff,
			bgcolor: 0x000000,
		},
		steps: [{ down: [{ actionId: 'streaming_toggle', options: { stream: 1, streamType: 3 } }], up: [] }],
		feedbacks: [
			{
				feedbackId: 'streaming_active',
				options: { stream: 1, streamType: 3 },
				style: { bgcolor: 0x00ff00, color: 0x000000 },
			},
		],
	}

	presets['stream_toggle_srt'] = {
		type: 'simple',
		name: 'Main stream: SRT on/off',
		style: {
			text: `SRT\\n$(${MODULE_ID}:streaming_main_status)`,
			size: '14',
			color: 0xffffff,
			bgcolor: 0x000000,
		},
		steps: [{ down: [{ actionId: 'streaming_toggle', options: { stream: 1, streamType: 4 } }], up: [] }],
		feedbacks: [
			{
				feedbackId: 'streaming_active',
				options: { stream: 1, streamType: 4 },
				style: { bgcolor: 0x00ff00, color: 0x000000 },
			},
		],
	}

	presets['stream_stop_all'] = {
		type: 'simple',
		name: 'Streaming: Stop main and sub',
		style: { text: '⏹\\nAll streams', size: '14', color: 0x000000, bgcolor: 0xff0000 },
		steps: [
			{
				down: [
					{ actionId: 'streaming_stop', options: { stream: 1 } },
					{ actionId: 'streaming_stop', options: { stream: 2 } },
				],
				up: [],
			},
		],
		feedbacks: [
			{
				feedbackId: 'streaming_any',
				options: {},
				style: { bgcolor: 0x00ff00, color: 0x000000 },
			},
		],
	}

	presets['record_toggle'] = {
		type: 'simple',
		name: 'Main recording: on/off',
		style: {
			text: `⏺\\n$(${MODULE_ID}:recording_main_status)`,
			size: '14',
			color: 0xffffff,
			bgcolor: 0x000000,
		},
		steps: [{ down: [{ actionId: 'record_toggle', options: { record: 1 } }], up: [] }],
		feedbacks: [
			{
				feedbackId: 'recording_active',
				options: { record: 1 },
				style: { bgcolor: 0xff0000, color: 0xffffff },
			},
		],
	}

	presets['record_status_indicator'] = {
		type: 'simple',
		name: 'Recording status: red while recording, black when idle',
		style: {
			text: `● REC\\n$(${MODULE_ID}:recording_main_status)`,
			size: '14',
			color: 0xffffff,
			bgcolor: 0x000000,
		},
		steps: [{ down: [{ actionId: 'record_toggle', options: { record: 1 } }], up: [] }],
		feedbacks: [
			{
				feedbackId: 'recording_active',
				options: { record: 1 },
				style: { bgcolor: 0xff0000, color: 0xffffff },
			},
		],
	}

	presets['record_start'] = {
		type: 'simple',
		name: 'Recording: Start',
		style: { text: '⏺\\nRecord', size: '14', color: 0x000000, bgcolor: 0xff0000 },
		steps: [{ down: [{ actionId: 'record_start', options: { record: 1 } }], up: [] }],
		feedbacks: [],
	}

	presets['record_stop'] = {
		type: 'simple',
		name: 'Recording: Stop',
		style: { text: '⏹\\nStop rec', size: '14', color: 0xffffff, bgcolor: 0x000000 },
		steps: [{ down: [{ actionId: 'record_stop', options: { record: 1 } }], up: [] }],
		feedbacks: [],
	}

	presets['input_sdi'] = {
		type: 'simple',
		name: 'Input: SDI',
		style: { text: 'SDI', size: '18', color: 0xffffff, bgcolor: 0x000000 },
		steps: [{ down: [{ actionId: 'video_source_set', options: { source: 6 } }], up: [] }],
		feedbacks: [
			{
				feedbackId: 'video_source_is',
				options: { source: 6 },
				style: { bgcolor: 0x0000ff, color: 0xffffff },
			},
		],
	}

	presets['input_hdmi'] = {
		type: 'simple',
		name: 'Input: HDMI',
		style: { text: 'HDMI', size: '18', color: 0xffffff, bgcolor: 0x000000 },
		steps: [{ down: [{ actionId: 'video_source_set', options: { source: 2 } }], up: [] }],
		feedbacks: [
			{
				feedbackId: 'video_source_is',
				options: { source: 2 },
				style: { bgcolor: 0x0000ff, color: 0xffffff },
			},
		],
	}

	presets['audio_embedded'] = {
		type: 'simple',
		name: 'Audio: Embedded',
		style: { text: 'Audio\\nEmbedded', size: '14', color: 0xffffff, bgcolor: 0x000000 },
		steps: [{ down: [{ actionId: 'audio_source_set', options: { source: 0 } }], up: [] }],
		feedbacks: [
			{
				feedbackId: 'audio_source_is',
				options: { source: 0 },
				style: { bgcolor: 0x0000ff, color: 0xffffff },
			},
		],
	}

	presets['audio_rca'] = {
		type: 'simple',
		name: 'Audio: RCA / line-in',
		style: { text: 'Audio\\nRCA', size: '14', color: 0xffffff, bgcolor: 0x000000 },
		steps: [{ down: [{ actionId: 'audio_source_set', options: { source: 1 } }], up: [] }],
		feedbacks: [
			{
				feedbackId: 'audio_source_is',
				options: { source: 1 },
				style: { bgcolor: 0x0000ff, color: 0xffffff },
			},
		],
	}

	presets['audio_volume_up'] = {
		type: 'simple',
		name: 'Audio: Volume up',
		style: { text: '🔈\\n+10', size: '18', color: 0xffffff, bgcolor: 0x000000 },
		steps: [{ down: [{ actionId: 'audio_volume_adjust', options: { amount: 10 } }], up: [] }],
		feedbacks: [],
	}

	presets['audio_volume_down'] = {
		type: 'simple',
		name: 'Audio: Volume down',
		style: { text: '🔉\\n-10', size: '18', color: 0xffffff, bgcolor: 0x000000 },
		steps: [{ down: [{ actionId: 'audio_volume_adjust', options: { amount: -10 } }], up: [] }],
		feedbacks: [],
	}

	// Every video bitrate the Operation page of the device web UI offers for the main encoder
	// (select #set_bitrate0, FW20210205NVS_V07). All of them are accepted by the firmware and read
	// back unchanged, including the three high values that the page only shows in Record Only mode.
	const encoderBitrates: [number, string][] = [
		[16000, '16 Mbps'],
		[12288, '12 Mbps'],
		[10240, '10 Mbps'],
		[8192, '8 Mbps'],
		[7000, '7 Mbps'],
		[6000, '6 Mbps'],
		[5000, '5 Mbps'],
		[4000, '4 Mbps'],
		[3000, '3 Mbps'],
		[2500, '2.5 Mbps'],
		[2000, '2 Mbps'],
		[1500, '1.5 Mbps'],
		[1000, '1 Mbps'],
		[512, '512 kbps'],
		[256, '256 kbps'],
	]
	const bitratePresets: string[] = []
	for (const [bitrate, label] of encoderBitrates) {
		const id = `encoder_bitrate_${bitrate}`
		bitratePresets.push(id)
		presets[id] = {
			type: 'simple',
			name: `Encoder: Bitrate ${bitrate} kbps`,
			style: { text: `Bitrate\\n${label}`, size: '14', color: 0xffffff, bgcolor: 0x000000 },
			steps: [{ down: [{ actionId: 'encoder_set_bitrate', options: { encoder: 0, bitrate } }], up: [] }],
			feedbacks: [
				{
					feedbackId: 'encoder_bitrate_is',
					options: { encoder: 0, bitrate },
					style: { bgcolor: 0x0000ff, color: 0xffffff },
				},
			],
		}
	}

	// Compatibility aliases: buttons placed with module 1.x reference these preset ids. They point to
	// the web UI values of 8, 4 and 1.5 Mbps (8192, 4000 and 1500 kbps), the values the device web
	// UI applies for High, Mid and Low.
	presets['encoder_bitrate_high'] = presets['encoder_bitrate_8192']
	presets['encoder_bitrate_medium'] = presets['encoder_bitrate_4000']
	presets['encoder_bitrate_low'] = presets['encoder_bitrate_1500']

	// The three H.264 profiles the Operation page of the device web UI offers for the main encoder
	// (select #set_profile0, FW20210205NVS_V07), with the same values as ENCODER_PROFILES.
	const encoderProfiles: [number, string][] = [
		[2, 'High'],
		[1, 'Main'],
		[0, 'Baseline'],
	]
	const profilePresets: string[] = []
	for (const [profile, label] of encoderProfiles) {
		const id = `encoder_profile_${profile}`
		profilePresets.push(id)
		presets[id] = {
			type: 'simple',
			name: `Encoder: Profile ${label}`,
			style: { text: `Profile\\n${label}`, size: '14', color: 0xffffff, bgcolor: 0x000000 },
			steps: [{ down: [{ actionId: 'encoder_set_profile', options: { encoder: 0, profile } }], up: [] }],
			feedbacks: [
				{
					feedbackId: 'encoder_profile_is',
					options: { encoder: 0, profile },
					style: { bgcolor: 0x0000ff, color: 0xffffff },
				},
			],
		}
	}

	// The three bitrate modes of the device Operation page (select #set_bitrateMode: High, Mid,
	// Low). Applying one moves the H/M/L LED on the front panel.
	const encoderBitrateModes: [number, string][] = [
		[2, 'High'],
		[1, 'Mid'],
		[0, 'Low'],
	]
	const bitrateModePresets: string[] = []
	for (const [mode, label] of encoderBitrateModes) {
		const id = `encoder_bitrate_mode_${mode}`
		bitrateModePresets.push(id)
		presets[id] = {
			type: 'simple',
			name: `Encoder: Bitrate mode ${label}`,
			style: { text: `Bitrate mode\\n${label}`, size: '14', color: 0xffffff, bgcolor: 0x000000 },
			steps: [{ down: [{ actionId: 'encoder_set_bitrate_mode', options: { mode } }], up: [] }],
			feedbacks: [
				{
					feedbackId: 'encoder_bitrate_mode_is',
					options: { mode },
					style: { bgcolor: 0x0000ff, color: 0xffffff },
				},
			],
		}
	}

	presets['pgm_full'] = {
		type: 'simple',
		name: 'PGM: Full screen',
		style: { text: 'PGM\\nFull', size: '14', color: 0xffffff, bgcolor: 0x000000 },
		steps: [
			{
				down: [
					{
						actionId: 'pgm_set_layout',
						options: { pgmType: 3, arg1: 1, arg2: 2, bgColor: 0x000000, scale: 1 },
					},
				],
				up: [],
			},
		],
		feedbacks: [
			{
				feedbackId: 'pgm_type_is',
				options: { pgmType: 3 },
				style: { bgcolor: 0xffff00, color: 0x000000 },
			},
		],
	}

	presets['pgm_pip'] = {
		type: 'simple',
		name: 'PGM: PIP',
		style: { text: 'PGM\\nPIP', size: '14', color: 0xffffff, bgcolor: 0x000000 },
		steps: [
			{
				down: [
					{
						actionId: 'pgm_set_layout',
						options: { pgmType: 2, arg1: 1, arg2: 2, bgColor: 0x000000, scale: 1 },
					},
				],
				up: [],
			},
		],
		feedbacks: [
			{
				feedbackId: 'pgm_type_is',
				options: { pgmType: 2 },
				style: { bgcolor: 0xffff00, color: 0x000000 },
			},
		],
	}

	presets['pgm_pbp'] = {
		type: 'simple',
		name: 'PGM: PBP',
		style: { text: 'PGM\\nPBP', size: '14', color: 0xffffff, bgcolor: 0x000000 },
		steps: [
			{
				down: [
					{
						actionId: 'pgm_set_layout',
						options: { pgmType: 0, arg1: 1, arg2: 2, bgColor: 0x000000, scale: 1 },
					},
				],
				up: [],
			},
		],
		feedbacks: [
			{
				feedbackId: 'pgm_type_is',
				options: { pgmType: 0 },
				style: { bgcolor: 0xffff00, color: 0x000000 },
			},
		],
	}

	presets['multiview_multi'] = {
		type: 'simple',
		name: 'Monitor: Multiview',
		style: { text: 'Mon\\nMulti', size: '14', color: 0xffffff, bgcolor: 0x000000 },
		steps: [{ down: [{ actionId: 'multiview_set_type', options: { multiviewType: 0 } }], up: [] }],
		feedbacks: [
			{
				feedbackId: 'multiview_type_is',
				options: { multiviewType: 0 },
				style: { bgcolor: 0x0000ff, color: 0xffffff },
			},
		],
	}

	presets['multiview_pgm'] = {
		type: 'simple',
		name: 'Monitor: PGM',
		style: { text: 'Mon\\nPGM', size: '14', color: 0xffffff, bgcolor: 0x000000 },
		steps: [{ down: [{ actionId: 'multiview_set_type', options: { multiviewType: 1 } }], up: [] }],
		feedbacks: [
			{
				feedbackId: 'multiview_type_is',
				options: { multiviewType: 1 },
				style: { bgcolor: 0x0000ff, color: 0xffffff },
			},
		],
	}

	presets['storage_sd_info'] = {
		type: 'simple',
		name: 'Storage: SD free space',
		style: {
			text: `SD\\n$(${MODULE_ID}:storage_remaining)\\n/ $(${MODULE_ID}:storage_capacity)`,
			size: '7',
			color: 0xffffff,
			bgcolor: 0x000000,
		},
		steps: [{ down: [{ actionId: 'refresh', options: {} }], up: [] }],
		feedbacks: [],
	}

	presets['input_sdi_format'] = {
		type: 'simple',
		name: 'Input: SDI format (resolution / fps / scan)',
		style: {
			text: `SDI\\n$(${MODULE_ID}:input_resolution) $(${MODULE_ID}:input_framerate) fps\\n$(${MODULE_ID}:input_scan)`,
			size: '7',
			color: 0xffffff,
			bgcolor: 0x000000,
		},
		steps: [{ down: [{ actionId: 'refresh', options: {} }], up: [] }],
		feedbacks: [
			{
				feedbackId: 'signal_present',
				options: {},
				style: { bgcolor: 0x00ff00, color: 0x000000 },
			},
		],
	}

	presets['input_active'] = {
		type: 'simple',
		name: 'Input: active source (SDI/HDMI)',
		style: {
			text: `IN\\n$(${MODULE_ID}:video_source)`,
			size: '18',
			color: 0xffffff,
			bgcolor: 0x000000,
		},
		steps: [{ down: [{ actionId: 'refresh', options: {} }], up: [] }],
		feedbacks: [],
	}

	presets['device_refresh'] = {
		type: 'simple',
		name: 'Device: Refresh state',
		style: { text: '⟳\\nRefresh', size: '18', color: 0xffffff, bgcolor: 0x222222 },
		steps: [{ down: [{ actionId: 'refresh', options: {} }], up: [] }],
		feedbacks: [],
	}

	presets['device_reboot'] = {
		type: 'simple',
		name: 'Device: Reboot',
		style: { text: '⏻\\nReboot', size: '14', color: 0xffffff, bgcolor: 0xff0000 },
		steps: [{ down: [{ actionId: 'device_reboot', options: {} }], up: [] }],
		feedbacks: [],
	}

	const structure: CompanionPresetSection<ModuleSchema>[] = [
		{
			id: 'streaming',
			name: 'Streaming',
			definitions: [
				{
					id: 'streaming-group',
					type: 'simple',
					name: 'Main stream',
					presets: [
						'stream_toggle_rtmp',
						'stream_toggle_rtsp',
						'stream_toggle_hls',
						'stream_toggle_srt',
						'stream_stop_all',
					],
				},
			],
		},
		{
			id: 'recording',
			name: 'Recording',
			definitions: [
				{
					id: 'recording-group',
					type: 'simple',
					name: 'Record to card',
					presets: ['record_toggle', 'record_status_indicator', 'record_start', 'record_stop'],
				},
			],
		},
		{
			id: 'input',
			name: 'Input and audio',
			definitions: [
				{ id: 'video-group', type: 'simple', name: 'Video input', presets: ['input_sdi', 'input_hdmi'] },
				{ id: 'audio-group', type: 'simple', name: 'Audio', presets: ['audio_embedded', 'audio_rca'] },
				{ id: 'volume-group', type: 'simple', name: 'Volume', presets: ['audio_volume_up', 'audio_volume_down'] },
			],
		},
		{
			id: 'encoder',
			name: 'Encoder',
			definitions: [
				{
					id: 'bitrate-group',
					type: 'simple',
					name: 'Main encoder bitrate',
					presets: bitratePresets,
				},
				{
					id: 'bitrate-mode-group',
					type: 'simple',
					name: 'Encoder bitrate mode',
					presets: bitrateModePresets,
				},
				{
					id: 'profile-group',
					type: 'simple',
					name: 'Main encoder H.264 profile',
					presets: profilePresets,
				},
			],
		},
		{
			id: 'production',
			name: 'Production (multi-channel models)',
			description: 'These presets use functions that are only available on the multi-channel Datavideo models.',
			definitions: [
				{ id: 'pgm-group', type: 'simple', name: 'PGM layout', presets: ['pgm_full', 'pgm_pip', 'pgm_pbp'] },
				{ id: 'monitor-group', type: 'simple', name: 'Monitor output', presets: ['multiview_multi', 'multiview_pgm'] },
			],
		},
		{
			id: 'info',
			name: 'Information',
			definitions: [
				{
					id: 'info-group',
					type: 'simple',
					name: 'Device info',
					presets: ['storage_sd_info', 'input_sdi_format', 'input_active'],
				},
			],
		},
		{
			id: 'device',
			name: 'Device',
			definitions: [
				{ id: 'device-group', type: 'simple', name: 'Device control', presets: ['device_refresh', 'device_reboot'] },
			],
		},
	]

	self.setPresetDefinitions(structure, presets)
}
