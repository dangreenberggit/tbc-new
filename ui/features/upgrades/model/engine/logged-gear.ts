import type { SocketedItem } from './meta-repair';
import type { LoggedGear } from './seams/gear-source';
import { emptySlot, SIM_ORDER, type SimItemSpec } from './slots';

export function equipmentFromLoggedGear(gear: LoggedGear): SimItemSpec[] {
	const bySlot = new Map<string, SimItemSpec>();
	for (const item of gear.items) {
		if (!item.id) {
			bySlot.set(item.slot, emptySlot());
			continue;
		}
		const spec: SimItemSpec = { id: item.id, gems: [...(item.gems ?? [])] };
		if (item.randomSuffix) spec.randomSuffix = item.randomSuffix;
		if (item.enchant) spec.enchant = item.enchant;
		bySlot.set(item.slot, spec);
	}
	return SIM_ORDER.map(slot => bySlot.get(slot) ?? emptySlot());
}

export function socketedItemsFromLoggedGear(gear: LoggedGear): SocketedItem[] {
	return equipmentFromLoggedGear(gear).map(spec => ({
		itemId: spec.id ?? 0,
		gems: [...spec.gems],
	}));
}
