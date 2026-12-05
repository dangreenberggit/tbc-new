import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import { HANDS_SLOT, LEGS_SLOT, THUNDERHEART } from '../../testing/set_bonus_scenario';
import type { PoolEntry } from './pool';
import { isBonusImplemented, netInflation, selectAddedPieces, SET_THRESHOLDS } from './set-value';
import { SIM_ORDER } from './slots';

vi.mock('@sim/proto/database', importOriginal => import('../../testing/database_mock').then(m => m.withTestDatabase(importOriginal)));

const DB_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../assets/database/db.json');

describe('netInflation', () => {
	it("adds back a break only the 2pc package's end state has", () => {
		const pieces = 500;
		const bonus2 = 30;
		const bonus4 = 60;
		const broken = 40;
		const pkgDelta = pieces + bonus2 + bonus4;
		const singles = pieces;
		const raw2pc = bonus2 - broken;
		const raw = pkgDelta - singles - raw2pc;
		const inflation = netInflation([
			{
				piecesBreakingAlone: 0,
				twoPcPiecesBreakingAlone: 0,
				allPiecesBreak: 0,
				allTwoPcPiecesBreak: 1,
				brokenBonusDps: broken,
			},
		]);
		expect(raw - inflation).toBe(bonus4);
	});

	const broken = 40;

	it('takes back a break the whole package has but no single piece has', () => {
		const pkgDelta = 500 + 30 - broken;
		const singles = 500;
		const raw = pkgDelta - singles;
		const inflation = netInflation([
			{ piecesBreakingAlone: 0, twoPcPiecesBreakingAlone: 0, allPiecesBreak: 1, allTwoPcPiecesBreak: 0, brokenBonusDps: broken },
		]);
		expect(raw - inflation).toBe(30);
	});

	it('adds back the break each piece has alone', () => {
		const pkgDelta = 500 + 30 - broken;
		const singles = 500 - 2 * broken;
		const raw = pkgDelta - singles;
		const inflation = netInflation([
			{ piecesBreakingAlone: 2, twoPcPiecesBreakingAlone: 0, allPiecesBreak: 1, allTwoPcPiecesBreak: 0, brokenBonusDps: broken },
		]);
		expect(raw - inflation).toBe(30);
	});

	it("takes back the break a 2pc piece has alone, which the 4pc's raw 2pc already paid", () => {
		const pkgDelta4 = 500 + 30 + 60 - broken;
		const singles4 = 500 - 2 * broken;
		const raw2pc = 250 + 30 - broken - (250 - broken);
		const raw = pkgDelta4 - singles4 - raw2pc;
		const inflation = netInflation([
			{ piecesBreakingAlone: 2, twoPcPiecesBreakingAlone: 1, allPiecesBreak: 1, allTwoPcPiecesBreak: 1, brokenBonusDps: broken },
		]);
		expect(raw - inflation).toBe(60);
	});
});

describe('selectAddedPieces', () => {
	const entry = ([itemId, slot]: readonly [number, PoolEntry['slot']]): PoolEntry => ({
		itemId,
		name: String(itemId),
		slot,
		phase: 1,
		source: { kind: 'unknown' },
	});
	const slotOf = new Map<number, number>([
		[THUNDERHEART.hands, HANDS_SLOT],
		[THUNDERHEART.legs, LEGS_SLOT],
		[THUNDERHEART.chest, SIM_ORDER.indexOf('chest')],
	]);

	it('adds no piece to a slot that already holds a worn piece of the set, even its best gain', () => {
		const equipment = SIM_ORDER.map((_, i) => ({ id: i === HANDS_SLOT ? THUNDERHEART.hands : 0, gems: [] }));
		const ownDeltas = [THUNDERHEART.hands, THUNDERHEART.legs, THUNDERHEART.chest].map((itemId, i) => ({
			itemId,
			slotIndex: slotOf.get(itemId)!,
			deltaDps: [30, 20, 10][i]!,
			se: 0,
		}));
		const pool = (
			[
				[THUNDERHEART.hands, 'hands'],
				[THUNDERHEART.legs, 'legs'],
				[THUNDERHEART.chest, 'chest'],
			] as const
		).map(entry);
		const result = selectAddedPieces(676, 2, equipment, pool, ownDeltas, e => slotOf.get(e.itemId));
		expect(result).toEqual({ ok: true, piecesWorn: 1, addedPieces: [{ itemId: THUNDERHEART.legs, slotIndex: LEGS_SLOT }] });
		expect(selectAddedPieces(676, 4, equipment, pool, ownDeltas, e => slotOf.get(e.itemId))).toEqual({ ok: false, reason: 'insufficient-pieces' });
	});
});

describe('isBonusImplemented', () => {
	it('no member of a set with an implemented bonus is a ring or trinket', () => {
		const db = JSON.parse(readFileSync(DB_PATH, 'utf8')) as {
			items: Array<{ id: number; type: number; setId?: number }>;
		};
		const implemented = new Set(
			db.items.map(i => i.setId).filter((setId): setId is number => setId !== undefined && SET_THRESHOLDS.some(t => isBonusImplemented(setId, t))),
		);
		expect(implemented.size).toBeGreaterThan(0);
		const twoSlot = db.items.filter(i => i.setId !== undefined && implemented.has(i.setId) && (i.type === 11 || i.type === 12));
		expect(twoSlot).toEqual([]);
	});
});
