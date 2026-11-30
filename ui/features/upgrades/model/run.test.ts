import { Spec } from '@generated/proto/common';
import { getTalentTreePoints } from '@sim/proto/utils';
import type { IndividualSimHost } from '@sim/sim_host';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RANKING_FIXTURE } from '../testing/ranking_fixture';
import { type IterationListener, resetWorkerPoolForTests, type WorkerPoolSimRunner } from './adapters/worker_pool_sim_runner';
import type { Deps, PartialRanking, Progress, RankedItem, RankInput } from './engine/rank';
import { MemoryStore } from './engine/seams/store';
import { progressOf } from './progress_channel';
import { createRunContext, rankForPlayer, type RunContext, type RunDeps } from './run';

// The page adapters read a live sim page, which a unit test does not have, and the
// engine has its own tests. This covers what the run model adds around the engine:
// where the runner comes from, the ticks, the landed rows, Stop and the duration.
// `run_engine.test.ts` runs the real engine to check the options it passes.
vi.mock('./adapters/skeleton', () => ({ currentPageSkeleton: () => ({ raid: 'page' }) }));
vi.mock('./adapters/sim_database', () => ({ simDatabaseResolverFor: () => undefined }));
vi.mock('./adapters/player_gear_source', () => ({ PlayerGearSource: class {} }));

type RankCall = { input: RankInput; deps: Deps; onProgress?: (p: Progress) => void };
const rankCalls: RankCall[] = [];
let rankBehavior: (call: RankCall) => Promise<typeof RANKING_FIXTURE | PartialRanking>;

vi.mock('./engine/rank', async importOriginal => ({
	...(await importOriginal<typeof import('./engine/rank')>()),
	rankUpgrades: (input: RankInput, deps: Deps, onProgress?: (p: Progress) => void) => {
		const call = { input, deps, onProgress };
		rankCalls.push(call);
		return rankBehavior(call);
	},
}));

const fakeHost = (spec = Spec.SpecRetributionPaladin, phase = 3, talentsString = '') =>
	({
		sim: { waitForInit: () => Promise.resolve(), getPhase: () => phase },
		player: { getSpec: () => spec, getName: () => 'Tester', getTalentTreePoints: () => getTalentTreePoints(talentsString) },
		individualConfig: { presets: { gear: [] } },
	}) as unknown as IndividualSimHost<Spec>;

/** Who listens to the fake runner's iteration reports; `reportIterations` plays one to them. */
const iterationListeners = new Set<IterationListener>();
const reportIterations = (simId: string, completed: number, total: number) => iterationListeners.forEach(listener => listener(simId, completed, total));

const fakeContext = (): RunContext => ({
	simRunner: {
		concurrency: 2,
		onIterations: (listener: IterationListener) => {
			iterationListeners.add(listener);
			return () => iterationListeners.delete(listener);
		},
	} as unknown as WorkerPoolSimRunner,
	store: new MemoryStore(),
});

const SETTINGS = { iterations: 500, candidateCap: 10 };

const depsFor = (overrides: Partial<RunDeps> = {}): RunDeps => {
	const context = fakeContext();
	return { signal: new AbortController().signal, onLanded: () => {}, getRunContext: () => context, ...overrides };
};

/** Emits each row as the engine does, then resolves the whole ranking. */
const streamRows = async ({ onProgress }: RankCall) => {
	onProgress?.({ stage: 'resolving' });
	for (const [i, row] of RANKING_FIXTURE.items.entries()) {
		onProgress?.({ stage: 'simming', done: i + 1, total: RANKING_FIXTURE.items.length });
		onProgress?.({ kind: 'row', row });
		await Promise.resolve();
	}
	onProgress?.({ stage: 'ranking' });
	return RANKING_FIXTURE;
};

beforeEach(() => {
	rankCalls.length = 0;
	rankBehavior = streamRows;
});

describe('rankForPlayer', () => {
	// Survival and Arms have no page of their own: the page's talents say which set the run takes, and the run
	// resolves with it for the session's assumptions line. That the engine ranks with the same set is in
	// `run_engine.test.ts`. The talents strings are wowsims' presets (SVTalents, BMTalents in
	// ui/specs/hunter/dps/presets.ts; ArmsTalents, FuryTalents, ArmsKebabTalents in ui/specs/warrior/dps/presets.ts),
	// copied because ui/features may not import specs.
	it.each([
		['a Survival hunter', Spec.SpecHunter, '502-0550201205-333200022003223005103', 'hunter-sv'],
		['a Beast Mastery hunter', Spec.SpecHunter, '522002005150122431051-0505201205', 'hunter'],
		['an Arms warrior', Spec.SpecDpsWarrior, '32005011352010500221-0550000500521203', 'warrior-arms'],
		['a Fury warrior', Spec.SpecDpsWarrior, '3400502130201-05050005505012050115', 'warrior'],
		// Mortal Strike with two one-handers: most points are in Arms, so the talents say Arms, whatever the weapons.
		['an Arms - Kebab warrior', Spec.SpecDpsWarrior, '34005021302010510321-0550000520501203', 'warrior-arms'],
	])('resolves %s with that build’s own EP-weights set', async (_build, spec, talents, preset) => {
		const result = await rankForPlayer(fakeHost(spec, 3, talents), SETTINGS, depsFor());

		expect(result.epWeightsPreset).toBe(preset);
	});

	// A phase with no candidates: the run must still finish, so the tab can say why it has no rows.
	it('resolves with no rows on a phase with no candidates', async () => {
		rankBehavior = async () => ({ ...RANKING_FIXTURE, items: [] });
		const result = await rankForPlayer(fakeHost(Spec.SpecRetributionPaladin, 1), SETTINGS, depsFor());
		expect(result).toMatchObject({ complete: true, items: [] });
	});

	it('hands every landed row to onLanded, in order', async () => {
		const landed: RankedItem[] = [];
		await rankForPlayer(fakeHost(), SETTINGS, depsFor({ onLanded: row => landed.push(row) }));
		expect(landed).toEqual(RANKING_FIXTURE.items);
	});

	it('ticks the progress channel as sims finish', async () => {
		const host = fakeHost();
		await rankForPlayer(host, SETTINGS, depsFor());
		expect(progressOf(host.player)).toMatchObject({ done: RANKING_FIXTURE.items.length, total: RANKING_FIXTURE.items.length });
	});

	describe('the sims’ iterations (tickets 897, 898)', () => {
		afterEach(() => vi.useRealTimers());

		it('moves the time left as the candidates and re-sims under way run their iterations', async () => {
			vi.useFakeTimers({ toFake: ['Date'] });
			vi.setSystemTime(0);
			const host = fakeHost();
			const shown: Array<number | undefined> = [];
			const at = (onProgress: RankCall['onProgress'], ms: number, progress: Progress) => {
				vi.setSystemTime(ms);
				onProgress?.(progress);
			};
			rankBehavior = async ({ onProgress }) => {
				// 100 candidates of one sim each: total 1 + 100 + 4 * (1 + 8) = 137, the last
				// candidate at done 101.
				at(onProgress, 0, { stage: 'simming', done: 1, total: 137, candidateSims: 100 });
				// Their first reports start the stage's clock.
				for (const id of ['a', 'b']) reportIterations(id, 0, 500);
				// Two sims half done 1 s in: one sim's worth, 99 left: 1000 / 1 * 99
				vi.setSystemTime(1_000);
				for (const id of ['a', 'b']) reportIterations(id, 250, 500);
				shown.push(progressOf(host.player)?.remainingMs);
				const aboveCutoff: RankedItem = { ...RANKING_FIXTURE.items[0]!, belowCutoff: false };
				for (let i = 0; i < 8; i++) at(onProgress, 1_000, { kind: 'row', row: aboveCutoff });
				for (const id of ['a', 'b']) reportIterations(id, 500, 500);
				at(onProgress, 100_000, { stage: 'simming', done: 101, total: 137, candidateSims: 100 });
				at(onProgress, 150_000, { stage: 'ranking' });
				at(onProgress, 150_000, { stage: 'simming', done: 101, total: 137 });
				for (const id of ['c', 'd', 'e', 'f']) reportIterations(id, 0, 500);
				// Four re-sims half done 2 s in: two re-sims' worth of 36, 34 left: 2000 / 2 * 34
				vi.setSystemTime(152_000);
				for (const id of ['c', 'd', 'e', 'f']) reportIterations(id, 250, 500);
				shown.push(progressOf(host.player)?.remainingMs);
				return RANKING_FIXTURE;
			};
			await rankForPlayer(host, SETTINGS, depsFor());
			expect(shown).toEqual([99_000, 34_000]);
		});

		it('stops listening to the runner the tab keeps when the run ends, or fails', async () => {
			await rankForPlayer(fakeHost(), SETTINGS, depsFor());
			expect(iterationListeners.size).toBe(0);
			rankBehavior = async () => {
				throw new Error('engine failed');
			};
			await expect(rankForPlayer(fakeHost(), SETTINGS, depsFor())).rejects.toThrow('engine failed');
			expect(iterationListeners.size).toBe(0);
		});
	});

	it('hands Stop to the engine as its signal, and resolves the partial ranking the engine returns with a duration', async () => {
		const partial: PartialRanking = { ...RANKING_FIXTURE, items: RANKING_FIXTURE.items.slice(0, 2), complete: false };
		rankBehavior = ({ deps }) => new Promise(resolve => deps.signal?.addEventListener('abort', () => resolve(partial), { once: true }));
		const controller = new AbortController();
		const pending = rankForPlayer(fakeHost(), SETTINGS, depsFor({ signal: controller.signal }));
		await vi.waitFor(() => expect(rankCalls).toHaveLength(1));

		controller.abort();
		expect(await pending).toEqual({ ...partial, durationMs: expect.any(Number), runner: 'WorkerPoolSimRunner', epWeightsPreset: 'ret' });
	});

	it('takes the run context before its first await, so an unmount after the click can end it', () => {
		const runContext = vi.fn(fakeContext);
		const pending = rankForPlayer(fakeHost(), SETTINGS, depsFor({ getRunContext: runContext }));
		expect(runContext).toHaveBeenCalledTimes(1);
		return pending;
	});

	it('uses the one context the tab keeps across two runs', async () => {
		let kept: RunContext | undefined;
		const build = vi.fn(fakeContext);
		const runContext = () => (kept ??= build());
		await rankForPlayer(fakeHost(), SETTINGS, depsFor({ getRunContext: runContext }));
		await rankForPlayer(fakeHost(), SETTINGS, depsFor({ getRunContext: runContext }));

		// `run_engine.test.ts` shows a run sims on the runner and store of the context it is given.
		expect(build).toHaveBeenCalledTimes(1);
	});

	it('records that the worker pool measured the result', async () => {
		expect(await rankForPlayer(fakeHost(), SETTINGS, depsFor())).toMatchObject({ runner: 'WorkerPoolSimRunner' });
	});

	it('refuses a spec it has no data for, before the engine reports any progress or row', async () => {
		const host = fakeHost(Spec.SpecProtectionWarrior);
		const landed: RankedItem[] = [];
		await expect(rankForPlayer(host, SETTINGS, depsFor({ onLanded: row => landed.push(row) }))).rejects.toMatchObject({
			name: 'RankError',
			kind: 'not-implemented',
		});
		expect(progressOf(host.player)).toBeNull();
		expect(landed).toEqual([]);
	});
});

describe('createRunContext', () => {
	class FakeWorker {
		static instances: FakeWorker[] = [];
		constructor() {
			FakeWorker.instances.push(this);
		}
		addEventListener() {}
		postMessage() {}
		terminate() {}
	}

	beforeEach(() => {
		FakeWorker.instances = [];
		vi.stubGlobal('Worker', FakeWorker);
		resetWorkerPoolForTests();
	});
	afterEach(() => vi.unstubAllGlobals());

	const ENV = { storageRead: () => null, hardwareConcurrency: 3, deviceMemoryGiB: undefined };

	it('builds one worker pool and one store', () => {
		const context = createRunContext(ENV);
		expect(FakeWorker.instances).toHaveLength(3);
		expect(context.store).toBeInstanceOf(MemoryStore);
		expect(context.simRunner.concurrency).toBe(3);
	});

	it('shares one worker pool between run contexts on the same page', () => {
		const first = createRunContext(ENV);
		const second = createRunContext(ENV);
		expect(FakeWorker.instances).toHaveLength(3);
		expect(second.store).not.toBe(first.store);
	});
});
