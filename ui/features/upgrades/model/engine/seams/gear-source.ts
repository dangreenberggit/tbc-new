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
};

export interface GearSource {
	readGear(): Promise<LoggedGear>;
}
