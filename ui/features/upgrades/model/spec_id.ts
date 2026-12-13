import { Spec } from '@generated/proto/common';
import type { Player } from '@sim/player/player';

import type { SpecId } from './engine/types';

const SPEC_ID_BY_RANKED_SPEC: Partial<Record<Spec, SpecId>> = {
	[Spec.SpecBalanceDruid]: 'balance',
	[Spec.SpecFeralCatDruid]: 'feral',
	[Spec.SpecHunter]: 'hunter',
	[Spec.SpecMage]: 'mage',
	[Spec.SpecRetributionPaladin]: 'ret',
	[Spec.SpecDpsPriest]: 'shadow',
	[Spec.SpecRogue]: 'rogue',
	[Spec.SpecElementalShaman]: 'ele',
	[Spec.SpecEnhancementShaman]: 'enh',
	[Spec.SpecWarlock]: 'warlock',
	[Spec.SpecDpsWarrior]: 'warrior',
};

export const specIdFor = (spec: Spec): SpecId | undefined => SPEC_ID_BY_RANKED_SPEC[spec];

export const shouldShowUpgradesTab = (player: Player<any>): boolean => specIdFor(player.getSpec()) !== undefined;
