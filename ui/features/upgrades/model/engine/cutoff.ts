export type Cutoff = { readonly absDps: number };

export const CUTOFF: Cutoff = { absDps: 3 };

export function setBonusNoiseFloorDps(cutoff: Cutoff): number {
	return Math.SQRT2 * cutoff.absDps;
}

export function meetsCutoff(deltaDps: number, cutoff: Cutoff): boolean {
	return deltaDps >= cutoff.absDps;
}
