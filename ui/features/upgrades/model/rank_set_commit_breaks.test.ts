import { describe, expect, it, vi } from 'vitest';

import {
	bonusOf,
	brk,
	bsvDps,
	completeRanking,
	expectNear,
	FLOOR,
	fut,
	futB,
	MALORNE,
	NEUTRAL_HANDS_LEGS,
	NORDRASSIL,
	runMalorneOverThunderheart2pc,
	runScenario,
	SET_BONUSES,
	setPool,
	setSkipLines,
	simFailedLine,
	sortedIds,
	TH_HANDS_LEGS,
	TH_POOL,
	thRow,
	THUNDERHEART,
	THUNDERHEART_2PC_BONUS,
	THUNDERHEART_4PC_BONUS,
	withSetValues,
	wornGear,
} from '../testing/set_bonus_scenario';
import { rankableSetPotential, setPotentialCredit } from './engine/set-potential';
import { applyView } from './engine/view';

vi.mock('@sim/proto/database', importOriginal => import('../testing/database_mock').then(m => m.withTestDatabase(importOriginal)));

const TH2_BREAK = { setId: 676, threshold: 2, dps: 50 };

describe('commit breaks per future', () => {
	it('a Malorne head/shoulder/chest row is not charged the Thunderheart 2pc its 2pc does not need', async () => {
		const on = await runMalorneOverThunderheart2pc({
			676: { b2: THUNDERHEART_2PC_BONUS, b4: THUNDERHEART_4PC_BONUS },
			640: { b2: 40, b4: 0 },
		});
		const r = on.ranking;
		expectNear(r.baseline.dps, 3250, 0.5);
		expectNear(bsvDps(r, 676, 2)!, 50, 0.5);
		expect(sortedIds(bonusOf(r, 640, 2)?.packageItemIds)).toEqual([29096, 29098]);
		expect(sortedIds(bonusOf(r, 640, 4)?.packageItemIds)).toEqual([29096, 29097, 29098, 29100]);
		for (const id of [MALORNE.chest, MALORNE.head, MALORNE.shoulder]) {
			const row = thRow(r, id);
			expectNear(row.deltaDps, 100, 0.5);
			expect(row.setContext?.singleBreaks ?? []).toEqual([]);
			expect((row.setContext?.futureBonuses ?? []).map(futB)).toEqual([
				{ threshold: 2, piecesNeeded: 2, dps: 40, breaks: [] },
				{ threshold: 3, piecesNeeded: 3, dps: undefined, breaks: [] },
				{ threshold: 4, piecesNeeded: 4, dps: undefined, breaks: [] },
				{ threshold: 5, piecesNeeded: 5, dps: undefined, breaks: [] },
			]);
			expect(row.setContext?.commitBreaks ?? []).toEqual([]);
			expectNear(rankableSetPotential(row, FLOOR), 140, 0.5);
		}
		for (const id of [MALORNE.hands, MALORNE.legs]) {
			const row = thRow(r, id);
			expectNear(row.deltaDps, -50, 0.5);
			expect((row.setContext?.singleBreaks ?? []).map(brk)).toEqual([TH2_BREAK]);
			expect((row.setContext?.futureBonuses ?? []).map(f => [f.threshold, (f.breaks ?? []).map(brk)])).toEqual([
				[2, [TH2_BREAK]],
				[3, []],
				[4, []],
				[5, []],
			]);
			expectNear(rankableSetPotential(row, FLOOR), 140, 0.5);
		}
		const top3 = applyView(completeRanking(r), { withSetPotential: true })
			.rows.slice(0, 3)
			.map(row => row.itemId);
		expect(sortedIds(top3)).toEqual([29096, 29098, 29100]);
	});

	it('a real 4pc worth less than the break it needs', async () => {
		const on = await runMalorneOverThunderheart2pc({
			676: { b2: THUNDERHEART_2PC_BONUS, b4: THUNDERHEART_4PC_BONUS },
			640: { b2: 40, b4: 30 },
		});
		const chest = thRow(on.ranking, MALORNE.chest);
		expect((chest.setContext?.futureBonuses ?? []).map(futB)).toEqual([
			{ threshold: 2, piecesNeeded: 2, dps: 40, breaks: [] },
			{ threshold: 3, piecesNeeded: 3, dps: undefined, breaks: [] },
			{ threshold: 4, piecesNeeded: 4, dps: 30, breaks: [TH2_BREAK] },
			{ threshold: 5, piecesNeeded: 5, dps: undefined, breaks: [] },
		]);
		const ctx = chest.setContext;
		expectNear(setPotentialCredit(ctx, FLOOR), 220, 0.5);
		expectNear(rankableSetPotential(chest, FLOOR), 220, 0.5);
	});

	it('a Nordrassil row whose only bonus needs the Thunderheart 2pc break gets ON = OFF', async () => {
		const { ranking: r } = await runScenario({
			worn: TH_HANDS_LEGS,
			pool: [...setPool(NORDRASSIL), ...NEUTRAL_HANDS_LEGS],
			itemValue: withSetValues(Object.values(NORDRASSIL)),
			measureSetBonuses: true,
		});
		for (const id of [NORDRASSIL.chest, NORDRASSIL.head, NORDRASSIL.shoulder]) {
			const row = thRow(r, id);
			expectNear(row.deltaDps, 100, 0.5);
			expect((row.setContext?.futureBonuses ?? []).map(futB)).toEqual([
				{ threshold: 2, piecesNeeded: 2, dps: undefined, breaks: [] },
				{ threshold: 3, piecesNeeded: 3, dps: undefined, breaks: [] },
				{ threshold: 4, piecesNeeded: 4, dps: undefined, breaks: [] },
				{ threshold: 5, piecesNeeded: 5, dps: undefined, breaks: [] },
			]);
			expect(row.setContext!.commitPackageDeltaDps).toBeUndefined();
			expect(rankableSetPotential(row, FLOOR)).toBe(0);
		}
	});

	it("a failed worn-1 pair sim leaves the 4pc net unset and shows the sim's error", async () => {
		const thIds: readonly number[] = Object.values(THUNDERHEART);
		const { ranking: r } = await runScenario({
			worn: wornGear({ hands: THUNDERHEART.hands }),
			pool: TH_POOL.filter(p => p.slot !== 'hands'),
			failWhen: ids => ids.filter(id => thIds.includes(id)).length === 3,
		});
		const th4 = bonusOf(r, 676, 4);
		expect(th4!.selfConfound).toEqual({ threshold: 2 });
		expect(th4!.bonusDpsNet).toBeUndefined();
		expect(setSkipLines(r)).toEqual([simFailedLine(2)]);
	});

	it('at worn 1 the 4pc value is recovered with one pair sim', async () => {
		const RUNS_WITHOUT_PAIR_SIM = 6;
		const { ranking: r, runCount } = await runScenario({
			worn: wornGear({ hands: THUNDERHEART.hands }),
			pool: TH_POOL.filter(p => p.slot !== 'hands'),
		});
		expectNear(r.baseline.dps, 3100, 0.5);
		const th4 = bonusOf(r, 676, 4);
		expectNear(th4!.bonusDps!, 80, 0.5);
		expectNear(th4!.bonusDpsNet!, 80, 0.5);
		expect(th4!.selfConfound?.threshold).toBe(2);
		expectNear(th4!.selfConfound?.dps ?? NaN, 50, 0.5);
		const head = thRow(r, THUNDERHEART.head);
		expectNear(head.deltaDps, 150, 0.5);
		expect(head.setContext?.crossesThreshold).toBe(true);
		expect((head.setContext?.futureBonuses ?? []).map(fut)).toEqual([{ threshold: 4, piecesNeeded: 3, dps: 80 }]);
		expectNear(rankableSetPotential(head, FLOOR), 280, 0.5);
		expect(runCount).toBe(RUNS_WITHOUT_PAIR_SIM + 1);
	});

	it('at worn 1 the pair sim recovers the 4pc value whichever piece is worn and whatever the 2pc is worth', async () => {
		const { ranking: r } = await runScenario({
			worn: wornGear({ legs: THUNDERHEART.legs }),
			pool: TH_POOL.filter(p => p.slot !== 'legs'),
			setBonuses: { ...SET_BONUSES, 676: { b2: 30, b4: 90 } },
		});
		const th4 = bonusOf(r, 676, 4);
		expectNear(th4!.bonusDps!, 90, 0.5);
		expectNear(th4!.selfConfound?.dps ?? NaN, 30, 0.5);
	});
});
