import type ModuleInstance from './main.js'
import { AUDIO_SOURCES, MULTIVIEW_TYPES, PGM_TYPES, STREAM_TYPES, VIDEO_SOURCES } from './labels.js'

export type FeedbacksSchema = {
	streaming_active: { type: 'boolean'; options: { stream: number; streamType: number } }
	streaming_any: { type: 'boolean'; options: Record<string, never> }
	recording_active: { type: 'boolean'; options: { record: number } }
	recording_any: { type: 'boolean'; options: Record<string, never> }
	video_source_is: { type: 'boolean'; options: { source: number } }
	audio_source_is: { type: 'boolean'; options: { source: number } }
	signal_present: { type: 'boolean'; options: Record<string, never> }
	pgm_type_is: { type: 'boolean'; options: { pgmType: number } }
	multiview_type_is: { type: 'boolean'; options: { multiviewType: number } }
	hls_preview_active: { type: 'boolean'; options: Record<string, never> }
	video_preview: { type: 'advanced'; options: Record<string, never> }
	video_preview_tile: { type: 'advanced'; options: { tile: number } }
	preview_active: { type: 'boolean'; options: Record<string, never> }
	preview_available: { type: 'boolean'; options: Record<string, never> }
	preview_unavailable: { type: 'boolean'; options: Record<string, never> }
}

const streamChoices = [
	{ id: 1, label: 'Main stream' },
	{ id: 2, label: 'Sub stream' },
]

const streamTypeChoices = Object.entries(STREAM_TYPES).map(([id, label]) => ({ id: Number(id), label }))

const recordChoices = [
	{ id: 1, label: 'Main recording' },
	{ id: 2, label: 'Sub recording' },
]

const videoSourceChoices = Object.entries(VIDEO_SOURCES).map(([id, label]) => ({ id: Number(id), label }))

const audioSourceChoices = Object.entries(AUDIO_SOURCES).map(([id, label]) => ({ id: Number(id), label }))

const pgmTypeChoices = Object.entries(PGM_TYPES).map(([id, label]) => ({ id: Number(id), label }))

const multiviewChoices = Object.entries(MULTIVIEW_TYPES).map(([id, label]) => ({ id: Number(id), label }))

const tileChoices = [
	{ id: 1, label: '1 (top left)' },
	{ id: 2, label: '2 (top middle)' },
	{ id: 3, label: '3 (top right)' },
	{ id: 4, label: '4 (middle left)' },
	{ id: 5, label: '5 (centre)' },
	{ id: 6, label: '6 (middle right)' },
	{ id: 7, label: '7 (bottom left)' },
	{ id: 8, label: '8 (bottom middle)' },
	{ id: 9, label: '9 (bottom right)' },
]

export function UpdateFeedbacks(self: ModuleInstance): void {
	self.setFeedbackDefinitions({
		streaming_active: {
			name: 'Streaming is active',
			type: 'boolean',
			defaultStyle: { bgcolor: 0x00ff00, color: 0x000000 },
			options: [
				{ id: 'stream', type: 'dropdown', label: 'Stream', choices: streamChoices, default: 1 },
				{ id: 'streamType', type: 'dropdown', label: 'Protocol', choices: streamTypeChoices, default: 1 },
			],
			callback: (feedback) => {
				const stream = self.state.streaming[feedback.options.stream]
				return !!stream && stream.status === 1 && stream.streamType === feedback.options.streamType
			},
		},
		streaming_any: {
			name: 'Any streaming is active',
			type: 'boolean',
			defaultStyle: { bgcolor: 0x00ff00, color: 0x000000 },
			options: [],
			callback: () => self.state.streaming[1].status === 1 || self.state.streaming[2].status === 1,
		},
		recording_active: {
			name: 'Recording is active',
			type: 'boolean',
			defaultStyle: { bgcolor: 0xff0000, color: 0xffffff },
			options: [{ id: 'record', type: 'dropdown', label: 'Recording', choices: recordChoices, default: 1 }],
			callback: (feedback) => self.state.recording[feedback.options.record]?.status === 1,
		},
		recording_any: {
			name: 'Any recording is active',
			type: 'boolean',
			defaultStyle: { bgcolor: 0xff0000, color: 0xffffff },
			options: [],
			callback: () => self.state.recording[1].status === 1 || self.state.recording[2].status === 1,
		},
		video_source_is: {
			name: 'Video input is selected',
			type: 'boolean',
			defaultStyle: { bgcolor: 0x0000ff, color: 0xffffff },
			options: [{ id: 'source', type: 'dropdown', label: 'Video input', choices: videoSourceChoices, default: 6 }],
			callback: (feedback) => self.state.videoSource === feedback.options.source,
		},
		audio_source_is: {
			name: 'Audio input is selected',
			type: 'boolean',
			defaultStyle: { bgcolor: 0x0000ff, color: 0xffffff },
			options: [{ id: 'source', type: 'dropdown', label: 'Audio input', choices: audioSourceChoices, default: 0 }],
			callback: (feedback) => self.state.audioSource === feedback.options.source,
		},
		signal_present: {
			name: 'Input signal is detected',
			type: 'boolean',
			defaultStyle: { bgcolor: 0x00ff00, color: 0x000000 },
			options: [],
			callback: () => self.state.input.signal,
		},
		pgm_type_is: {
			name: 'PGM layout is active',
			type: 'boolean',
			defaultStyle: { bgcolor: 0xffff00, color: 0x000000 },
			options: [{ id: 'pgmType', type: 'dropdown', label: 'PGM layout', choices: pgmTypeChoices, default: 3 }],
			callback: (feedback) => self.state.pgm.type === feedback.options.pgmType,
		},
		multiview_type_is: {
			name: 'Monitor output is active',
			type: 'boolean',
			defaultStyle: { bgcolor: 0x0000ff, color: 0xffffff },
			options: [
				{ id: 'multiviewType', type: 'dropdown', label: 'Monitor output', choices: multiviewChoices, default: 0 },
			],
			callback: (feedback) => self.state.multiview.type === feedback.options.multiviewType,
		},
		video_preview: {
			name: 'Video preview (one RTSP frame)',
			type: 'advanced',
			options: [],
			affectedProperties: ['png64', 'imageBuffer', 'text', 'size', 'color', 'bgcolor', 'alignment'],
			callback: () => {
				const preview = self.state.preview
				if (preview.mode === 'imageBuffer' && preview.rawImage) {
					return {
						imageBuffer: preview.rawImage.base64,
						imageBufferEncoding: { pixelFormat: 'RGB' },
						imageBufferPosition: { x: 0, y: 0, width: preview.rawImage.width, height: preview.rawImage.height },
					}
				}
				if (preview.image) return { png64: preview.image }
				// No frame: show a readable message instead of a silent black square.
				return { text: preview.status, size: '14', color: 0xffffff, bgcolor: 0x333333, alignment: 'center:center' }
			},
		},
		video_preview_tile: {
			name: 'Video preview: one tile of the 3x3 grid',
			type: 'advanced',
			options: [
				{
					id: 'tile',
					type: 'dropdown',
					label: 'Tile (left to right, top to bottom)',
					choices: tileChoices,
					default: 1,
				},
			],
			affectedProperties: ['png64', 'imageBuffer', 'text', 'size', 'color', 'bgcolor', 'alignment'],
			callback: (feedback) => {
				const preview = self.state.preview
				const index = Number(feedback.options.tile) - 1
				if (preview.mode === 'imageBuffer' && preview.rawTiles[index]) {
					const tile = preview.rawTiles[index]
					return {
						imageBuffer: tile.base64,
						imageBufferEncoding: { pixelFormat: 'RGB' },
						imageBufferPosition: { x: 0, y: 0, width: tile.width, height: tile.height },
					}
				}
				const image = preview.tiles[index]
				if (image) return { png64: image }
				return { text: preview.status, size: '14', color: 0xffffff, bgcolor: 0x333333, alignment: 'center:center' }
			},
		},
		preview_active: {
			name: 'Video preview is switched on',
			type: 'boolean',
			defaultStyle: { bgcolor: 0x00aa00, color: 0xffffff },
			options: [],
			callback: () => self.state.preview.active,
		},
		preview_available: {
			name: 'Video preview has a frame',
			type: 'boolean',
			defaultStyle: { bgcolor: 0x00ff00, color: 0x000000 },
			options: [],
			callback: () => !!self.state.preview.image || !!self.state.preview.rawImage,
		},
		preview_unavailable: {
			name: 'Video preview is unavailable (no frame)',
			type: 'boolean',
			defaultStyle: { bgcolor: 0xff9900, color: 0x000000 },
			options: [],
			callback: () => !self.state.preview.image && !self.state.preview.rawImage,
		},
		hls_preview_active: {
			name: 'HLS preview is enabled',
			type: 'boolean',
			defaultStyle: { bgcolor: 0x00ff00, color: 0x000000 },
			options: [],
			callback: () => self.state.hlsPreview,
		},
	})
}
