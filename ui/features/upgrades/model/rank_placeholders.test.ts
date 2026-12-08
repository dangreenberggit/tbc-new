import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { UIDatabase } from '@generated/proto/ui';
import { describe, expect, it, vi } from 'vitest';

import { characterFightKey, fightGearKey, RecordedGearSource } from '../testing/recorded_gear_source';
import { specEpWeights, specWeightRecords } from '../testing/spec_ep_weights';
import type { PoolEntry } from './engine/pool';
import { simSlotsForPoolSlot } from './engine/pool';
import { rankUpgrades } from './engine/rank';
import type { FightSummary, LoggedGear } from './engine/seams/gear-source';
import type { PlayerStatsObservation, RaidSimRequest, SimObservation, SimRunner } from './engine/seams/sim-runner';
import { MemoryStore } from './engine/seams/store';
import { SIM_ORDER } from './engine/slots';
import { itemEpFor } from './item_ep';

vi.mock('@sim/proto/database', async importOriginal => {
	const actual = await importOriginal<typeof import('@sim/proto/database')>();
	const { UIDatabase } = await import('@generated/proto/ui');
	const dbPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../assets/database/db.json');
	const proto = UIDatabase.fromJson(JSON.parse(readFileSync(dbPath, 'utf8')), { ignoreUnknownFields: true });
	const db = new (actual.Database as unknown as new (proto: UIDatabase) => unknown)(proto);
	return { ...actual, Database: { getSync: () => db } };
});

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const GEAR = JSON.parse(readFileSync(path.join(REPO_ROOT, 'ui/specs/mage/dps/gear_sets/p3ArcaneSword.gear.json'), 'utf8')) as {
	items: Array<{ id?: number; enchant?: number; gems?: number[] }>;
};
const WORN = { 29305: 'finger1', 32527: 'finger2', 30720: 'trinket1', 29370: 'trinket2' } as const;

const ref = { region: 'US' as const, realm: 'synthetic', name: 'syn-mage' };
const summary: FightSummary = { reportCode: 'synthetic-mage', fightId: 1, encounterName: 'Synthetic mage', route: 'ranked', confidence: 1 };
const logged: LoggedGear = {
	items: GEAR.items.map((item, i) => ({
		id: item.id ?? 0,
		slot: SIM_ORDER[i]!,
		gems: item.gems ?? [],
		...(item.enchant ? { enchant: item.enchant } : {}),
	})),
	talentPointsByTree: [51, 0, 0],
	provenance: { reportCode: summary.reportCode, fightId: summary.fightId, sourceID: -1 },
};

const skeleton = {
	raid: {
		parties: [{ players: [{ name: 'synthetic', class: 'ClassMage', talentsString: '0-0-0', equipment: { items: GEAR.items.map(i => ({ ...i })) } }] }],
	},
	encounter: { duration: 180, targets: [{ level: 73 }] },
} as unknown as RaidSimRequest;

class SyntheticSimRunner implements SimRunner {
	calls = 0;
	constructor(private readonly onRun: (calls: number) => void) {}
	async version(): Promise<string> {
		return 'synthetic-1';
	}
	async run(req: RaidSimRequest): Promise<SimObservation> {
		this.calls++;
		this.onRun(this.calls);
		const items =
			(req as { raid?: { parties?: Array<{ players?: Array<{ equipment?: { items?: Array<{ id?: number }> } }> }> } }).raid?.parties?.[0]?.players?.[0]
				?.equipment?.items ?? [];
		const acc = items.reduce((sum, item, i) => sum + ((item?.id ?? 0) % 977) * (i + 1), 0);
		return { dps: 1000 + (acc % 5000) / 10, stdev: 1.5, iterationsDone: 3000, simVersion: 'synthetic-1', spellDamageBySchool: { 64: 1 } };
	}
	async computeStats(): Promise<PlayerStatsObservation> {
		return { stats: [], pseudoStats: new Array<number>(25).fill(0) };
	}
}

const entry = (itemId: number, slot: 'finger' | 'trinket'): PoolEntry => ({
	itemId,
	name: `item ${itemId}`,
	slot,
	phase: 3,
	source: { kind: 'raid', zone: 'Black Temple' },
});

describe('rankUpgrades: Stop placeholders for rings and trinkets', () => {
	it('name the slot the item is worn in, as its simmed row would', async () => {
		const controller = new AbortController();
		const ranking = await rankUpgrades(
			{ spec: 'mage', character: ref, maxPhase: 3 },
			{
				gear: new RecordedGearSource({
					fights: new Map([[characterFightKey(ref, 'mage'), [summary]]]),
					gear: new Map([[fightGearKey(summary), logged]]),
				}),
				sim: new SyntheticSimRunner(calls => {
					if (calls === 2) controller.abort();
				}),
				store: new MemoryStore(),
				clock: () => new Date('2026-10-20T00:00:00Z'),
				raidSimSkeleton: skeleton,
				epWeights: specWeightRecords('mage').weights,
				epPseudoWeights: specWeightRecords('mage').pseudoWeights,
				itemEp: itemEpFor(specEpWeights('mage')),
				pool: [
					entry(29305, 'finger'),
					entry(32527, 'finger'),
					entry(30720, 'trinket'),
					entry(29370, 'trinket'),
					{ ...entry(32349, 'finger'), slot: 'neck' },
				],
				concurrency: 1,
				signal: controller.signal,
			},
		);

		expect(ranking.complete).toBe(false);
		const rows = Object.keys(WORN).map(id => ranking.items.find(i => i.itemId === Number(id))!);
		expect(rows.map(row => row.simmed)).toEqual([false, false, false, false]);
		const named = Object.fromEntries(rows.map(row => [row.itemId, row.slotChoice ?? simSlotsForPoolSlot(row.slot)[0]]));
		expect(named).toEqual(WORN);
	});
});
