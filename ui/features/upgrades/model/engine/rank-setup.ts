import type { GemContext } from './candidate-gems';
import { orderCandidatesByEp } from './candidate-order';
import { type CapProfile, type HitCapBudget, targetsAtCapLevel, usesSpellHitBudget } from './cap-profile';
import type { HashedGearItem } from './content-hash';
import type { Cutoff } from './cutoff';
import { readHitCap } from './hit-budget';
import { isKaelTempLegendary } from './kael-temp';
import { equipmentFromLoggedGear, socketedItemsFromLoggedGear } from './logged-gear';
import { type GemRecolor, inactiveMeta, MetaRepairError, repairMetaGems, type SocketedItem } from './meta-repair';
import { filterPoolByPhase, mainHandLeavesOffHandFree, offHandBlockedEntries, oneHandBlockedEntries, type PoolEntry } from './pool';
import { withCandidateSuffixes } from './random-suffix';
import { type Deps, type Progress, RankError, type RankInput } from './rank-types';
import { assertUsableSeeds, DEFAULT_SEED_COUNT, DegenerateSeedsError, replicateSeeds } from './se';
import type { LoggedGear } from './seams/gear-source';
import { type RaidSimRequest, type SimRunOpts, type SpellDamageBySchool, stableStringify } from './seams/sim-runner';
import { errorText } from './set-less-copies';
import { StopRefusedSim } from './sim-calls';
import { SIM_ORDER, type SimItemSpec } from './slots';
import type { Race } from './types';

export const DEFAULT_ITERATIONS = 5000;

export const DEFAULT_SEED_BASE = 11;

export function defaultSeedsFor(iterations: number): number[] {
	return replicateSeeds(DEFAULT_SEED_BASE, DEFAULT_SEED_COUNT, iterations);
}

export function raceFromSkeleton(skeleton: RaidSimRequest): Race {
	const raw = (
		skeleton as {
			raid?: { parties?: Array<{ players?: Array<{ race?: string }> }> };
		}
	).raid?.parties?.[0]?.players?.[0]?.race;
	if (raw && isRace(raw)) return raw;
	return 'RaceHuman';
}

function isRace(value: string): value is Race {
	return (
		value === 'RaceHuman' ||
		value === 'RaceDwarf' ||
		value === 'RaceNightElf' ||
		value === 'RaceGnome' ||
		value === 'RaceDraenei' ||
		value === 'RaceOrc' ||
		value === 'RaceUndead' ||
		value === 'RaceTauren' ||
		value === 'RaceTroll' ||
		value === 'RaceBloodElf'
	);
}

export type RunContext = {
	readonly input: RankInput;
	readonly deps: Deps;
	readonly guardedDeps: Deps;
	readonly onProgress: ((p: Progress) => void) | undefined;
	readonly cutoff: Cutoff;
	readonly race: Race;
	readonly composeFor: (equipment: readonly SimItemSpec[]) => RaidSimRequest;
	readonly capProfile: CapProfile;
	readonly hitPercentStat: number | undefined;
	readonly iterations: number;
	readonly seeds: number[];
	readonly runOpts: SimRunOpts;
	readonly simVersion: string;
	readonly equipment: SimItemSpec[];
	readonly request: RaidSimRequest;
};

export function resolveSeeds(input: RankInput): { iterations: number; seeds: number[]; runOpts: SimRunOpts } {
	const iterations = input.iterations ?? DEFAULT_ITERATIONS;
	const seeds = input.seeds ?? defaultSeedsFor(iterations);
	try {
		assertUsableSeeds(seeds, iterations);
	} catch (err) {
		if (err instanceof DegenerateSeedsError) {
			throw new RankError('internal', err.message);
		}
		throw err;
	}
	const seed = seeds[0] ?? DEFAULT_SEED_BASE;
	const runOpts = { seed, iterations };
	return { iterations, seeds, runOpts };
}

export async function repairWornMeta({
	deps,
	logged,
	capProfile,
	hitPercentStat,
	composeFor,
	runOpts,
	gems,
}: {
	deps: Deps;
	logged: LoggedGear;
	capProfile: CapProfile;
	hitPercentStat: number | undefined;
	composeFor: (equipment: readonly SimItemSpec[]) => RaidSimRequest;
	runOpts: SimRunOpts;
	gems: GemContext;
}): Promise<{ socketed: SocketedItem[]; metaAdjusted: boolean; metaRecolors: GemRecolor[] }> {
	const preRepairSocketed = socketedItemsFromLoggedGear(logged);
	let socketed: SocketedItem[] = preRepairSocketed;
	let metaAdjusted = false;
	let metaRecolors: GemRecolor[] = [];
	let wornHitBudget: HitCapBudget | undefined;
	if (hitPercentStat !== undefined && inactiveMeta(preRepairSocketed)) {
		const preRequest = composeFor(equipmentFromLoggedGear(logged));
		let spellDamage: SpellDamageBySchool | undefined;
		if (usesSpellHitBudget(capProfile) && targetsAtCapLevel(preRequest)) {
			try {
				spellDamage = (await deps.sim.run(preRequest, runOpts)).spellDamageBySchool;
			} catch (err) {
				throw new RankError('sim-failed', errorText(err));
			}
		}
		try {
			wornHitBudget = (await readHitCap(deps, capProfile, preRequest, hitPercentStat, spellDamage)).budget;
		} catch (err) {
			if (!(err instanceof StopRefusedSim)) throw err;
		}
	}
	try {
		const minimized = repairMetaGems({
			items: preRepairSocketed,
			epWeights: deps.epWeights,
			allowedGems: gems.fillGems,
			...(wornHitBudget ? { hitBudget: wornHitBudget } : {}),
		});
		socketed = minimized.items;
		metaAdjusted = minimized.metaAdjusted;
		metaRecolors = minimized.recolors;
	} catch (err) {
		if (err instanceof MetaRepairError) {
			throw new RankError('meta-unsolvable', err.message);
		}
		throw err;
	}
	return { socketed, metaAdjusted, metaRecolors };
}

export type EligibleCandidates = {
	equippedIds: Set<number>;
	mainHandIsOneHanded: boolean;
	blockedOffHand: PoolEntry[];
	blockedOneHand: PoolEntry[];
	ordered: PoolEntry[];
};

export function eligibleCandidates(input: RankInput, deps: Deps, equipment: readonly SimItemSpec[]): EligibleCandidates {
	const equippedIds = new Set(equipment.map(s => s.id).filter((id): id is number => !!id));
	const wornMainHandId = equipment[SIM_ORDER.indexOf('mainhand')]?.id;
	const mainHandIsOneHanded = mainHandLeavesOffHandFree(wornMainHandId);
	const phaseEligible = withCandidateSuffixes(
		filterPoolByPhase(deps.pool ?? [], input.maxPhase).filter(e => !isKaelTempLegendary(e.itemId)),
		equipment,
		deps.epWeights,
	);
	const blockedOffHand = offHandBlockedEntries(phaseEligible, input.spec, wornMainHandId);
	const blockedOneHand = oneHandBlockedEntries(phaseEligible, input.spec, wornMainHandId);
	const eligible =
		blockedOffHand.length + blockedOneHand.length === 0
			? phaseEligible
			: phaseEligible.filter(e => !blockedOffHand.includes(e) && !blockedOneHand.includes(e));
	const ordered = orderCandidatesByEp(eligible, equipment, deps.itemEp, input.spec);
	return { equippedIds, mainHandIsOneHanded, blockedOffHand, blockedOneHand, ordered };
}

export function rankingContentHash({
	input,
	race,
	logged,
	ordered,
	gems,
	deps,
	iterations,
	seeds,
	simVersion,
	hitPercentStat,
}: {
	input: RankInput;
	race: Race;
	logged: LoggedGear;
	ordered: readonly PoolEntry[];
	gems: GemContext;
	deps: Deps;
	iterations: number;
	seeds: readonly number[];
	simVersion: string;
	hitPercentStat: number | undefined;
}): string {
	return stableStringify({
		character: {
			region: input.character.region.toLowerCase(),
			realm: input.character.realm.toLowerCase(),
			name: input.character.name.toLowerCase(),
		},
		spec: input.spec,
		maxPhase: input.maxPhase,
		race,
		gear: [...(logged.items as readonly HashedGearItem[])]
			.map(item => ({
				id: item.id,
				slot: item.slot,
				enchant: item.enchant ?? 0,
				gems: [...(item.gems ?? [])],
				...(item.randomSuffix ? { randomSuffix: item.randomSuffix } : {}),
			}))
			.sort((a, b) => (a.slot < b.slot ? -1 : a.slot > b.slot ? 1 : a.id - b.id)),
		candidates: ordered
			.map(e => ({ itemId: e.itemId, slot: e.slot, ...(e.randomSuffix ? { randomSuffix: e.randomSuffix } : {}) }))
			.sort((a, b) => (a.itemId !== b.itemId ? a.itemId - b.itemId : a.slot < b.slot ? -1 : a.slot > b.slot ? 1 : 0)),
		gemPaletteIds: gems.phaseGems.map(g => g.id).sort((a, b) => a - b),
		epWeights: deps.epWeights,
		epPseudoWeights: deps.epPseudoWeights,
		skeleton: deps.raidSimSkeleton,
		iterations,
		seeds: [...seeds],
		simVersion,
		candidateCap: input.candidateCap ?? ordered.length,
		...(deps.setScreenMode !== undefined ? { setScreen: deps.setScreenMode } : {}),
		...(hitPercentStat !== undefined ? { metaRepairHitCap: 'worn-and-candidates' } : {}),
	});
}
