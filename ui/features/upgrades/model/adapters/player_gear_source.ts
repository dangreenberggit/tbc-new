import type { Spec } from '@generated/proto/common';
import type { IndividualSimHost } from '@sim/sim_host';

import type { GearSource, LoggedGear, LoggedItem } from '../engine/seams/gear-source';
import { SIM_ORDER } from '../engine/slots';

export function equippedItemIds(player: IndividualSimHost<Spec>['player']): number[] {
	const equipped = player.getGear().getEquippedItems();
	return SIM_ORDER.map((_, i) => equipped[i]?.id ?? 0);
}

export class PlayerGearSource implements GearSource {
	constructor(private readonly simUI: IndividualSimHost<Spec>) {}

	async readGear(): Promise<LoggedGear> {
		const player = this.simUI.player;
		const equipped = player.getGear().getEquippedItems();
		const ids = equippedItemIds(player);

		const items: LoggedItem[] = SIM_ORDER.map((slot, i) => {
			const eq = equipped[i];
			if (!eq) return { id: 0, slot };
			const item: LoggedItem = { id: ids[i]!, slot };
			if (eq.randomSuffix) item.randomSuffix = eq.randomSuffix.id;
			const enchant = eq.enchant;
			if (enchant) item.enchant = enchant.effectId;
			const gemIds = eq.gems.filter((g): g is NonNullable<typeof g> => g != null).map(g => g.id);
			if (gemIds.length > 0) item.gems = gemIds;
			return item;
		});

		return {
			items,
			talentPointsByTree: talentPointsByTree(player.getTalentTreePoints()),
		};
	}
}

function talentPointsByTree(points: number[]): [number, number, number] {
	if (points.length !== 3) {
		throw new Error(`expected 3 talent trees, got ${points.length} from the page's talents string`);
	}
	return [points[0]!, points[1]!, points[2]!];
}
