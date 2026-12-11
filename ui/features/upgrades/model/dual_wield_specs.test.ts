import { PlayerSpecs } from '@sim/player/specs';
import { describe, expect, it } from 'vitest';

import { PROTO_SPEC_BY_SPEC_ID } from '../testing/db_pool';
import { DUAL_WIELD_SPECS } from './engine/pool';
import type { SpecId } from './engine/types';

describe('DUAL_WIELD_SPECS', () => {
	const specs = Object.entries(PROTO_SPEC_BY_SPEC_ID) as [SpecId, (typeof PROTO_SPEC_BY_SPEC_ID)[SpecId]][];

	it.each(specs)('agrees with wowsims canDualWield for %s', (specId, protoSpec) => {
		expect(DUAL_WIELD_SPECS.has(specId)).toBe(PlayerSpecs.fromProto(protoSpec).canDualWield);
	});
});
