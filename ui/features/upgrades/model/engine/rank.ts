import { type GemContext, gemContext } from './candidate-gems';
import { capProfileFor } from './cap-profile';
import { compose } from './compose';
import { CUTOFF } from './cutoff';
import { buildStandingAssumptions, notesFromMetaRepair } from './disclosure';
import { applyRepairedGems } from './gear-swap';
import { gemsForPhase } from './gems';
import { type BaselineHitBudget, makeRequestsPerLayout, readBaselineHitBudget } from './hit-budget';
import { equipmentFromLoggedGear } from './logged-gear';
import type { GemRecolor } from './meta-repair';
import { type CandidateResults, runCandidates } from './rank-candidates';
import { applyReplicatedDeltas, type ReplicatedRow, replicateTopItems, type SimCounts } from './rank-replication';
import {
	type EligibleCandidates,
	eligibleCandidates,
	presetIdFor,
	raceFromSkeleton,
	rankingContentHash,
	repairWornMeta,
	resolveFight,
	resolveSeeds,
	type RunContext,
} from './rank-setup';
import {
	byBisTagCountThenItemId,
	type Deps,
	type PartialRanking,
	type Progress,
	type RankedItem,
	RankError,
	type Ranking,
	type RankInput,
	type ResolvedFight,
} from './rank-types';
import { candidateSkipNote, metaPreferenceNotes, offHandBlockedNotes, oneHandBlockedNotes, uniqueNotes } from './run-notes';
import type { SimObservation } from './seams/sim-runner';
import { emptySetPhase, runSetPhase, type SetPhaseOutcome } from './set-phase';
import { asInternal, rankingCacheKey, simOrFailure, stopGuardedDeps, StopRefusedSim } from './sim-calls';
import type { SimItemSpec } from './slots';
export {
	type RankInput,
	type Deps,
	type Progress,
	type RankErrorKind,
	RankError,
	type RankedItem,
	type SetContext,
	type AddedPiecesContext,
	type BrokenSetValue,
	type WornSetCountEntry,
	type CrossingCheck,
	type BonusGearSims,
	type SetBonusOffSims,
	type SetBonusValue,
	type ResolvedFight,
	type Ranking,
	type PartialRanking,
} from './rank-types';

type RunSetup = {
	resolved: ResolvedFight;
	contentHash: string;
	gems: GemContext;
	metaAdjusted: boolean;
	metaRecolors: GemRecolor[];
	pool: EligibleCandidates;
};

export async function rankUpgrades(input: RankInput, deps: Deps, onProgress?: (p: Progress) => void): Promise<Ranking | PartialRanking> {
	onProgress?.({ stage: 'resolving' });
	const cutoff = CUTOFF;
	const fights = await deps.gear.findFights(input.character, input.spec);
	const maybeResolved = resolveFight(fights, input.fight);
	if (!maybeResolved) {
		throw new RankError('no-qualifying-fight', `no qualifying fights for ${input.character.name}`);
	}
	const resolved: ResolvedFight = maybeResolved;
	const fight = { reportCode: resolved.reportCode, fightId: resolved.fightId };

	onProgress?.({ stage: 'reading-gear' });
	const logged = await deps.gear.readGear(fight);

	onProgress?.({ stage: 'composing' });
	const race = input.race ?? raceFromSkeleton(deps.raidSimSkeleton);
	const composeFor = (forEquipment: readonly SimItemSpec[]) => {
		const database = deps.simDatabaseFor?.(forEquipment);
		return compose(deps.raidSimSkeleton, {
			name: input.character.name.toLowerCase(),
			race,
			equipment: forEquipment,
			...(database !== undefined ? { database } : {}),
		});
	};
	const capProfile = capProfileFor(input.spec);
	const hitPercentStat = capProfile.repair.kind === 'budget' ? capProfile.repair.hitPercentPseudoStat : undefined;

	const { iterations, seeds, runOpts } = resolveSeeds(input);

	const gems = gemContext(deps.phaseGems ?? gemsForPhase(input.maxPhase), deps.epWeights, input.spec);
	const { socketed, metaAdjusted, metaRecolors } = await repairWornMeta({ deps, logged, capProfile, hitPercentStat, composeFor, runOpts, gems });

	const equipment = applyRepairedGems(equipmentFromLoggedGear(logged), socketed);

	const request = composeFor(equipment);

	const guardedDeps = stopGuardedDeps(deps);

	onProgress?.({ stage: 'building-pool' });
	const pool = eligibleCandidates(input, deps, equipment);

	const simVersion = await deps.sim.version();

	const contentHash = rankingContentHash({ input, race, fight, logged, ordered: pool.ordered, gems, deps, iterations, seeds, simVersion, hitPercentStat });

	const cached = await asInternal(() => deps.store.get<Ranking>(rankingCacheKey(contentHash)));
	if (cached) {
		onProgress?.({ stage: 'ranking' });
		return cached;
	}

	const ctx: RunContext = {
		input,
		deps,
		guardedDeps,
		onProgress,
		cutoff,
		race,
		composeFor,
		capProfile,
		hitPercentStat,
		iterations,
		seeds,
		runOpts,
		simVersion,
		equipment,
		request,
	};

	return runRanking(ctx, { resolved, contentHash, gems, metaAdjusted, metaRecolors, pool });
}

async function runRanking(ctx: RunContext, setup: RunSetup): Promise<Ranking | PartialRanking> {
	const { deps, onProgress, simVersion, runOpts, request } = ctx;
	const simCounts: SimCounts = { done: 0, total: 0 };

	const baselineOutcome = await simOrFailure(deps, request, simVersion, runOpts);
	if ('simError' in baselineOutcome) {
		const err = baselineOutcome.simError;
		throw new RankError('sim-failed', err instanceof Error ? err.message : String(err));
	}
	const { observation } = baselineOutcome;
	simCounts.done = 1;

	const baselineHitBudget = await readBaselineHitBudget(ctx, setup.gems, observation);
	const requestsPerLayout = makeRequestsPerLayout(ctx, baselineHitBudget);

	const candidates = await runCandidates(ctx, setup.pool, baselineHitBudget, observation.dps, simCounts);
	const { ranked, winningRequests } = candidates;
	let { aborted } = candidates;
	const signal = deps.signal;

	const setPhase = await runSetPhase(ctx, candidates, baselineHitBudget, observation, requestsPerLayout, aborted);
	if (signal?.aborted) aborted = true;
	onProgress?.({ stage: 'ranking' });
	ranked.sort(bySimmedThenDelta);
	let replicated: ReplicatedRow[] = [];
	if (!aborted) {
		try {
			replicated = await replicateTopItems(ctx, simCounts, ranked, winningRequests);
		} catch (err) {
			if (!(err instanceof StopRefusedSim)) throw err;
		}
	}
	if (signal?.aborted) aborted = true;
	if (aborted) {
		dropSetFigures(ranked, setPhase);
	} else {
		applyReplicatedDeltas(replicated, observation.dps, ctx.cutoff);
	}
	ranked.sort(bySimmedThenDelta);
	stampRanks(ranked);

	const rankingBase = assembleRanking(ctx, setup, observation, baselineHitBudget, candidates, setPhase);
	return saveRanking(deps, setup, rankingBase, aborted);
}

function bySimmedThenDelta(a: RankedItem, b: RankedItem): number {
	if (a.simmed === false && b.simmed !== false) return 1;
	if (b.simmed === false && a.simmed !== false) return -1;
	if (a.deltaDps !== b.deltaDps) return b.deltaDps - a.deltaDps;
	return byBisTagCountThenItemId(a, b);
}

function dropSetFigures(ranked: RankedItem[], setPhase: SetPhaseOutcome): void {
	setPhase.setBonusResult = emptySetPhase();
	setPhase.bonusGearResult = undefined;
	setPhase.setBonusNotes.length = 0;
	setPhase.setCheckNotes.length = 0;
	for (const item of ranked) delete item.setContext;
}

function stampRanks(ranked: readonly RankedItem[]): void {
	let rank = 1;
	for (const item of ranked) {
		if (item.simmed === false) {
			item.rank = null;
			continue;
		}
		if (item.belowCutoff) {
			item.rank = null;
		} else {
			item.rank = rank;
			rank += 1;
		}
	}
}

function assembleRanking(
	ctx: RunContext,
	setup: RunSetup,
	observation: SimObservation,
	baselineHitBudget: BaselineHitBudget,
	candidates: CandidateResults,
	setPhase: SetPhaseOutcome,
): Omit<Ranking, 'complete'> {
	const { input, cutoff, race, iterations, seeds } = ctx;
	const { resolved, contentHash, metaAdjusted, metaRecolors } = setup;
	const { blockedOffHand, blockedOneHand } = setup.pool;
	const { gems, hitCapNotes } = baselineHitBudget;
	const { ranked, candidateSkips } = candidates;
	const { setBonusResult, bonusGearResult, setBonusNotes, setCheckNotes } = setPhase;
	const setBonuses = setBonusResult.bonuses;

	return {
		contentHash,
		cutoff,
		fight: resolved,
		baseline: {
			dps: observation.dps,
			stdev: observation.stdev,
			metaAdjusted,
		},
		assumptions: {
			maxPhase: input.maxPhase,
			seeds,
			iterations,
			race,
			presetId: presetIdFor(input.spec),
			standing: buildStandingAssumptions(race),
		},
		substitutions: [
			...notesFromMetaRepair(metaRecolors),
			...hitCapNotes,
			...metaPreferenceNotes(gems.spec),
			...offHandBlockedNotes(blockedOffHand.length),
			...oneHandBlockedNotes(blockedOneHand.length),
			...candidateSkips.map(candidateSkipNote),
			...uniqueNotes([...setCheckNotes, ...setBonusNotes]),
		],
		items: ranked,
		...(setBonuses.length > 0 ? { setBonuses } : {}),
		...(setBonusResult.brokenSetValues.length > 0 ? { brokenSetValues: setBonusResult.brokenSetValues } : {}),
		...(setBonusResult.wornSetLadder.length > 0 ? { wornSetLadder: setBonusResult.wornSetLadder } : {}),
		...(setBonusResult.crossingChecks.length > 0 ? { crossingChecks: setBonusResult.crossingChecks } : {}),
		...(bonusGearResult ? { bonusGearSims: bonusGearResult.bonusGearSims } : {}),
		...(bonusGearResult ? { setBonusOffSims: bonusGearResult.bonusOffSims } : {}),
		...(setBonusResult.setScreen ? { setScreen: setBonusResult.setScreen } : {}),
	};
}

async function saveRanking(deps: Deps, setup: RunSetup, rankingBase: Omit<Ranking, 'complete'>, aborted: boolean): Promise<Ranking | PartialRanking> {
	if (aborted) {
		const partial: PartialRanking = { ...rankingBase, complete: false };
		return partial;
	}

	const ranking: Ranking = { ...rankingBase, complete: true };
	await asInternal(() => deps.store.put(rankingCacheKey(setup.contentHash), ranking));
	return ranking;
}
