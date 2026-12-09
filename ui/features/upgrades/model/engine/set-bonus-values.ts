import type { GemContext } from './candidate-gems';
import { type ChainBuild, chainSwapsWithRepairs } from './gear-swap';
import { type CopyLayout, isRepairFailure, type LayoutRequest, repairErrorOr, requestOf } from './hit-budget';
import { type GemRecolor, MetaRepairError } from './meta-repair';
import { promisePool } from './promise-pool';
import type { SetBonusValue } from './rank-types';
import { SET_BONUS_SKIP_REASONS, setBonusSkipNote, type SkipReason } from './run-notes';
import { type BuildFailure, clearsSameGearNoise, errorText, isBuildFailure, isSimFailure, measureSameGearBonus } from './set-less-copies';
import type { SampleRunnerFor, SetPhaseContext } from './set-phase';
import type { SetReach } from './set-reach';
import {
	type BonusDpsResult,
	brokenSetBonuses,
	combineSe,
	computeBonusDps,
	type CountsAsBreak,
	type DpsSample,
	isBonusImplemented,
	type PlacedItem,
	sampleOf,
	type SelfSetConfound,
	SET_THRESHOLDS,
	setPieceSlots,
	type SetThreshold,
} from './set-value';
import { simOrFailure } from './sim-calls';
import type { SimItemSpec } from './slots';

export type BonusTools = {
	readonly countsAsBreak: CountsAsBreak;
	readonly cachedSampleRun: SampleRunnerFor;
};

type BonusAt = {
	readonly setId: number;
	readonly label: string;
	readonly threshold: SetThreshold;
	readonly piecesWorn: number;
};

type TwoPieceOutcome = {
	twoPcBonusDps: number | undefined;
	twoPieceUnmeasurableAtThisWornCount: boolean;
	twoPieceFailed: boolean;
};

type SameGearFields = Pick<SetBonusValue, 'sameGearDps' | 'sameGearSe'>;

export async function measureSetBonusValues(
	ctx: SetPhaseContext,
	reach: SetReach,
	tools: BonusTools,
	nameOfSet: (setId: number) => string,
	screenedOut: ReadonlySet<number>,
): Promise<{ results: SetBonusValue[]; setIdsNotValued: number[] }> {
	const { measureSetBonuses } = ctx;
	const { setIdsWithCandidates, wornCounts, reachableCounts } = reach;
	const setIdsNotValued: number[] = [];
	const measured: Array<{ setId: number; label: string; piecesWorn: number; thresholds: number[] }> = [];
	for (const setId of setIdsWithCandidates) {
		const piecesWorn = wornCounts.get(setId) ?? 0;
		const thresholds = measureSetBonuses ? reachableCounts(setId, piecesWorn) : SET_THRESHOLDS.filter(t => t > piecesWorn);
		if ((measureSetBonuses && thresholds.length === 0) || screenedOut.has(setId)) {
			setIdsNotValued.push(setId);
			continue;
		}
		measured.push({ setId, label: nameOfSet(setId), piecesWorn, thresholds });
	}

	const perSet = await promisePool(
		measured.map(({ setId, label, piecesWorn, thresholds }) => async () => {
			const setCtx: SetPhaseContext = { ...ctx, setBonusNotes: [], setCheckNotes: [] };
			const twoPiece: TwoPieceOutcome = { twoPcBonusDps: undefined, twoPieceUnmeasurableAtThisWornCount: false, twoPieceFailed: false };
			const values: SetBonusValue[] = [];
			for (const threshold of thresholds) {
				values.push(await measureBonusAtCount(setCtx, reach, tools, { setId, label, threshold, piecesWorn }, twoPiece));
			}
			return { values, setCtx };
		}),
		ctx.deps.concurrency ?? 1,
	);
	const results: SetBonusValue[] = [];
	for (const { values, setCtx } of perSet) {
		results.push(...values);
		ctx.setBonusNotes.push(...setCtx.setBonusNotes);
		ctx.setCheckNotes.push(...setCtx.setCheckNotes);
	}
	return { results, setIdsNotValued };
}

async function measureBonusAtCount(ctx: SetPhaseContext, reach: SetReach, tools: BonusTools, at: BonusAt, twoPiece: TwoPieceOutcome): Promise<SetBonusValue> {
	const { equipment, ownDeltasByItemId, baseline, measureSetBonuses } = ctx;
	const { setId, label, threshold, piecesWorn } = at;
	const selected = addedPiecesOrNoSimValue(ctx, reach, at, twoPiece);
	if ('value' in selected) return selected.value;
	const { addedPieces } = selected;
	const fail = countFailures(ctx, at, addedPieces, twoPiece);
	const gear = buildAddedGear(ctx, addedPieces);
	if (gear instanceof MetaRepairError) return fail.repairFailed(gear);

	let sameGear: DpsSample | undefined;
	if (measureSetBonuses) {
		const checked = await checkSameGear(ctx, tools, at, addedPieces, gear, fail);
		if ('value' in checked) return checked.value;
		sameGear = checked.sameGear;
	}
	const sameGearFields = sameGear ? { sameGearDps: sameGear.dps, sameGearSe: sameGear.se } : {};
	const simmed = await simAddedPieces(ctx, at, addedPieces, gear, sameGearFields, fail);
	if ('value' in simmed) return simmed.value;
	const { addedPiecesSample, gearRepairRecolors } = simmed;

	const addedPieceSamples = addedPieces.map(p => {
		const ownDelta = ownDeltasByItemId.get(p.itemId);
		return {
			deltaDps: ownDelta?.deltaDps ?? 0,
			se: ownDelta?.se ?? 0,
		};
	});
	const bonusValue = computeBonusDps({
		baseline,
		addedPiecesSample,
		addedPieceSamples,
		...(threshold === 4 && twoPiece.twoPcBonusDps !== undefined ? { twoPcBonusDps: twoPiece.twoPcBonusDps } : {}),
	});
	if (threshold === 2) twoPiece.twoPcBonusDps = bonusValue.bonusDps;

	const breaks = brokenSetBonuses(equipment, addedPieces, setId, tools.countsAsBreak);
	const selfConfound = await correctWornOnePair(ctx, tools, at, addedPieces, bonusValue, twoPiece);
	const missingTwoPiece = measureSetBonuses && threshold === 4 && twoPiece.twoPieceFailed;
	return {
		setId,
		setName: label,
		threshold,
		piecesWorn,
		packageItemIds: addedPieces.map(p => p.itemId),
		packageDeltaDps: bonusValue.packageDeltaDps,
		...(missingTwoPiece ? {} : { bonusDps: bonusValue.bonusDps, se: bonusValue.se }),
		...sameGearFields,
		...(breaks.length > 0 ? { breaks } : {}),
		...(selfConfound ? { selfConfound } : {}),
		...(gearRepairRecolors.length > 0
			? {
					gemSubstitutions: gearRepairRecolors.map(s => ({
						itemId: s.itemId,
						itemIndex: s.itemIndex,
						socketIndex: s.socketIndex,
						from: s.from,
						to: s.to,
					})),
				}
			: {}),
	};
}

function addedPiecesOrNoSimValue(
	ctx: SetPhaseContext,
	reach: SetReach,
	at: BonusAt,
	twoPiece: TwoPieceOutcome,
): { value: SetBonusValue } | { addedPieces: PlacedItem[] } {
	const { setId, threshold } = at;
	if (!ctx.measureSetBonuses && !isBonusImplemented(setId, threshold)) {
		return { value: notValued(at, [], { unmeasured: 'not-implemented-in-sim' }) };
	}

	const selection = reach.selectFor(setId, threshold);
	if (!selection.ok) {
		return { value: notValued(at, [], { unmeasured: 'insufficient-pieces' }) };
	}

	const addedPieces = selection.addedPieces;
	if (addedPieces.length === 1) {
		if (threshold === 2) twoPiece.twoPieceUnmeasurableAtThisWornCount = true;
		return {
			value: notValued(
				at,
				addedPieces.map(p => p.itemId),
				{ unmeasured: 'unmeasurable-at-this-worn-count' },
			),
		};
	}
	return { addedPieces };
}

type CountFailures = {
	repairFailed: (err: MetaRepairError) => SetBonusValue;
	notMeasured: (reason: SkipReason, sameGearFields: SameGearFields) => SetBonusValue;
};

function countFailures(ctx: SetPhaseContext, at: BonusAt, addedPieces: readonly PlacedItem[], twoPiece: TwoPieceOutcome): CountFailures {
	const { label, threshold } = at;
	return {
		repairFailed: err => {
			console.warn(`[upgrades] ${label} ${threshold}pc bonus's added pieces not measured: gem repair failed`, err);
			bonusNotMeasured(ctx, label, threshold, SET_BONUS_SKIP_REASONS.metaOff(err.message));
			const value = notValued(
				at,
				addedPieces.map(p => p.itemId),
				{ unmeasured: 'repair-failed' },
			);
			if (threshold === 2) twoPiece.twoPieceFailed = true;
			return value;
		},
		notMeasured: (reason, sameGearFields) => {
			bonusNotMeasured(ctx, label, threshold, reason);
			const value = notValued(
				at,
				addedPieces.map(p => p.itemId),
				{ ...sameGearFields, unmeasured: 'sim-failed' },
			);
			if (threshold === 2) twoPiece.twoPieceFailed = true;
			return value;
		},
	};
}

type AddedGear = {
	readonly builtGear: ChainBuild;
	readonly rebuildGear: (g: GemContext) => ChainBuild;
	layoutWithoutCopies?: LayoutRequest | BuildFailure;
	layoutRepairError?: MetaRepairError;
};

export function chainOrRepairError(equipment: readonly SimItemSpec[], pieces: readonly PlacedItem[], gems: GemContext): ChainBuild | MetaRepairError {
	try {
		return chainSwapsWithRepairs(equipment, pieces, gems);
	} catch (err) {
		if (!(err instanceof MetaRepairError)) throw err;
		return err;
	}
}

export function buildAddedGear(ctx: SetPhaseContext, addedPieces: readonly PlacedItem[]): AddedGear | MetaRepairError {
	const { equipment, gems } = ctx;
	const gearBuild = chainOrRepairError(equipment, addedPieces, gems);
	if (gearBuild instanceof MetaRepairError) return gearBuild;
	return { builtGear: gearBuild, rebuildGear: g => chainSwapsWithRepairs(equipment, addedPieces, g) };
}

async function checkSameGear(
	ctx: SetPhaseContext,
	tools: BonusTools,
	at: BonusAt,
	addedPieces: readonly PlacedItem[],
	gear: AddedGear,
	fail: CountFailures,
): Promise<{ sameGear: DpsSample } | { value: SetBonusValue }> {
	const { setId, label, threshold } = at;
	const addedRequestsFor = async (copiesList: readonly CopyLayout[]) => {
		const entries = repairErrorOr(await ctx.requestsPerLayout(gear.rebuildGear, gear.builtGear, [{}, ...copiesList]));
		if (entries instanceof MetaRepairError) {
			gear.layoutRepairError ??= entries;
			const failed = { buildError: errorText(entries) };
			return copiesList.map(() => failed);
		}
		gear.layoutWithoutCopies = entries[0];
		return entries.slice(1).map(requestOf);
	};

	const measured = await measureSameGearBonus(
		tools.cachedSampleRun(`${label} ${threshold}pc same-gear bonus`),
		setPieceSlots(gear.builtGear.equipment, setId),
		threshold - 1,
		addedRequestsFor,
	);
	if (gear.layoutRepairError) return { value: fail.repairFailed(gear.layoutRepairError) };
	if (!measured || isSimFailure(measured) || isBuildFailure(measured)) {
		return {
			value: fail.notMeasured(
				!measured
					? SET_BONUS_SKIP_REASONS.measuringSimsNotBuilt
					: isSimFailure(measured)
						? SET_BONUS_SKIP_REASONS.simFailed(measured.simError)
						: SET_BONUS_SKIP_REASONS.notBuilt(measured.buildError),
				{},
			),
		};
	}
	if (!clearsSameGearNoise(measured.dps, measured.se, ctx.cutoff)) {
		return {
			value: notValued(
				at,
				addedPieces.map(p => p.itemId),
				{ sameGearDps: measured.dps, sameGearSe: measured.se, belowNoise: true },
			),
		};
	}
	return { sameGear: measured };
}

async function simAddedPieces(
	ctx: SetPhaseContext,
	at: BonusAt,
	addedPieces: readonly PlacedItem[],
	gear: AddedGear,
	sameGearFields: SameGearFields,
	fail: CountFailures,
): Promise<{ value: SetBonusValue } | { addedPiecesSample: DpsSample; gearRepairRecolors: GemRecolor[] }> {
	const { deps, simVersion, runOpts, requestsPerLayout } = ctx;
	const { label, threshold } = at;
	if (!gear.layoutWithoutCopies) {
		const entries = repairErrorOr(await requestsPerLayout(gear.rebuildGear, gear.builtGear, [{}]));
		if (entries instanceof MetaRepairError) {
			return { value: fail.repairFailed(entries) };
		}
		[gear.layoutWithoutCopies] = entries;
	}
	const gearEntry = gear.layoutWithoutCopies!;
	if (isBuildFailure(gearEntry)) {
		return { value: fail.notMeasured(SET_BONUS_SKIP_REASONS.notBuilt(gearEntry.buildError), sameGearFields) };
	}
	const gearRequest = gearEntry.request;
	const addedSlots = new Set(addedPieces.map(p => p.slotIndex));
	const gearRepairRecolors = gearEntry.recolors.filter(s => !addedSlots.has(s.itemIndex));
	const gearOutcome = await simOrFailure(deps, gearRequest, simVersion, runOpts);
	if ('simError' in gearOutcome) {
		if (!deps.signal?.aborted) {
			console.warn(`[upgrades] ${label} ${threshold}pc bonus's added pieces not measured: the sim failed`, gearOutcome.simError);
		}
		return { value: fail.notMeasured(SET_BONUS_SKIP_REASONS.simFailed(errorText(gearOutcome.simError)), sameGearFields) };
	}
	const addedPiecesSample: DpsSample = sampleOf(gearOutcome.observation, runOpts.iterations);
	return { addedPiecesSample, gearRepairRecolors };
}

async function correctWornOnePair(
	ctx: SetPhaseContext,
	tools: BonusTools,
	at: BonusAt,
	addedPieces: readonly PlacedItem[],
	bonusValue: BonusDpsResult,
	twoPiece: TwoPieceOutcome,
): Promise<SelfSetConfound | undefined> {
	const { equipment, ownDeltasByItemId } = ctx;
	const { setId, label, threshold } = at;
	let selfConfound: SelfSetConfound | undefined = threshold === 4 && twoPiece.twoPieceUnmeasurableAtThisWornCount ? { threshold: 2 } : undefined;
	if (selfConfound) {
		const piecesLosingNoBonus = addedPieces.filter(
			p => brokenSetBonuses(equipment, [p], setId, tools.countsAsBreak).length === 0 && ownDeltasByItemId.has(p.itemId),
		);
		const pairLosingNoBonus = piecesLosingNoBonus
			.flatMap((a, i) => piecesLosingNoBonus.slice(i + 1).map(b => [a, b]))
			.find(p => brokenSetBonuses(equipment, p, setId, tools.countsAsBreak).length === 0);
		const pairTwoPiece =
			pairLosingNoBonus !== undefined
				? await measurePairTwoPiece(ctx, `${label} ${threshold}pc`, pairLosingNoBonus, reason => bonusNotMeasured(ctx, label, 2, reason))
				: undefined;
		if (pairTwoPiece) {
			const piecesAfterFirst = addedPieces.length - 1;
			bonusValue.bonusDps += piecesAfterFirst * pairTwoPiece.dps;
			bonusValue.se = Math.sqrt(bonusValue.se ** 2 + (piecesAfterFirst * pairTwoPiece.se) ** 2);
			selfConfound = { threshold: 2, dps: pairTwoPiece.dps };
		}
	}
	return selfConfound;
}

function notValued(at: BonusAt, packageItemIds: number[], tail: SameGearFields & Pick<SetBonusValue, 'belowNoise' | 'unmeasured'>): SetBonusValue {
	return {
		setId: at.setId,
		setName: at.label,
		threshold: at.threshold,
		piecesWorn: at.piecesWorn,
		packageItemIds,
		packageDeltaDps: 0,
		...tail,
	};
}

export function bonusNotMeasured(ctx: SetPhaseContext, setName: string, threshold: SetThreshold, reason: SkipReason): void {
	ctx.setBonusNotes.push(setBonusSkipNote({ setName, threshold, reason }));
}

export async function measurePairTwoPiece(
	ctx: SetPhaseContext,
	bonusLabel: string,
	pair: readonly PlacedItem[],
	onNotMeasured: (reason: SkipReason) => void,
): Promise<{ dps: number; se: number } | undefined> {
	const { deps, equipment, gems, ownDeltasByItemId, baseline, simVersion, runOpts, requestsPerLayout } = ctx;
	let pairBuild: ChainBuild;
	try {
		pairBuild = chainSwapsWithRepairs(equipment, pair, gems);
	} catch (err) {
		if (!(err instanceof MetaRepairError)) throw err;
		console.warn(`[upgrades] ${bonusLabel} net value not measured: gem repair failed for the worn-1 pair that measures the 2pc`, err);
		onNotMeasured(SET_BONUS_SKIP_REASONS.metaOff(err.message));
		return undefined;
	}
	const [entry] = await requestsPerLayout(g => chainSwapsWithRepairs(equipment, pair, g), pairBuild, [{}]);
	if (isRepairFailure(entry)) {
		console.warn(`[upgrades] ${bonusLabel} net value not measured: gem repair failed for the worn-1 pair that measures the 2pc`, entry.repairError);
		onNotMeasured(SET_BONUS_SKIP_REASONS.metaOff(entry.repairError.message));
		return undefined;
	}
	if (!entry || isBuildFailure(entry)) {
		console.warn(
			`[upgrades] ${bonusLabel} net value not measured: the request for the worn-1 pair that measures the 2pc could not be built`,
			entry?.buildError,
		);
		if (entry) onNotMeasured(SET_BONUS_SKIP_REASONS.notBuilt(entry.buildError));
		return undefined;
	}
	const request = entry.request;
	const outcome = await simOrFailure(deps, request, simVersion, runOpts);
	if ('simError' in outcome) {
		if (!deps.signal?.aborted) {
			console.warn(`[upgrades] ${bonusLabel} net value not measured: the sim failed for the worn-1 pair that measures the 2pc`, outcome.simError);
			onNotMeasured(SET_BONUS_SKIP_REASONS.simFailed(errorText(outcome.simError)));
		}
		return undefined;
	}
	const ownDeltas = pair.map(p => ownDeltasByItemId.get(p.itemId)!);
	const pairSample: DpsSample = sampleOf(outcome.observation, runOpts.iterations);
	return {
		dps: ownDeltas.reduce((sum, s) => sum + s.deltaDps, 0) - (pairSample.dps - baseline.dps),
		se: combineSe([baseline, pairSample, ...ownDeltas.map(s => ({ dps: 0, se: s.se }))]),
	};
}
