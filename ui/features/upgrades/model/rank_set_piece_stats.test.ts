import { describe, expect, it, vi } from 'vitest';

import {
	bonusOf,
	bsvDps,
	FLOOR,
	MALORNE,
	runMalorneOverThunderheart2pc,
	sortedIds,
	thRow,
	THUNDERHEART_2PC_BONUS,
	THUNDERHEART_4PC_BONUS,
} from '../testing/set_bonus_scenario';
import { rankableSetPotential, setPotentialTerms } from './engine/set-potential';

vi.mock('@sim/proto/database', importOriginal => import('../testing/database_mock').then(m => m.withTestDatabase(importOriginal)));

describe("other set pieces' own stats", () => {
	it("a package member's ON figure equals the measured package delta", async () => {
		const on = await runMalorneOverThunderheart2pc({
			676: { b2: THUNDERHEART_2PC_BONUS, b4: THUNDERHEART_4PC_BONUS },
			640: { b2: 40, b4: 30 },
		});
		const r = on.ranking;
		const p4 = bonusOf(r, 640, 4);
		expect(sortedIds(p4?.packageItemIds)).toEqual([29096, 29097, 29098, 29100]);
		expect(p4!.packageDeltaDps!).toBeCloseTo(320, 9);
		for (const id of p4!.packageItemIds!) {
			const row = thRow(r, id);
			expect(row.deltaDps + rankableSetPotential(row, FLOOR)).toBeCloseTo(p4!.packageDeltaDps!, 9);
		}
	});

	it("a worn bonus within the noise is not a break; the pieces' own stats still hold it", async () => {
		const on = await runMalorneOverThunderheart2pc({
			676: { b2: 2, b4: THUNDERHEART_4PC_BONUS },
			640: { b2: 40, b4: 30 },
		});
		const r = on.ranking;
		const th2 = (r.wornSetLadder ?? []).find(e => e.setId === 676 && e.count === 2);
		expect(th2?.dps).toBeCloseTo(2, 9);
		expect(th2?.counted).toBe(false);
		expect(bsvDps(r, 676, 2)).toBeUndefined();
		const p4 = bonusOf(r, 640, 4);
		expect(p4!.packageDeltaDps!).toBeCloseTo(368, 9);
		expect(p4!.breaks ?? []).toEqual([]);
		const chest = thRow(r, MALORNE.chest);
		const f4 = (chest.setContext?.futureBonuses ?? []).find(f => f.threshold === 4);
		expect((f4?.pieces ?? []).map(p => p.itemId)).toEqual([MALORNE.head, MALORNE.shoulder, MALORNE.hands]);
		expect(f4?.bonusGearDps).toBeCloseTo(368, 9);
		const res = setPotentialTerms(chest.setContext, FLOOR);
		expect(res.creditedThreshold).toBe(4);
		expect(res.terms.filter(t => t.kind === 'break')).toEqual([]);
		expect(rankableSetPotential(chest, FLOOR)).toBeCloseTo(268, 9);
		expect(chest.deltaDps + rankableSetPotential(chest, FLOOR)).toBeCloseTo(p4!.packageDeltaDps!, 9);
	});
});
