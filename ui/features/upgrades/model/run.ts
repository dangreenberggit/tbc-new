import { Spec } from '@generated/proto/common';
import type { Sim } from '@sim/sim';
import type { IndividualSimHost } from '@sim/sim_host';

import { PlayerGearSource } from './adapters/player_gear_source';
import { simDatabaseResolverFor } from './adapters/sim_database';
import { currentPageSkeleton } from './adapters/skeleton';
import { type RunnerEnv, workerCountFor, WorkerPoolSimRunner } from './adapters/worker_pool_sim_runner';
import { poolFor } from './data/data';
import { type Progress, type RankedItem, RankError, type RankInput, rankUpgrades } from './engine/rank';
import { MemoryStore } from './engine/seams/store';
import type { ContentPhase, SpecId } from './engine/types';
import { epWeightRecords } from './ep_weights';
import { itemEpFor } from './item_ep';
import { emitProgress } from './progress_channel';
import { RunProgressTracker } from './run_progress';
import type { RunOutcome, RunSettings } from './run_state';
import { effectivePool } from './settings_pool';

export type RunContext = {
	simRunner: WorkerPoolSimRunner;
	store: MemoryStore;
};

export type RunDeps = {
	signal: AbortSignal;
	onLanded: (row: RankedItem) => void;
	getRunContext: () => RunContext;
};

export type RunFn = (host: IndividualSimHost<Spec>, settings: RunSettings, deps: RunDeps) => Promise<RunOutcome>;

const SPEC_ID_BY_PROTO_SPEC: Partial<Record<Spec, SpecId>> = {
	[Spec.SpecBalanceDruid]: 'balance',
	[Spec.SpecFeralCatDruid]: 'feral',
	[Spec.SpecHunter]: 'hunter',
	[Spec.SpecMage]: 'mage',
	[Spec.SpecRetributionPaladin]: 'ret',
	[Spec.SpecDpsPriest]: 'shadow',
	[Spec.SpecRogue]: 'rogue',
	[Spec.SpecElementalShaman]: 'ele',
	[Spec.SpecEnhancementShaman]: 'enh',
	[Spec.SpecWarlock]: 'warlock',
	[Spec.SpecDpsWarrior]: 'warrior',
};

export const specIdFor = (spec: Spec): SpecId | undefined => SPEC_ID_BY_PROTO_SPEC[spec];

export function createRunContext(env: RunnerEnv, sim: Pick<Sim, 'getWasmConcurrency'>): RunContext {
	const simRunner = new WorkerPoolSimRunner(workerCountFor(sim.getWasmConcurrency(), env), env.deviceMemoryGiB);
	return { simRunner, store: new MemoryStore() };
}

export const rankForPlayer: RunFn = async (host, settings, deps) => {
	const { simRunner, store } = deps.getRunContext();
	const startedAt = Date.now();

	const specId = specIdFor(host.player.getSpec());
	if (!specId) {
		throw new RankError('not-implemented', `no Upgrades data for spec ${Spec[host.player.getSpec()]}`);
	}

	await host.sim.waitForInit();
	const maxPhase = host.sim.getPhase() as ContentPhase;
	const skeleton = currentPageSkeleton(host);

	const tracker = new RunProgressTracker();
	tracker.setConcurrency(simRunner.concurrency);
	deps.signal.addEventListener('abort', () => tracker.noteStop(), { once: true });

	const onProgress = (progress: Progress) => {
		tracker.observe(progress, Date.now() - startedAt);
		if ('kind' in progress) deps.onLanded(progress.row);
		emitProgress(host.player, tracker.view());
	};

	const input: RankInput = {
		character: { region: 'US', realm: 'current-page', name: host.player.getName() || 'player' },
		spec: specId,
		maxPhase,
		iterations: settings.iterations,
		candidateCap: settings.candidateCap,
	};

	const epWeights = host.player.getEpWeights();
	const { weights, pseudoWeights } = epWeightRecords(epWeights);
	const stopListening = simRunner.onIterations((simId, completed, total) => {
		tracker.observeIterations(simId, completed, total, Date.now() - startedAt);
		emitProgress(host.player, tracker.view());
	});
	try {
		const ranking = await rankUpgrades(
			input,
			{
				gear: new PlayerGearSource(host),
				sim: simRunner,
				store,
				clock: () => new Date(),
				raidSimSkeleton: skeleton,
				epWeights: weights,
				epPseudoWeights: pseudoWeights,
				itemEp: itemEpFor(epWeights),
				pool: effectivePool(poolFor(host, host.individualConfig.presets.gear, maxPhase), {
					excludedSources: settings.excludedSources ?? [],
					selectedGearSetItemIds: settings.selectedGearSetItemIds ?? [],
					prune: settings.prune ?? false,
				}),
				simDatabaseFor: simDatabaseResolverFor(host.player, skeleton),
				concurrency: simRunner.concurrency,
				signal: deps.signal,
				measureSetBonuses: true,
				setScreenMode: 'on',
			},
			onProgress,
		);
		return { ...ranking, durationMs: Date.now() - startedAt, runner: 'WorkerPoolSimRunner' };
	} finally {
		stopListening();
	}
};
