import { describe, expect, it, vi } from 'vitest';

import {
	bonusOf,
	bsvDps,
	COPY_OFFSET,
	expectNear,
	FLOOR,
	MALORNE,
	MALORNE_4,
	MALORNE_GEMS_META_ACTIVE,
	NEUTRAL,
	runScenario,
	type Scenario,
	type ScenarioRanking,
	SET_KEPT_OFFSET,
	setSkipLines,
	simFailedLine,
	TH_FOUR,
	TH_FOUR_POOL,
	thRow,
	THUNDERHEART,
	wornGear,
	wornSetFailedLine,
} from '../testing/set_bonus_scenario';
import { rankableSetPotential, setBonusSubLine } from './engine/set-potential';

vi.mock('@sim/proto/database', importOriginal => import('../testing/database_mock').then(m => m.withTestDatabase(importOriginal)));

const rungThreeFails: Scenario = {
	worn: wornGear(MALORNE_4, MALORNE_GEMS_META_ACTIVE),
	pool: [
		{ itemId: THUNDERHEART.head, slot: 'head' },
		{ itemId: THUNDERHEART.shoulder, slot: 'shoulder' },
		{ itemId: THUNDERHEART.chest, slot: 'chest' },
		{ itemId: THUNDERHEART.hands, slot: 'hands' },
		{ itemId: NEUTRAL.chest[0], slot: 'chest' },
		{ itemId: NEUTRAL.hands[0], slot: 'hands' },
	],
	measureSetBonuses: true,
	reportsSetBonuses: true,
	failWhen: ids => ids.includes(SET_KEPT_OFFSET + MALORNE.chest) && ids.includes(COPY_OFFSET + MALORNE.hands),
};

const malorneBreakCounts = (r: ScenarioRanking): number[] => {
	const counts = new Set<number>();
	for (const b of r.brokenSetValues ?? []) {
		if (b.setId === 640) counts.add(b.threshold);
	}
	for (const row of r.items) {
		const ctx = row.setContext;
		for (const b of [...(ctx?.singleBreaks ?? []), ...(ctx?.commitBreaks ?? []), ...(ctx?.futureBonuses ?? []).flatMap(f => f.breaks ?? [])]) {
			if (b.setId === 640) counts.add(b.threshold);
		}
	}
	return [...counts].sort((a, b) => a - b);
};

describe('unmeasured set values', () => {
	it('with no break-free pair the worn-1 4pc net stays unset; the bonus-gear rule credits the rows from their bonus gear', async () => {
		const { ranking: r } = await runScenario({
			worn: wornGear(
				{
					hands: THUNDERHEART.hands,
					head: MALORNE.head,
					chest: MALORNE.chest,
				},
				MALORNE_GEMS_META_ACTIVE,
			),
			pool: [
				{ itemId: THUNDERHEART.head, slot: 'head' },
				{ itemId: THUNDERHEART.chest, slot: 'chest' },
				{ itemId: THUNDERHEART.legs, slot: 'legs' },
				{ itemId: NEUTRAL.head[0], slot: 'head' },
				{ itemId: NEUTRAL.chest[0], slot: 'chest' },
			],
			measureSetBonuses: true,
		});
		expectNear(r.baseline.dps, 3140, 0.5);
		const th4 = bonusOf(r, 676, 4);
		expect(th4!.selfConfound).toEqual({ threshold: 2 });
		expectNear(th4!.bonusDps!, 20, 0.5);
		expectNear(bsvDps(r, 640, 2)!, 40, 0.5);
		expect(th4!.bonusDpsNet).toBeUndefined();
		for (const [id, d, credit] of [
			[THUNDERHEART.head, 110, 280],
			[THUNDERHEART.chest, 110, 280],
			[THUNDERHEART.legs, 150, 240],
		] as const) {
			const row = thRow(r, id);
			const future = row.setContext?.futureBonuses ?? [];
			expect(future.map(f => [f.threshold, f.belowNoise ?? false])).toEqual([
				[3, true],
				[4, false],
			]);
			expect(future[1]!.dps).toBeUndefined();
			expect(future[1]!.bonusGearDps).toBeCloseTo(390, 9);
			expect(row.deltaDps).toBeCloseTo(d, 9);
			expect(rankableSetPotential(row, FLOOR)).toBeCloseTo(credit, 9);
			expect(setBonusSubLine(row.setContext, true)).toBe('hover_hint');
		}
	});

	it('a failed count the bonus list names is a break with no value, so no bonus that loses it gets a net', async () => {
		const { ranking: r } = await runScenario(rungThreeFails);
		expect((r.wornSetLadder ?? []).filter(e => e.setId === 640).map(e => [e.count, e.counted])).toEqual([
			[2, true],
			[3, false],
			[4, true],
		]);
		expect(bsvDps(r, 640, 4)).toBeUndefined();
		const th2 = bonusOf(r, 676, 2)!;
		expect(th2.bonusDps).toBeCloseTo(120, 9);
		expect(th2.breaks?.map(b => [b.setId, b.threshold])).toEqual([[640, 4]]);
		expect(th2.bonusDpsNet).toBeUndefined();
		const th4 = bonusOf(r, 676, 4)!;
		expect(th4.bonusDps).toBeCloseTo(180, 9);
		expect(th4.bonusDpsNet).toBeUndefined();
	});

	it('a runner with no bonus list counts every failed count as a break', async () => {
		const { ranking: r } = await runScenario({ ...rungThreeFails, reportsSetBonuses: false });
		expect((r.wornSetLadder ?? []).filter(e => e.setId === 640).map(e => [e.count, e.counted])).toEqual([
			[2, true],
			[3, true],
			[4, true],
		]);
		expect(malorneBreakCounts(r)).toEqual([2, 3, 4]);
	});

	it('a 4pc whose 2pc sim failed keeps its package value but gets no bonus value', async () => {
		const { ranking: r } = await runScenario({
			worn: wornGear({}),
			pool: TH_FOUR_POOL,
			measureSetBonuses: true,
			failWhen: ids => ids.filter(id => (TH_FOUR as readonly number[]).includes(id)).length === 2,
		});
		expect(bonusOf(r, 676, 2)?.unmeasured).toBe('sim-failed');
		expect(setSkipLines(r)).toContainEqual(simFailedLine(2));
		const th4 = bonusOf(r, 676, 4)!;
		expect(th4.packageDeltaDps).toBeCloseTo(530, 9);
		expect(th4.bonusDps).toBeUndefined();
		expect(th4.bonusDpsNet).toBeUndefined();
	});

	it('when the bonus list cannot be read either, no failed count is a break, and lines give both errors', async () => {
		const { ranking: r } = await runScenario({
			...rungThreeFails,
			failSetBonusReadWhen: () => true,
		});
		expect((r.wornSetLadder ?? []).filter(e => e.setId === 640).map(e => [e.count, e.counted])).toEqual([
			[2, true],
			[3, false],
			[4, false],
		]);
		expect(malorneBreakCounts(r)).toEqual([2]);
		expect(setSkipLines(r)).toContainEqual(wornSetFailedLine);
		expect(setSkipLines(r)).toContainEqual({
			field: 'Malorne Harness set',
			detail: "The Malorne Harness set bonuses were not all measured, because the sim could not list the set's bonuses.",
			error: 'the set-bonus read failed on purpose',
		});
	});
});
