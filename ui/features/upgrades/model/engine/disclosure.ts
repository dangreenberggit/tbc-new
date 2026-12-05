import type { GemRecolor } from './meta-repair';
import type { SimOrderName } from './slots';
import type { ContentPhase, Race } from './types';

export type StandingAssumptionId = 'race' | 'talents-apl-buffs-consumes-encounter' | 'professions-excluded' | 'weapon-imbue-omitted';

export type StandingAssumption = {
	id: StandingAssumptionId;
	detail: string;
};

export type Assumptions = {
	maxPhase: ContentPhase;
	seeds: number[];
	iterations: number;
	race: Race;
	presetId: string;
	standing: StandingAssumption[];
};

export type RunNote = {
	field: string;
	detail: string;
	slot?: SimOrderName;
	error?: string;
};

export function buildStandingAssumptions(race: Race): StandingAssumption[] {
	return [
		{
			id: 'race',
			detail: `Race assumed ${race} from the pinned preset (not readable from WCL); override via RankInput.race.`,
		},
		{
			id: 'talents-apl-buffs-consumes-encounter',
			detail: 'Talents, APL, raid buffs, consumes, and encounter come from the pinned preset/skeleton — not from the log.',
		},
		{
			id: 'professions-excluded',
			detail: 'Profession-locked gems and items are excluded; professions are not modelled from combatant info.',
		},
		{
			id: 'weapon-imbue-omitted',
			detail: "WCL temporaryEnchant (effect id) is omitted: no effectId→itemId imbue table in db.json. Any mhImbueId pinned by the skeleton is carried unchanged into every candidate — including weapon candidates of the other stone family and off-hand items — so a weapon-slot delta is measured under the baseline's imbue rather than the candidate's.",
		},
	];
}

export function notesFromMetaRepair(recolors: readonly GemRecolor[]): RunNote[] {
	if (recolors.length === 0) return [];
	return [
		{
			field: 'Meta gem',
			detail:
				`Your meta gem was not active, so the ranking swapped ${
					recolors.length === 1 ? '1 gem' : `${recolors.length} gems`
				} in its own copy of your gear to turn it on; your gear itself was not changed.\n` +
				`swaps: ${recolors.map(s => `gem ${s.from} -> gem ${s.to} on item ${s.itemId}`).join(', ')}`,
		},
	];
}
