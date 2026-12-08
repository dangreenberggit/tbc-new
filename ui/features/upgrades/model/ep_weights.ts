import type { Stats } from '@sim/proto/stats';

export type EpWeightRecords = {
	weights: Record<string, number>;
	pseudoWeights: Record<string, number>;
};

const nonZeroByIndex = (values: readonly number[]): Record<string, number> =>
	Object.fromEntries(values.flatMap((weight, index) => (weight === 0 ? [] : [[String(index), weight]])));

export function epWeightRecords(epWeights: Stats): EpWeightRecords {
	const { stats, pseudoStats } = epWeights.toProto();
	return { weights: nonZeroByIndex(stats), pseudoWeights: nonZeroByIndex(pseudoStats) };
}
