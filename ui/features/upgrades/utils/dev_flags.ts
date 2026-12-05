export type DevFlags = {
	cap?: number;
	dev?: boolean;
};

export const FIXTURES_ENABLED: boolean = import.meta.env.DEV || import.meta.env.VITE_TBC_TAB_FIXTURES === '1';

const positiveInteger = (raw: string | null): number | undefined => {
	if (raw === null || !/^\d+$/.test(raw)) return undefined;
	const value = Number(raw);
	return value > 0 ? value : undefined;
};

export function readDevFlags(search: string): DevFlags {
	const params = new URLSearchParams(search);
	if (!params.has('upgrades-dev')) return {};

	const cap = positiveInteger(params.get('cap'));
	return cap === undefined ? { dev: true } : { dev: true, cap };
}

export const DEV_FLAGS: DevFlags = FIXTURES_ENABLED ? readDevFlags(location.search) : {};
