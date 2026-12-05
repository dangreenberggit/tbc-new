export type DevFlags = {
	replay?: string;
	cap?: number;
	iterations?: number;
	dev?: boolean;
};

export const FIXTURES_ENABLED: boolean = import.meta.env.DEV || import.meta.env.VITE_TBC_TAB_FIXTURES === '1';

const REPLAY_PREFIX = 'replay:';

const positiveInteger = (raw: string | null): number | undefined => {
	if (raw === null || !/^\d+$/.test(raw)) return undefined;
	const value = Number(raw);
	return value > 0 ? value : undefined;
};

export function readDevFlags(search: string): DevFlags {
	const params = new URLSearchParams(search);
	const flags: DevFlags = {};

	const runner = params.get('upgrades-runner');
	if (runner?.startsWith(REPLAY_PREFIX) && runner.length > REPLAY_PREFIX.length) {
		flags.replay = runner.slice(REPLAY_PREFIX.length);
	}

	if (params.has('upgrades-dev')) {
		flags.dev = true;
		const cap = positiveInteger(params.get('cap'));
		if (cap !== undefined) flags.cap = cap;
		const iterations = positiveInteger(params.get('iterations'));
		if (iterations !== undefined) flags.iterations = iterations;
	}

	return flags;
}

export const DEV_FLAGS: DevFlags = FIXTURES_ENABLED ? readDevFlags(location.search) : {};
