/**
 * `rankForPlayer` over the real engine, with a fake sim runner on the exact model of
 * `testing/set_bonus_scenario.ts`. `run.test.ts` mocks the engine to check the glue around it; this
 * file checks the engine options the glue passes through what the ranking says, since a dropped
 * option changes the numbers and a mocked engine would not notice.
 */

import { Spec } from '@generated/proto/common';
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

// The engine reads items and gems through `Database.getSync()`; the real class over the test database stands in for the page's.
vi.mock('@sim/proto/database', importOriginal => import('../testing/database_mock').then(m => m.withTestDatabase(importOriginal)));
// The page's request and its per-request item database come from a live sim page, which a unit test does not have.
vi.mock('./adapters/skeleton', async () => ({ currentPageSkeleton: (await import('../testing/set_bonus_scenario')).feralSkeleton }));
vi.mock('./adapters/sim_database', () => ({ simDatabaseResolverFor: () => undefined }));

// Thunderheart's Pauldrons, Chestguard and Leggings, and Justicar's four pieces, which this model makes worth −30 each with
// bonuses worth nothing. Read when the run builds its pool, after the imports below have run.
const piece = (itemId: number, slot: ItemSlot) => ({ itemId, name: `item ${itemId}`, slot, phase: 1, source: { kind: 'badge' as const, cost: 1 } });
const POOL = [
	piece(THUNDERHEART.shoulder, 'shoulder'),
	piece(THUNDERHEART.chest, 'chest'),
	piece(THUNDERHEART.legs, 'legs'),
	piece(JUSTICAR.chest, 'chest'),
	piece(JUSTICAR.shoulder, 'shoulder'),
	piece(JUSTICAR.hands, 'hands'),
	piece(JUSTICAR.legs, 'legs'),
];
vi.mock('./data/data', async importOriginal => ({
	...(await importOriginal<typeof import('./data/data')>()),
	poolFor: () => POOL,
}));

const ITEM_VALUE = withValues(Object.values(JUSTICAR).map(id => [id, -30] as const));
const SET_TABLE = { ...SET_BONUSES, 626: { b2: 0, b4: 0 } };
const setIdOf = (id: number) => getItem(id)?.setId;

/** A feral page wearing Thunderheart's Gauntlets and Malorne's shoulder and chest, so Malorne's 2pc (40 in the model) is on. */
const feralPage = () => {
	const worn: Partial<Record<SimOrderName, number>> = { hands: THUNDERHEART.hands, shoulder: MALORNE.shoulder, chest: MALORNE.chest };
	const equipped = SIM_ORDER.map(slot => (worn[slot] ? { id: worn[slot], gems: [] } : null));
	return {
		sim: { waitForInit: () => Promise.resolve(), getPhase: () => 5 },
		player: {
			getSpec: () => Spec.SpecFeralCatDruid,
			getName: () => 'Tester',
			getTalentTreePoints: () => [0, 45, 16],
			getGear: () => ({ getEquippedItems: () => equipped }),
		},
		individualConfig: { presets: { gear: [] } },
	} as unknown as IndividualSimHost<Spec>;
};

/** The worker runner's place: answers each sim with the model's DPS and each set-bonus read with the model's bonuses. */
const modelRunner = () => {
	const opts: SimRunOpts[] = [];
	const runner: SimRunner & Pick<WorkerPoolSimRunner, 'concurrency' | 'onIterations'> = {
		concurrency: 2,
		onIterations: (_listener: IterationListener) => () => {},
		version: () => Promise.resolve(SIM_VERSION),
		computeStats: zeroHitStats,
		run: async (req: RaidSimRequest, runOpts: SimRunOpts) => {
			opts.push({ ...runOpts });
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
	return { runner: runner as unknown as WorkerPoolSimRunner, opts };
};

class CountingStore extends MemoryStore {
	puts = 0;
	override async put<T>(key: string, value: T): Promise<void> {
		this.puts++;
		return super.put(key, value);
	}
}

describe('rankForPlayer over the engine', () => {
	it('sims at its iterations on the runner and store it was given, measures the worn and reachable set bonuses, and runs the set screen', async () => {
		const { runner, opts } = modelRunner();
		const store = new CountingStore();
		const result = await rankForPlayer(
			feralPage(),
			{ iterations: 500, candidateCap: 10 },
			{
				signal: new AbortController().signal,
				onLanded: () => {},
				getRunContext: () => ({ simRunner: runner, store }),
			},
		);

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
});
