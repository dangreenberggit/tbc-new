import i18n from '@i18n/config';

import { useResultsTable } from '../../hooks/useResultsTable';
import type { PaneEmptyReason, PaneRows } from '../../model/results_view';
import { BelowCutoffGroup } from '../BelowCutoffGroup';
import { EmptyState } from '../EmptyState';
import { ResultRows, ResultsTable, type RowContext, ScreenReaderResultsHead, SortableResultsHead } from '../ResultsTable';

const EMPTY_BODY_KEYS = {
	'no-source-row': 'upgrades_tab.results.empty_no_source_row',
} as const satisfies Record<Exclude<PaneEmptyReason, 'no-upgrades'>, string>;

export interface ResultsPaneProps {
	rows: PaneRows;
	rowContext: RowContext;
	groupOpen: boolean;
	onGroupOpenChange: (open: boolean) => void;
}

export const ResultsPane = ({ rows, rowContext, groupOpen, onGroupOpenChange }: ResultsPaneProps) => {
	const { main, notUpgradeKeys, belowCutoff, emptyReason } = rows;
	const mainTable = useResultsTable(main, rowContext);
	const groupTable = useResultsTable(belowCutoff, rowContext);
	return (
		<>
			{main.length > 0 ? (
				<ResultsTable>
					<SortableResultsHead table={mainTable} />
					<ResultRows table={mainTable} rowContext={rowContext} notUpgradeKeys={notUpgradeKeys} />
				</ResultsTable>
			) : belowCutoff.length > 0 ? null : emptyReason === 'no-upgrades' ? (
				<EmptyState
					title={i18n.t('upgrades_tab.results.empty_no_upgrades', { ns: 'upgrades' })}
					body={i18n.t('upgrades_tab.results.empty_no_upgrades_body', { ns: 'upgrades' })}
				/>
			) : (
				<EmptyState body={i18n.t(EMPTY_BODY_KEYS[emptyReason], { ns: 'upgrades' })} />
			)}
			{belowCutoff.length > 0 && (
				<BelowCutoffGroup
					head={main.length > 0 ? <ScreenReaderResultsHead table={groupTable} /> : <SortableResultsHead table={groupTable} />}
					table={groupTable}
					rowContext={rowContext}
					open={groupOpen}
					onOpenChange={onGroupOpenChange}
				/>
			)}
		</>
	);
};
