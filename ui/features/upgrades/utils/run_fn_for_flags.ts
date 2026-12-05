import { replayRows } from '../model/replay_run';
import { rankForPlayer, type RunFn } from '../model/run';
import { type DevFlags, FIXTURES_ENABLED } from './dev_flags';
import { fetchFixture } from './fixture';

export const replayFixture =
	(name: string): RunFn =>
	async (host, settings, deps) =>
		replayRows((await fetchFixture(name)).ranking)(host, settings, deps);

export const runFnForFlags = (flags: DevFlags): RunFn => (FIXTURES_ENABLED && flags.replay ? replayFixture(flags.replay) : rankForPlayer);
