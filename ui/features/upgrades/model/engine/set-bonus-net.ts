import { getItem } from './items';
import type { SetBonusValue } from './rank-types';
import { bonusKey, type BrokenSetBonus, brokenSetBonuses, type CountsAsBreak, type InflationTerm, netInflation } from './set-value';
import type { SimItemSpec } from './slots';

export function applyNetCorrection(
	results: readonly SetBonusValue[],
	equipment: readonly SimItemSpec[],
	firstSlotIndexByItemId: ReadonlyMap<number, number>,
	countsAsBreak: CountsAsBreak,
	brokenBonusDpsByKey: ReadonlyMap<string, number | undefined>,
): void {
	const memberOwnBreaks = (bonus: SetBonusValue): BrokenSetBonus[] =>
		bonus.packageItemIds.flatMap(itemId => {
			const slotIndex = firstSlotIndexByItemId.get(itemId);
			const memberSetId = getItem(itemId)?.setId;
			if (slotIndex === undefined || memberSetId == null) return [];
			return brokenSetBonuses(equipment, [{ itemId, slotIndex }], memberSetId, countsAsBreak);
		});
	for (const b of results) {
		if (b.bonusDps === undefined) continue;
		if (b.selfConfound !== undefined && b.selfConfound.dps === undefined) {
			continue;
		}
		const twoPiece =
			b.threshold === 4
				? results.find(r => r.setId === b.setId && r.threshold === 2 && r.unmeasured === undefined && r.bonusDps !== undefined)
				: undefined;
		const breaksToCorrect = new Map<string, BrokenSetBonus>();
		for (const brk of [...(b.breaks ?? []), ...(twoPiece?.breaks ?? []), ...memberOwnBreaks(b), ...(twoPiece ? memberOwnBreaks(twoPiece) : [])]) {
			breaksToCorrect.set(bonusKey(brk), brk);
		}
		const brokenByAllPieces = new Set((b.breaks ?? []).map(bonusKey));
		const brokenByAllTwoPcPieces = new Set((twoPiece?.breaks ?? []).map(bonusKey));
		const terms: InflationTerm[] = [];
		let allMeasured = true;
		for (const [key, brk] of breaksToCorrect) {
			const brokenBonusDps = brokenBonusDpsByKey.get(key);
			if (brokenBonusDps === undefined) {
				allMeasured = false;
				break;
			}
			terms.push({
				piecesBreakingAlone: countPiecesBreakingAlone(b, brk, equipment, firstSlotIndexByItemId, countsAsBreak),
				twoPcPiecesBreakingAlone: twoPiece ? countPiecesBreakingAlone(twoPiece, brk, equipment, firstSlotIndexByItemId, countsAsBreak) : 0,
				allPiecesBreak: brokenByAllPieces.has(key) ? 1 : 0,
				allTwoPcPiecesBreak: brokenByAllTwoPcPieces.has(key) ? 1 : 0,
				brokenBonusDps,
			});
		}
		if (allMeasured) b.bonusDpsNet = b.bonusDps - netInflation(terms);
	}
}

export function countPiecesBreakingAlone(
	bonus: SetBonusValue,
	target: Pick<BrokenSetBonus, 'setId' | 'threshold'>,
	equipment: readonly SimItemSpec[],
	firstSlotIndexByItemId: ReadonlyMap<number, number>,
	countsAsBreak: CountsAsBreak,
): number {
	let k = 0;
	for (const itemId of bonus.packageItemIds) {
		const slotIndex = firstSlotIndexByItemId.get(itemId);
		if (slotIndex === undefined) continue;
		const memberSetId = getItem(itemId)?.setId;
		if (memberSetId == null) continue;
		const breaks = brokenSetBonuses(equipment, [{ itemId, slotIndex }], memberSetId, countsAsBreak);
		if (breaks.some(brk => brk.setId === target.setId && brk.threshold === target.threshold)) {
			k += 1;
		}
	}
	return k;
}
