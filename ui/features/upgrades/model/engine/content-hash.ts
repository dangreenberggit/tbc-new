export function canonicalJson(value: unknown): string {
	return JSON.stringify(canonicalize(value));
}

function canonicalize(value: unknown): unknown {
	if (typeof value === 'number' && !Number.isFinite(value)) {
		throw new TypeError(`content hash inputs must be finite numbers, got ${value}`);
	}
	if (Array.isArray(value)) {
		return value.map(el => (el === undefined ? null : canonicalize(el)));
	}
	if (value !== null && typeof value === 'object') {
		const obj = value as Record<string, unknown>;
		const out: Record<string, unknown> = {};
		for (const key of Object.keys(obj).sort()) {
			if (obj[key] === undefined) continue;
			out[key] = canonicalize(obj[key]);
		}
		return out;
	}
	return value;
}

export const ENGINE_VERSION = 8;

export type HashedGearItem = {
	id: number;
	slot: string;
	randomSuffix?: number;
	enchant?: number;
	gems?: readonly number[];
};
