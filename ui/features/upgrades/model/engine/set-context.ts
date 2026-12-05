import { getItem } from './items';
import type { AddedPiecesContext, CrossingCheck, RankedItem, SetBonusValue, SetContext } from './rank-types';
import {
	bonusKey,
	type BrokenSetBonus,
	brokenSetBonuses,
	type CountsAsBreak,
	isBonusImplemented,
	nextImplementedThreshold,
	type OwnDelta,
	type PlacedItem,
	SET_THRESHOLDS,
	setCounts,
	setNameOf,
	type SetThreshold,
} from './set-value';
import { brokenBonusWithDps } from './set-worn-ladder';
import type { SimItemSpec } from './slots';

function addedPiecesWereSimmed(bonus: SetBonusValue): boolean {
	return bonus.unmeasured === undefined && !bonus.belowNoise;
}

function topMeasuredBonus(bonusesForSet: readonly SetBonusValue[]): SetBonusValue | undefined {
	return [...bonusesForSet].filter(b => addedPiecesWereSimmed(b) && b.packageItemIds.length > 0).sort((a, b) => b.threshold - a.threshold)[0];
}

function topBonusBreaksWithRow(
	itemId: number,
	setId: number,
	slotIndex: number,
	topBonus: SetBonusValue,
	firstSlotIndexByItemId: ReadonlyMap<number, number>,
	equipment: readonly SimItemSpec[],
	countsAsBreak: CountsAsBreak,
): BrokenSetBonus[] {
	const substituted: PlacedItem[] = topBonus.packageItemIds
		.map(pieceItemId => ({
			itemId: pieceItemId,
			slotIndex: firstSlotIndexByItemId.get(pieceItemId),
		}))
		.filter((p): p is PlacedItem => p.slotIndex !== undefined && p.slotIndex !== slotIndex);
	substituted.push({ itemId, slotIndex });
	return brokenSetBonuses(equipment, substituted, setId, countsAsBreak);
}

function pathToThreshold(
	itemId: number,
	slotIndex: number,
	bonus: SetBonusValue,
	firstSlotIndexByItemId: ReadonlyMap<number, number>,
	ownDeltasByItemId: ReadonlyMap<number, OwnDelta>,
): PlacedItem[] {
	const members = bonus.packageItemIds
		.map(pieceItemId => ({
			itemId: pieceItemId,
			slotIndex: firstSlotIndexByItemId.get(pieceItemId),
		}))
		.filter((p): p is PlacedItem => p.slotIndex !== undefined);
	if (bonus.packageItemIds.includes(itemId)) return members;
	const deltaOf = (id: number) => ownDeltasByItemId.get(id)?.deltaDps ?? -Infinity;
	const rest = members
		.filter(p => p.slotIndex !== slotIndex)
		.sort((a, b) => (deltaOf(b.itemId) !== deltaOf(a.itemId) ? deltaOf(b.itemId) - deltaOf(a.itemId) : a.itemId - b.itemId))
		.slice(0, bonus.packageItemIds.length - 1);
	return [...rest, { itemId, slotIndex }];
}

function nextClearedThreshold(bonusesForSet: readonly SetBonusValue[], after: number): SetThreshold | null {
	const counts = bonusesForSet.filter(b => b.threshold > after && b.sameGearDps !== undefined && !b.belowNoise).map(b => b.threshold);
	return counts.length > 0 ? Math.min(...counts) : null;
}

export function bonusesWithItem(itemId: number, bonusesForSet: readonly SetBonusValue[]): AddedPiecesContext[] | undefined {
	const measured = bonusesForSet.filter(addedPiecesWereSimmed);
	if (!measured.some(b => b.packageItemIds.includes(itemId))) {
		return undefined;
	}
	return measured
		.slice()
		.sort((a, b) => a.threshold - b.threshold)
		.map(b => ({
			threshold: b.threshold,
			deltaDps: b.packageDeltaDps,
			itemIds: b.packageItemIds,
			piecesNeeded: b.packageItemIds.length,
		}));
}

export type SetContextArgs = {
	ranked: RankedItem[];
	setBonuses: readonly SetBonusValue[];
	equipment: readonly SimItemSpec[];
	brokenBonusDpsByKey: ReadonlyMap<string, number | undefined>;
	firstSlotIndexByItemId: ReadonlyMap<number, number>;
	ownDeltasByItemId: ReadonlyMap<number, OwnDelta>;
	countsAsBreak?: CountsAsBreak;
	measured?: { crossingChecks: readonly CrossingCheck[] };
	setIdsNotValued: readonly number[];
};

type SetContextRun = {
	equipment: readonly SimItemSpec[];
	brokenBonusDpsByKey: ReadonlyMap<string, number | undefined>;
	firstSlotIndexByItemId: ReadonlyMap<number, number>;
	ownDeltasByItemId: ReadonlyMap<number, OwnDelta>;
	countsAsBreak: CountsAsBreak;
	measured?: { crossingChecks: readonly CrossingCheck[] };
	rankedById: ReadonlyMap<number, RankedItem>;
};

type ThresholdStatus = {
	piecesWornBefore: number;
	piecesAfterSwap: number;
	nextThresholdBeforeSwap: SetThreshold | null;
	crossesThreshold: boolean;
	nextThreshold: SetThreshold | null;
};

type SetRow = ThresholdStatus & {
	itemId: number;
	setId: number;
	bonusesForSet: readonly SetBonusValue[];
	slotIndex: number | undefined;
};

type FutureBonuses = NonNullable<SetContext['futureBonuses']>;

export function applySetContext(args: SetContextArgs): void {
	const { ranked, setBonuses, equipment, measured, setIdsNotValued } = args;
	const wornCounts = setCounts(equipment);
	const bonusesBySet = new Map<number, SetBonusValue[]>();
	for (const b of setBonuses) {
		const list = bonusesBySet.get(b.setId) ?? [];
		list.push(b);
		bonusesBySet.set(b.setId, list);
	}
	for (const setId of setIdsNotValued) {
		if (!bonusesBySet.has(setId)) bonusesBySet.set(setId, []);
	}
	const run: SetContextRun = {
		equipment,
		brokenBonusDpsByKey: args.brokenBonusDpsByKey,
		firstSlotIndexByItemId: args.firstSlotIndexByItemId,
		ownDeltasByItemId: args.ownDeltasByItemId,
		countsAsBreak: args.countsAsBreak ?? isBonusImplemented,
		measured,
		rankedById: new Map(ranked.map(r => [r.itemId, r])),
	};

	for (const item of ranked) {
		const setId = getItem(item.itemId)?.setId;
		if (setId == null) continue;
		const bonusesForSet = bonusesBySet.get(setId);
		if (!bonusesForSet) continue;

		const status = thresholdStatus(item, setId, bonusesForSet, wornCounts.get(setId) ?? 0, measured);
		const row: SetRow = { itemId: item.itemId, setId, bonusesForSet, slotIndex: run.firstSlotIndexByItemId.get(item.itemId), ...status };
		const singleBreaks = ownBreaksFor(run, row);
		const ownBreakKeys = new Set((singleBreaks ?? []).map(bonusKey));
		const futureBonuses = futureBonusesFor(run, row, ownBreakKeys);
		const bonuses = bonusesWithItem(item.itemId, bonusesForSet);
		item.setContext = {
			setId,
			setName: bonusesForSet[0]?.setName ?? setNameOf(equipment, setId, [item.itemId]),
			piecesWornBefore: status.piecesWornBefore,
			piecesAfterSwap: status.piecesAfterSwap,
			nextThreshold: status.nextThreshold,
			crossesThreshold: status.crossesThreshold,
			...(measured ? { usesBonusGear: true as const } : {}),
			...(singleBreaks ? { singleBreaks } : {}),
			...(futureBonuses.length > 0 ? { futureBonuses } : {}),
			...commitFieldsFor(run, row, ownBreakKeys),
			...(bonuses ? { packages: bonuses } : {}),
		};
	}
}

function thresholdStatus(
	item: RankedItem,
	setId: number,
	bonusesForSet: readonly SetBonusValue[],
	piecesWornBefore: number,
	measured: SetContextRun['measured'],
): ThresholdStatus {
	const piecesAfterSwap = item.owned ? piecesWornBefore : piecesWornBefore + 1;
	const crossingCleared = measured?.crossingChecks.some(g => g.setId === setId && g.count === piecesWornBefore + 1 && g.cleared) ?? false;
	const nextThresholdBeforeSwap = measured
		? crossingCleared
			? piecesWornBefore + 1
			: nextClearedThreshold(bonusesForSet, piecesWornBefore)
		: nextImplementedThreshold(setId, piecesWornBefore);
	const crossesThreshold = measured
		? !item.owned && piecesAfterSwap === piecesWornBefore + 1 && crossingCleared
		: nextThresholdBeforeSwap !== null && piecesAfterSwap >= nextThresholdBeforeSwap;
	const nextThreshold = measured ? nextClearedThreshold(bonusesForSet, piecesAfterSwap) : nextImplementedThreshold(setId, piecesAfterSwap);
	return { piecesWornBefore, piecesAfterSwap, nextThresholdBeforeSwap, crossesThreshold, nextThreshold };
}

function ownBreaksFor(run: SetContextRun, row: SetRow): SetContext['singleBreaks'] {
	if (row.slotIndex === undefined) return undefined;
	const ownBreaks = brokenSetBonuses(run.equipment, [{ itemId: row.itemId, slotIndex: row.slotIndex }], row.setId, run.countsAsBreak);
	return ownBreaks.length > 0 ? ownBreaks.map(brk => brokenBonusWithDps(brk, run.brokenBonusDpsByKey)) : undefined;
}

function pathPieceGain(run: SetContextRun, row: SetRow, p: PlacedItem): number | undefined {
	const ownDelta = run.ownDeltasByItemId.get(p.itemId)?.deltaDps;
	if (ownDelta === undefined) return undefined;
	let gain = ownDelta;
	for (const brk of brokenSetBonuses(run.equipment, [p], row.setId, run.countsAsBreak)) {
		const dps = run.brokenBonusDpsByKey.get(bonusKey(brk));
		if (dps === undefined) return undefined;
		gain += dps;
	}
	const countAfterPieceSwap = run.rankedById.get(p.itemId)?.owned ? row.piecesWornBefore : row.piecesWornBefore + 1;
	if (row.nextThresholdBeforeSwap !== null && countAfterPieceSwap >= row.nextThresholdBeforeSwap) {
		const crossedBonusInOwnDelta = row.bonusesForSet.find(b => b.selfConfound?.threshold === row.nextThresholdBeforeSwap)?.selfConfound?.dps;
		if (crossedBonusInOwnDelta === undefined) return undefined;
		gain -= crossedBonusInOwnDelta;
	}
	return gain;
}

function futureBonusesFor(run: SetContextRun, row: SetRow, ownBreakKeys: ReadonlySet<string>): FutureBonuses {
	const { itemId, setId, bonusesForSet, slotIndex, piecesWornBefore, piecesAfterSwap } = row;
	const advancesPieceCount = piecesAfterSwap > piecesWornBefore;
	const futureThresholds = run.measured
		? bonusesForSet
				.filter(b => advancesPieceCount && b.threshold > piecesAfterSwap && (b.packageItemIds.length > 0 || b.belowNoise === true))
				.map(b => b.threshold)
				.sort((a, b) => a - b)
		: [...SET_THRESHOLDS].filter(t => advancesPieceCount && t > piecesAfterSwap && isBonusImplemented(setId, t));
	return futureThresholds.map(t => {
		const bonus = bonusesForSet.find(b => b.threshold === t);
		const net = bonus?.bonusDpsNet;
		const path =
			bonus && addedPiecesWereSimmed(bonus) && bonus.packageItemIds.length > 0 && slotIndex !== undefined
				? pathToThreshold(itemId, slotIndex, bonus, run.firstSlotIndexByItemId, run.ownDeltasByItemId)
				: undefined;
		const pathBreaks = path ? brokenSetBonuses(run.equipment, path, setId, run.countsAsBreak).filter(brk => !ownBreakKeys.has(bonusKey(brk))) : [];
		const pieces = path
			?.filter(p => p.itemId !== itemId)
			.map(p => {
				const dps = pathPieceGain(run, row, p);
				return {
					itemId: p.itemId,
					name: run.rankedById.get(p.itemId)?.name ?? String(p.itemId),
					...(dps !== undefined ? { dps } : {}),
				};
			});
		return {
			threshold: t,
			piecesNeeded: t - piecesWornBefore,
			...(net !== undefined ? { dps: net } : {}),
			...(bonus?.sameGearDps !== undefined && bonus.sameGearSe !== undefined ? { sameGearDps: bonus.sameGearDps, sameGearSe: bonus.sameGearSe } : {}),
			...(bonus?.belowNoise ? { belowNoise: true as const } : {}),
			...(pathBreaks.length > 0 ? { breaks: pathBreaks.map(brk => brokenBonusWithDps(brk, run.brokenBonusDpsByKey)) } : {}),
			...(pieces ? { pieces } : {}),
		};
	});
}

function commitFieldsFor(run: SetContextRun, row: SetRow, ownBreakKeys: ReadonlySet<string>): Pick<SetContext, 'commitBreaks' | 'commitPackageDeltaDps'> {
	const topBonus = topMeasuredBonus(row.bonusesForSet);
	if (!topBonus || row.slotIndex === undefined) return {};
	const topBonusBreaks = topBonusBreaksWithRow(row.itemId, row.setId, row.slotIndex, topBonus, run.firstSlotIndexByItemId, run.equipment, run.countsAsBreak);
	const topBonusBreaksBeyondRow = topBonusBreaks.filter(brk => !ownBreakKeys.has(bonusKey(brk)));
	return {
		...(topBonusBreaksBeyondRow.length > 0 ? { commitBreaks: topBonusBreaksBeyondRow.map(brk => brokenBonusWithDps(brk, run.brokenBonusDpsByKey)) } : {}),
		commitPackageDeltaDps: topBonus.packageDeltaDps,
	};
}
