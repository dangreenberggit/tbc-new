import { loadEnglishBundles } from '@features/upgrades/testing/locales';
import { SimHostProvider } from '@sim/context/SimHostContext';
import type { IndividualSimHost } from '@sim/sim_host';
import { render } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeTabHost } from '../../testing/fake_tab_host';
import { fixtureRow } from '../../testing/ranking_fixture';

// The row toggles read the page's store; `RowToggles.test.tsx` covers them.
vi.mock('../RowToggles', () => ({ FavoriteToggle: () => <span data-testid="favorite-stub" />, BatchToggle: () => <span data-testid="batch-stub" /> }));
vi.mock('@ui-kit/hooks/useActionId', () => ({ useActionId: () => ({ iconUrl: '', name: '', href: '', ready: true }) }));

const { BelowCutoffGroup } = await import('./BelowCutoffGroup');
const { useResultsTable } = await import('../../hooks/useResultsTable');
type RankedItem = import('../../model/engine/rank').RankedItem;

loadEnglishBundles({ character: true });

const ROWS = [fixtureRow(5), fixtureRow(3)];
const CONTEXT = { itemOf: () => undefined, sim: fakeTabHost().sim, rankingContext: {}, gearSetBadgesOf: () => [], bisHeadingsOf: () => [] };
const HEAD = (
	<thead data-testid="head-stub">
		<tr />
	</thead>
);

// A page per test, so a sort one test stores does not reach the next.
let host: IndividualSimHost<any>;
beforeEach(() => {
	host = fakeTabHost({ player: { getSpec: () => undefined } });
});

/** The group over `rows` with its own table, as `ResultsPane` builds it, and its open state, as `ResultsPanes` keeps it. */
const Group = ({ rows, context }: { rows: readonly RankedItem[]; context: typeof CONTEXT }) => {
	const table = useResultsTable(rows, context);
	const [open, setOpen] = useState(false);
	return <BelowCutoffGroup head={HEAD} table={table} rowContext={context} open={open} onOpenChange={setOpen} />;
};
const group = (rows: readonly RankedItem[] = ROWS, context: typeof CONTEXT = CONTEXT) =>
	render(
		<SimHostProvider host={host}>
			<Group rows={rows} context={context} />
		</SimHostProvider>,
	);
/** A context whose ranking names a cutoff, so the title reads it. */
const withCutoff = (absDps: number) => ({ ...CONTEXT, rankingContext: { ranking: { cutoff: { absDps } } } }) as unknown as typeof CONTEXT;

describe('BelowCutoffGroup', () => {
	it('starts collapsed, with its row count, and renders no table until opened', () => {
		const { getByTestId, queryByTestId } = group();

		expect(getByTestId('upgrades-below-cutoff-trigger').textContent).toBe('2 more items');
		expect(queryByTestId('upgrades-results-table')).toBeNull();
	});

	it('says "item", not "items", for one row', () => {
		expect(group([ROWS[0]!]).getByTestId('upgrades-below-cutoff-trigger').textContent).toBe('1 more item');
	});

	it('names the cutoff in its title when the ranking has one, in the singular for one row', () => {
		expect(group([ROWS[0]!], withCutoff(3)).getByTestId('upgrades-below-cutoff-trigger').textContent).toBe('1 item that gains less than 3 DPS');
	});

	it('counts the rows in the cutoff title', () => {
		expect(group(ROWS, withCutoff(3)).getByTestId('upgrades-below-cutoff-trigger').textContent).toBe('2 items that gain less than 3 DPS');
	});
});
