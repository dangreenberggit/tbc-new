import type { CharacterRef, FightRef, SpecId } from '../types';

export type FightSummary = {
	reportCode: string;
	fightId: number;
	encounterName: string;
	killedAt?: string;
	route: 'ranked' | 'report-events';
	confidence: number;
	salvationUptime?: number;
};

export type LoggedItem = {
	id: number;
	slot: string;
	randomSuffix?: number;
	enchant?: number;
	gems?: number[];
};

export type LoggedGear = {
	items: LoggedItem[];
	talentPointsByTree: [number, number, number];
	className?: string;
	specIdHint?: number;
	provenance: {
		reportCode: string;
		fightId: number;
		sourceID: number;
	};
};

export interface GearSource {
	findFights(c: CharacterRef, spec: SpecId): Promise<FightSummary[]>;
	readGear(f: FightRef): Promise<LoggedGear>;
}
