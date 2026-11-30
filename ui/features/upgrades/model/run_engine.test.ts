/**
 * `rankForPlayer` over the real engine, with a fake sim runner on the exact model of
 * `testing/set_bonus_scenario.ts`. `run.test.ts` mocks the engine to check the glue around it; this
 * file checks the engine options the glue passes through what the ranking says, since a dropped
 * option changes the numbers and a mocked engine would not notice.
 */

import { Spec } from '@generated/proto/common';
import { SimDatabase } from '@generated/proto/db';
import { getTalentTreePoints } from '@sim/proto/utils';
import type { IndividualSimHost } from '@sim/sim_host';
import { describe, expect, it, vi } from 'vitest';

import { zeroHitStats } from '../testing/engine_fakes';
import {
	bonusOf,
	bsvDps,
	equippedIds,
	JUSTICAR,
	MALORNE,
	modelDps,
	modelSetBonusNames,
	SET_BONUSES,
	SIM_VERSION,
	THUNDERHEART,
	withValues,
} from '../testing/set_bonus_scenario';
import type { IterationListener, WorkerPoolSimRunner } from './adapters/worker_pool_sim_runner';
import { getItem } from './engine/items';
import type { ItemSlot } from './engine/pool';
import type { RaidSimRequest, SimRunner, SimRunOpts } from './engine/seams/sim-runner';
import { MemoryStore } from './engine/seams/store';
import { SIM_ORDER, type SimOrderName } from './engine/slots';
import { rankForPlayer } from './run';
import type { RunSettings } from './run_state';

// The engine reads items and gems through `Database.getSync()`; the real class over the test database stands in for the page's.
vi.mock('@sim/proto/database', importOriginal => import('../testing/database_mock').then(m => m.withTestDatabase(importOriginal)));

type RequestPlayer = {
	database?: { items?: Array<{ id?: number }>; consumables?: Array<{ id?: number }> };
	equipment?: { items?: Array<{ id?: number; gems?: number[] } | undefined> };
};
const firstPlayerOf = (req: RaidSimRequest) => (req as { raid: { parties: Array<{ players: RequestPlayer[] }> } }).raid.parties[0]!.players[0]!;

// The page's request comes from a live sim page, which a unit test does not have. Its player database holds the
// page's consumable rows, which every sim needs beside its own item rows (`adapters/sim_database.ts`).
const PAGE_CONSUMABLE_ID = 22831;
vi.mock('./adapters/skeleton', async () => {
	const { feralSkeleton } = await import('../testing/set_bonus_scenario');
	return {
		currentPageSkeleton: () => {
			const skeleton = feralSkeleton();
			firstPlayerOf(skeleton).database = { consumables: [{ id: PAGE_CONSUMABLE_ID }] };
			return skeleton;
		},
	};
});

// Thunderheart's Pauldrons, Chestguard and Leggings, and Justicar's four pieces, which this model makes worth −30 each with
// bonuses worth nothing. Read when the run builds its pool, after the imports below have run. The raids are made up for
// the Sources filter: the chest drops in two, so it outlives one being excluded.
const piece = (itemId: number, slot: ItemSlot, ...zones: string[]) => {
	const sources = zones.map(zone => ({ kind: 'raid' as const, zone }));
	return { itemId, name: `item ${itemId}`, slot, phase: 1, source: sources[0]!, sources };
};
const POOL = [
	piece(THUNDERHEART.shoulder, 'shoulder', 'Black Temple'),
	piece(THUNDERHEART.chest, 'chest', 'Black Temple', 'Hyjal Summit'),
	piece(THUNDERHEART.legs, 'legs', 'Hyjal Summit'),
	piece(JUSTICAR.chest, 'chest', 'Karazhan'),
	piece(JUSTICAR.shoulder, 'shoulder', 'Karazhan'),
	piece(JUSTICAR.hands, 'hands', 'Karazhan'),
	piece(JUSTICAR.legs, 'legs', 'Karazhan'),
];
const THUNDERHEART_IDS: ReadonlySet<number> = new Set(Object.values(THUNDERHEART));
const SMOOTH_DAWNSTONE = 24048;
const BOLD_LIVING_RUBY = 24027;
const DELICATE_LIVING_RUBY = 24028;
// The bundled Survival set has Beast Mastery's numbers (data/hunter-sv-p1.ep-weights.json), so no run could show which
// of the two it used. This made-up Survival set is Beast Mastery's with crit at 1.05 in place of 0.92.
vi.mock('./data/hunter-sv-p1.ep-weights.json', () => ({
	default: { weights: { 0: 0.06, 1: 1.0, 3: 0.01, 17: 0.06, 18: 0.4, 20: 0.12, 21: 1.05, 22: 0.788, 23: 0.16 }, pseudoWeights: { 2: 1.75 } },
}));
// As the real pool does, the Thunderheart pieces carry the BiS list of the phase the pool is built for: the
// engine phase-filters entries again, so the BiS list is what shows which phase the pool was built at.
vi.mock('./data/data', async importOriginal => ({
	...(await importOriginal<typeof import('./data/data')>()),
	poolFor: (_host: unknown, _presets: unknown, phase: number) =>
		POOL.map(e => (THUNDERHEART_IDS.has(e.itemId) ? { ...e, bisTags: ['BiS'], bisSets: [`P${phase} BiS`] } : e)),
}));

const ITEM_VALUE = withValues(Object.values(JUSTICAR).map(id => [id, -30] as const));
const SET_TABLE = { ...SET_BONUSES, 626: { b2: 0, b4: 0 } };
const setIdOf = (id: number) => getItem(id)?.setId;

/** A feral page wearing Thunderheart's Gauntlets and Malorne's shoulder and chest, so Malorne's 2pc (40 in the model) is on. */
const feralPage = (phase = 5) => {
	const worn: Partial<Record<SimOrderName, number>> = { hands: THUNDERHEART.hands, shoulder: MALORNE.shoulder, chest: MALORNE.chest };
	const equipped = SIM_ORDER.map(slot => (worn[slot] ? { id: worn[slot], gems: [] } : null));
	return {
		sim: { waitForInit: () => Promise.resolve(), getPhase: () => phase },
		player: {
			getSpec: () => Spec.SpecFeralCatDruid,
			getName: () => 'Tester',
			getTalentTreePoints: () => [0, 45, 16],
			getGear: () => ({ getEquippedItems: () => equipped }),
			itemSwapSettings: { getGear: () => ({ toDatabase: () => SimDatabase.create() }) },
		},
		individualConfig: { presets: { gear: [] } },
	} as unknown as IndividualSimHost<Spec>;
};

/** The same page as another spec with these talents, which pick the page's EP weights. */
const pageAs = (spec: Spec, talents: string) => {
	const page = feralPage() as unknown as { player: object };
	return {
		...page,
		player: { ...page.player, getSpec: () => spec, getTalentTreePoints: () => getTalentTreePoints(talents) },
	} as unknown as IndividualSimHost<Spec>;
};

/**
 * The worker runner's place: answers each sim with the model's DPS and each set-bonus read with the model's bonuses.
 * Each sim waits a tick before it answers, so sims the engine starts together overlap, and `peakInFlight` counts them.
 */
const modelRunner = (concurrency = 2) => {
	const opts: SimRunOpts[] = [];
	const requests: RaidSimRequest[] = [];
	const counts = { inFlight: 0, peakInFlight: 0 };
	const runner: SimRunner & Pick<WorkerPoolSimRunner, 'concurrency' | 'onIterations'> = {
		concurrency,
		onIterations: (_listener: IterationListener) => () => {},
		version: () => Promise.resolve(SIM_VERSION),
		computeStats: zeroHitStats,
		run: async (req: RaidSimRequest, runOpts: SimRunOpts) => {
			opts.push({ ...runOpts });
			requests.push(req);
			counts.peakInFlight = Math.max(counts.peakInFlight, ++counts.inFlight);
			await new Promise(resolve => setTimeout(resolve, 0));
			counts.inFlight--;
			const dps = modelDps(equippedIds(req), setIdOf, ITEM_VALUE, SET_TABLE);
			return {
				dps,
				stdev: 30,
				iterationsDone: runOpts.iterations,
				simVersion: SIM_VERSION,
				...(runOpts.saveAllValues === true ? { allValues: new Array<number>(runOpts.iterations).fill(dps) } : {}),
			};
		},
		activeSetBonuses: async (req: RaidSimRequest) => modelSetBonusNames(equippedIds(req), setIdOf, SET_TABLE),
	};
	return { runner: runner as unknown as WorkerPoolSimRunner, opts, requests, counts };
};

class CountingStore extends MemoryStore {
	puts = 0;
	override async put<T>(key: string, value: T): Promise<void> {
		this.puts++;
		return super.put(key, value);
	}
}

const rank = (settings: RunSettings, { page = feralPage(), runner = modelRunner().runner, store = new MemoryStore() } = {}) =>
	rankForPlayer(page, settings, { signal: new AbortController().signal, onLanded: () => {}, getRunContext: () => ({ simRunner: runner, store }) });

const rankedIds = (result: { items: ReadonlyArray<{ itemId: number }> }) => new Set(result.items.map(row => row.itemId));

/** Each distinct set of gems the sims sent in this item's sockets. */
const gemsSentIn = (requests: readonly RaidSimRequest[], itemId: number) =>
	new Set(
		requests.flatMap(req => (firstPlayerOf(req).equipment?.items ?? []).filter(item => item?.id === itemId).map(item => JSON.stringify(item?.gems ?? []))),
	);

describe('rankForPlayer over the engine', () => {
	it('sims at its iterations on the runner and store it was given, measures the worn and reachable set bonuses, and runs the set screen', async () => {
		const { runner, opts } = modelRunner();
		const store = new CountingStore();
		const result = await rank({ iterations: 500, candidateCap: 10 }, { runner, store });

		expect(result).toMatchObject({ complete: true, runner: 'WorkerPoolSimRunner' });
		// Every sim but the set screen's own runs at the run's iterations.
		expect(new Set(opts.filter(o => o.saveAllValues !== true).map(o => o.iterations))).toEqual(new Set([500]));
		expect(store.puts).toBeGreaterThan(0);
		// The worn Malorne 2pc a swap can lose: the model's 40.
		expect(bsvDps(result, 640, 2)).toBeCloseTo(40, 6);
		// Thunderheart's 4pc, reached with the three pool pieces beside the worn Gauntlets: the pieces' 3 · 100, the 2pc's 50
		// and the 4pc's 80, less the Malorne 2pc's 40 that the shoulder and chest break, and the 4pc alone on the same gear.
		const fourPiece = bonusOf(result, 676, 4);
		expect(fourPiece?.packageDeltaDps).toBeCloseTo(390, 6);
		expect(fourPiece?.sameGearDps).toBeCloseTo(80, 6);
		// The screen keeps Thunderheart and drops Justicar, whose bonuses are worth nothing, so Justicar has no entry.
		expect(result.setScreen?.mode).toBe('on');
		expect(result.setScreen?.sets.map(s => [s.setId, s.kept, s.reason])).toEqual([
			[626, false, 'exact-zero'],
			[676, true, 'top-k'],
		]);
		expect(bonusOf(result, 626, 2)).toBeUndefined();
	});

	it('ranks at the page’s phase, with the BiS lists of the pool built for that phase', async () => {
		const result = await rank({ iterations: 500, candidateCap: 10 }, { page: feralPage(3) });

		expect(result.assumptions.maxPhase).toBe(3);
		const thunderheartRows = result.items.filter(row => THUNDERHEART_IDS.has(row.itemId));
		expect(thunderheartRows).toHaveLength(3);
		expect(thunderheartRows.map(row => row.bisSets)).toEqual([['P3 BiS'], ['P3 BiS'], ['P3 BiS']]);
	});

	it('with prune on, ranks only the pool items in the selected gear sets', async () => {
		const selected = [THUNDERHEART.shoulder, THUNDERHEART.chest, THUNDERHEART.legs];
		const result = await rank({ iterations: 500, candidateCap: 10, prune: true, selectedGearSetItemIds: selected });

		expect(rankedIds(result)).toEqual(new Set(selected));
	});

	it('with a raid excluded, ranks none of the pool items that drop only there', async () => {
		const result = await rank({ iterations: 500, candidateCap: 10, excludedSources: ['Black Temple'] });

		expect(rankedIds(result)).toEqual(new Set(POOL.map(e => e.itemId).filter(id => id !== THUNDERHEART.shoulder)));
	});

	// The talents strings are wowsims' ArmsTalents and FuryTalents (ui/specs/warrior/dps/presets.ts) and SVTalents and
	// BMTalents (ui/specs/hunter/dps/presets.ts), copied because ui/features may not import specs. Socket filling prices hit and expertise at 0 (`gemFillWeights`). The Arms set
	// (data/warrior-arms-p3.ep-weights.json) prices crit at 1.05 and strength at 1, so Smooth Dawnstone's 8 crit (8.4)
	// beats Bold Living Ruby's 8 strength (8); the Fury set (data/warrior-fallback.ep-weights.json) prices crit at 0.92,
	// so the Ruby (8) beats the Dawnstone (7.36). Under Fury the Ruby ties at 8 with Don Rodrigo's and Don Amancio's
	// Heart (also 8 strength) and wins by coming first in the gem list (`bestGemForSocket` keeps the first of equals).
	// The legs' one socket is blue, which neither gem matches, and the unmatched gem still beats the best blue gem plus
	// the socket bonus. The hunters follow the same sums with agility in place of strength: the made-up Survival set's
	// crit at 1.05 picks the Dawnstone (8.4), Beast Mastery's 0.92 leaves Delicate Living Ruby's 8 agility (8) ahead.
	it.each([
		['Arms', Spec.SpecDpsWarrior, '32005011352010500221-0550000500521203', 'warrior-arms', SMOOTH_DAWNSTONE],
		['Fury', Spec.SpecDpsWarrior, '3400502130201-05050005505012050115', 'warrior', BOLD_LIVING_RUBY],
		['Survival', Spec.SpecHunter, '502-0550201205-333200022003223005103', 'hunter-sv', SMOOTH_DAWNSTONE],
		['Beast Mastery', Spec.SpecHunter, '522002005150122431051-0505201205', 'hunter', DELICATE_LIVING_RUBY],
	])('fills candidates’ sockets by the EP weights of the set it reports, for %s talents', async (_build, spec, talents, preset, gem) => {
		const { runner, requests } = modelRunner();
		const result = await rank({ iterations: 500, candidateCap: 10 }, { page: pageAs(spec, talents), runner });

		expect(result.epWeightsPreset).toBe(preset);
		expect(gemsSentIn(requests, THUNDERHEART.legs)).toEqual(new Set([JSON.stringify([gem])]));
	});

	it('ranks no more pool items than the candidate cap', async () => {
		const result = await rank({ iterations: 500, candidateCap: 3 });

		expect(result.items).toHaveLength(3);
	});

	it('sends each sim with the page’s item database, running as many sims at once as the runner allows', async () => {
		const { runner, requests, counts } = modelRunner(3);
		await rank({ iterations: 500, candidateCap: 10 }, { runner });

		expect(requests.length).toBeGreaterThan(0);
		for (const req of requests) {
			const database = firstPlayerOf(req).database;
			// The page's consumable rows, and a row for each item the sim equips.
			expect(database?.consumables?.map(row => row.id)).toEqual([PAGE_CONSUMABLE_ID]);
			const rowIds = new Set(database?.items?.map(row => row.id));
			expect(equippedIds(req).filter(id => id > 0 && !rowIds.has(id))).toEqual([]);
		}
		expect(counts.peakInFlight).toBe(3);
	});
});
