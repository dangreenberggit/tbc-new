import { describe, expect, it, vi } from 'vitest';

import {
	brk,
	expectNear,
	FLOOR,
	MALORNE,
	MALORNE_2PC_BONUS,
	MALORNE_GEMS_META_ACTIVE,
	near,
	NEUTRAL,
	runScenario,
	TH_POOL,
	thRow,
	THUNDERHEART,
	THUNDERHEART_2PC_BONUS,
	THUNDERHEART_4PC_BONUS,
	wornGear,
} from '../testing/set_bonus_scenario';
import { rankableSetPotential } from './engine/set-potential';

vi.mock('@sim/proto/database', importOriginal => import('../testing/database_mock').then(m => m.withTestDatabase(importOriginal)));

describe('set-bonus net value', () => {
	it('worn 0, no other set — bonusDpsNet = raw b2/b4, no B sims', async () => {
		const { ranking } = await runScenario({
			worn: wornGear({}),
			pool: TH_POOL,
			measureSetBonuses: true,
		});
		const bonuses = ranking.setBonuses ?? [];
		const b2 = bonuses.find(b => b.setId === 676 && b.threshold === 2);
		const b4 = bonuses.find(b => b.setId === 676 && b.threshold === 4);
		expect(b2?.bonusDps).toBeDefined();
		expectNear(b2!.bonusDps!, THUNDERHEART_2PC_BONUS);
		expectNear(b2!.bonusDpsNet!, THUNDERHEART_2PC_BONUS);
		expectNear(b4!.bonusDpsNet!, THUNDERHEART_4PC_BONUS);
		expect(ranking.brokenSetValues ?? []).toHaveLength(0);
		const row = thRow(ranking, THUNDERHEART.hands);
		const fut = row.setContext?.futureBonuses ?? [];
		const f2 = fut.find(f => f.threshold === 2);
		const f4 = fut.find(f => f.threshold === 4);
		expectNear(f2!.dps!, THUNDERHEART_2PC_BONUS);
		expectNear(f4!.dps!, THUNDERHEART_4PC_BONUS);
	});

	it('Malorne 2pc worn in two Thunderheart slots — one B sim, nets exact', async () => {
		const { ranking } = await runScenario({
			worn: wornGear({ hands: MALORNE.hands, legs: MALORNE.legs }),
			pool: [...TH_POOL, { itemId: NEUTRAL.hands[0], slot: 'hands' }, { itemId: NEUTRAL.legs[0], slot: 'legs' }],
			measureSetBonuses: true,
		});
		const bsv = ranking.brokenSetValues ?? [];
		const mal = bsv.filter(b => b.setId === 640 && b.threshold === 2);
		expect(mal).toHaveLength(1);
		expect(mal[0]!.dps).toBeDefined();
		expectNear(mal[0]!.dps!, MALORNE_2PC_BONUS, 0.5);
		const bonuses = ranking.setBonuses ?? [];
		const th2 = bonuses.find(b => b.setId === 676 && b.threshold === 2);
		const th4 = bonuses.find(b => b.setId === 676 && b.threshold === 4);
		expectNear(th2!.bonusDpsNet!, THUNDERHEART_2PC_BONUS, 0.5);
		expectNear(th4!.bonusDpsNet!, THUNDERHEART_4PC_BONUS, 0.5);
		for (const row of ranking.items.filter(i => i.setContext?.setId === 676)) {
			const single = row.setContext?.singleBreaks ?? [];
			const commit = row.setContext?.commitBreaks ?? [];
			const hasMalorne = [...single, ...commit].some(b => b.setId === 640 && near(b.dps ?? -1, MALORNE_2PC_BONUS, 0.5));
			expect(hasMalorne).toBe(true);
		}
	});

	it('worn 1/2/3 futures shrink; worn 3 has none', async () => {
		const worn1 = await runScenario({
			worn: wornGear({ hands: THUNDERHEART.hands }),
			pool: TH_POOL.filter(p => p.slot !== 'hands'),
			measureSetBonuses: true,
		});
		const row1 = worn1.ranking.items.find(i => i.setContext?.setId === 676);
		expect(row1?.setContext?.piecesWornBefore).toBe(1);
		const fut1 = row1?.setContext?.futureBonuses ?? [];
		expect(fut1.map(f => [f.threshold, f.belowNoise ?? false])).toEqual([
			[3, true],
			[4, false],
			[5, true],
		]);
		expect(fut1.find(f => f.threshold === 4)?.piecesNeeded).toBe(3);

		const worn3 = await runScenario({
			worn: wornGear({
				hands: THUNDERHEART.hands,
				legs: THUNDERHEART.legs,
				chest: THUNDERHEART.chest,
			}),
			pool: [{ itemId: THUNDERHEART.shoulder, slot: 'shoulder' }],
			measureSetBonuses: true,
		});
		const row3 = worn3.ranking.items.find(i => i.setContext?.setId === 676);
		expect(row3?.setContext?.piecesWornBefore).toBe(3);
		expect(row3?.setContext?.futureBonuses ?? []).toHaveLength(0);
		expect(row3?.setContext?.crossesThreshold).toBe(true);
	});

	it('a worn Malorne 2pc that a package takes from three pieces to one is valued at its model bonus', async () => {
		const { ranking } = await runScenario({
			worn: wornGear(
				{
					hands: MALORNE.hands,
					legs: MALORNE.legs,
					chest: MALORNE.chest,
				},
				MALORNE_GEMS_META_ACTIVE,
			),
			pool: [...TH_POOL, { itemId: NEUTRAL.hands[0], slot: 'hands' }, { itemId: NEUTRAL.legs[0], slot: 'legs' }],
			measureSetBonuses: true,
		});
		const bsv = (ranking.brokenSetValues ?? []).filter(b => b.setId === 640 && b.threshold === 2);
		expect(bsv).toHaveLength(1);
		expectNear(bsv[0]!.dps!, MALORNE_2PC_BONUS, 0.5);
	});

	it('no neutral replacement is needed — the ladder measures B on the worn gear', async () => {
		const { ranking } = await runScenario({
			worn: wornGear({ hands: MALORNE.hands, legs: MALORNE.legs }),
			pool: TH_POOL,
			measureSetBonuses: true,
		});
		const bsv = (ranking.brokenSetValues ?? []).find(b => b.setId === 640 && b.threshold === 2);
		expect(bsv?.unmeasured).toBeUndefined();
		expectNear(bsv!.dps!, MALORNE_2PC_BONUS, 0.5);
		const th4 = (ranking.setBonuses ?? []).find(b => b.setId === 676 && b.threshold === 4);
		expectNear(th4!.bonusDpsNet!, THUNDERHEART_4PC_BONUS, 0.5);
		const hands = thRow(ranking, THUNDERHEART.hands);
		expect((hands.setContext?.singleBreaks ?? []).map(brk)).toEqual([{ setId: 640, threshold: 2, dps: 40 }]);
		expectNear(hands.deltaDps, 60, 0.5);
		expectNear(rankableSetPotential(hands, FLOOR), 430, 0.5);
	});

	it('flag absent — no brokenSetValues; the flag adds only the ladder, check and bonus-gear sims', async () => {
		const worn = wornGear({ hands: MALORNE.hands, legs: MALORNE.legs });
		const pool = [...TH_POOL, { itemId: NEUTRAL.hands[0], slot: 'hands' as const }, { itemId: NEUTRAL.legs[0], slot: 'legs' as const }];
		const off = await runScenario({ worn, pool });
		const on = await runScenario({ worn, pool, measureSetBonuses: true });
		expect(off.ranking.brokenSetValues ?? []).toHaveLength(0);
		expect(on.runCount).toBeGreaterThan(off.runCount);
		const bCount = (on.ranking.brokenSetValues ?? []).filter(b => b.dps !== undefined).length;
		expect(bCount).toBe(1);
		expect(on.runCount - off.runCount).toBe(2 + 6 + 5 + 1);
	});
});
