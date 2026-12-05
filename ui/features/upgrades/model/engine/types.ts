export type Region = 'US' | 'EU' | 'KR' | 'TW' | 'CN';

export type CharacterRef = {
	region: Region;
	realm: string;
	name: string;
};

export type SpecId = 'balance' | 'feral' | 'hunter' | 'mage' | 'ret' | 'shadow' | 'rogue' | 'ele' | 'enh' | 'warlock' | 'warrior';

export type DetectedSpecId = SpecId | 'feral-tank';

export type ContentPhase = 1 | 2 | 3 | 4 | 5;

export type FightRef = {
	reportCode: string;
	fightId: number;
};

export type Race =
	| 'RaceHuman'
	| 'RaceDwarf'
	| 'RaceNightElf'
	| 'RaceGnome'
	| 'RaceDraenei'
	| 'RaceOrc'
	| 'RaceUndead'
	| 'RaceTauren'
	| 'RaceTroll'
	| 'RaceBloodElf';
