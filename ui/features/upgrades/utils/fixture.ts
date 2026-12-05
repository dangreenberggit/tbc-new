import type { Spec } from '@generated/proto/common';
import { EquipmentSpec } from '@generated/proto/common';
import type { JsonObject } from '@protobuf-ts/runtime';
import type { IndividualSimHost } from '@sim/sim_host';

import type { Ranking } from '../model/engine/rank';
import type { SpecId } from '../model/engine/types';
import { specIdFor } from '../model/run';
import { isRecord } from './is_record';

export const FIXTURE_SCHEMA_VERSION = 1;

export type TabFixture = {
	schemaVersion: typeof FIXTURE_SCHEMA_VERSION;
	forkSha: string;
	spec: SpecId;
	phase: number;
	preset?: string;
	gearUrl?: string;
	gear: JsonObject;
	recordedAt: string;
	iterations: number;
	ranking: Ranking;
};

export type FixtureLoadResult = { ok: true; rows: number } | { ok: false; reason: string; detail?: string };

export const FIXTURE_NOT_JSON = 'not_json';

export type FixtureRecording = { ranking: Ranking; spec: SpecId | undefined; phase: number; gear: unknown };

declare global {
	interface Window {
		__upgradesFixture?: (payload: unknown) => Promise<FixtureLoadResult>;
		__upgradesRecording?: () => FixtureRecording | null;
	}
}

function fixtureProblem(payload: unknown): string | undefined {
	if (!isRecord(payload)) return 'not an object';
	if (payload.schemaVersion !== FIXTURE_SCHEMA_VERSION) return `schemaVersion ${String(payload.schemaVersion)} is not ${FIXTURE_SCHEMA_VERSION}`;
	for (const key of ['forkSha', 'spec', 'recordedAt'] as const) {
		if (typeof payload[key] !== 'string' || payload[key] === '') return `${key} missing`;
	}
	if (!Number.isInteger(payload.phase)) return 'phase missing';
	if (typeof payload.iterations !== 'number') return 'iterations missing';
	if (!isRecord(payload.gear)) return 'gear missing';
	if (!isRecord(payload.ranking) || !Array.isArray(payload.ranking.items)) return 'ranking missing';
	return undefined;
}

const isTabFixture = (payload: unknown): payload is TabFixture => fixtureProblem(payload) === undefined;

export function validateFixture(payload: unknown): { ok: true; fixture: TabFixture } | { ok: false; reason: string } {
	if (isTabFixture(payload)) return { ok: true, fixture: payload };
	return { ok: false, reason: fixtureProblem(payload) ?? 'not a fixture' };
}

const letPhaseAndGearListenersRun = () => new Promise(resolve => setTimeout(resolve, 0));

export async function loadFixture(host: IndividualSimHost<Spec>, payload: unknown, show: (ranking: Ranking) => void): Promise<FixtureLoadResult> {
	const checked = validateFixture(payload);
	if (!checked.ok) {
		console.error(`[upgrades] fixture rejected: ${checked.reason}`);
		return checked;
	}
	const { fixture } = checked;
	const pageSpec = specIdFor(host.player.getSpec());
	if (fixture.spec !== pageSpec) {
		return { ok: false, reason: 'spec', detail: `fixture is ${fixture.spec}, page is ${pageSpec ?? 'unranked'}` };
	}
	await host.sim.waitForInit();
	host.sim.setPhase(fixture.phase);
	host.player.setGear(host.sim.db.lookupEquipmentSpec(EquipmentSpec.fromJson(fixture.gear, { ignoreUnknownFields: true })));
	await letPhaseAndGearListenersRun();
	show(fixture.ranking);
	return { ok: true, rows: fixture.ranking.items.length };
}

export const fixtureUrl = (name: string): string => `/tbc/tab-fixtures/${encodeURIComponent(name)}.json`;

export async function fetchFixture(name: string): Promise<TabFixture> {
	const response = await fetch(fixtureUrl(name));
	if (!response.ok) throw new Error(`no fixture named ${name} (HTTP ${response.status})`);
	const checked = validateFixture(await response.json());
	if (!checked.ok) throw new Error(`fixture ${name} rejected: ${checked.reason}`);
	return checked.fixture;
}

export const recordingOf = (host: IndividualSimHost<Spec>, ranking: Ranking | undefined): FixtureRecording | null =>
	ranking
		? {
				ranking,
				spec: specIdFor(host.player.getSpec()),
				phase: host.sim.getPhase(),
				gear: EquipmentSpec.toJson(host.player.getGear().asSpec()),
			}
		: null;
