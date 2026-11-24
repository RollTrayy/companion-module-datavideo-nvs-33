import type {
	CompanionMigrationAction,
	CompanionMigrationOptionValues,
	CompanionStaticUpgradeProps,
	CompanionStaticUpgradeResult,
	CompanionStaticUpgradeScript,
	CompanionUpgradeContext,
} from '@companion-module/base'
import type { ModuleConfig } from './config.js'

/** Segment durations of the old `fileLive` field (minutes) to the split-size codes of the firmware. */
const DURATION_TO_SPLIT_SIZE: Record<number, number> = {
	30: 5030,
	60: 5060,
	90: 5090,
	120: 5120,
}

/** Split size used when the old duration does not match a value the device offers. */
const DEFAULT_SPLIT_SIZE = 4096

type MigrationOptionValue = CompanionMigrationOptionValues[string]

/** Option values are stored as { value, isExpression } by Companion 2.x, or raw in older stores. */
function unwrapOption(value: MigrationOptionValue): unknown {
	if (value !== null && typeof value === 'object' && !Array.isArray(value) && 'isExpression' in value) {
		return (value as { value?: unknown }).value
	}
	return value
}

function wrapLike(original: MigrationOptionValue, value: number): MigrationOptionValue {
	const isWrapped =
		original !== null && typeof original === 'object' && !Array.isArray(original) && 'isExpression' in original
	return (isWrapped ? { value, isExpression: false } : value) as MigrationOptionValue
}

/*
 * The "Recording: Set file properties" action used to expose fileType and fileLive,
 * which this firmware ignores: it only accepts FileName, FileSize and LoopRecord.
 * The options are now the file name and the split size, so the old segment duration
 * is carried over (30/60/90/120 minutes) and anything else falls back to 4 GB.
 */
function upgradeFileProperties(
	_context: CompanionUpgradeContext<ModuleConfig>,
	props: CompanionStaticUpgradeProps<ModuleConfig, undefined>,
): CompanionStaticUpgradeResult<ModuleConfig, undefined> {
	const updatedActions: CompanionMigrationAction[] = []

	for (const action of props.actions) {
		if (action.actionId !== 'record_set_property') continue
		if (action.options.fileSize !== undefined) continue
		if (action.options.fileLive === undefined && action.options.fileType === undefined) continue

		const minutes = Number(unwrapOption(action.options.fileLive))
		const splitSize = DURATION_TO_SPLIT_SIZE[minutes] ?? DEFAULT_SPLIT_SIZE

		const options = { ...action.options }
		delete options.fileType
		delete options.fileLive
		options.fileSize = wrapLike(action.options.fileLive, splitSize)

		updatedActions.push({ ...action, options })
	}

	return {
		updatedConfig: null,
		updatedActions,
		updatedFeedbacks: [],
	}
}

export const UpgradeScripts: CompanionStaticUpgradeScript<ModuleConfig>[] = [upgradeFileProperties]
