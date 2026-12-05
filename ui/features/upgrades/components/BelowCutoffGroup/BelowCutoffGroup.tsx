import i18n from '@i18n/config';
import { Accordion, AccordionItem } from '@ui-kit/Accordion';
import type { ReactNode } from 'react';

import type { ResultsTableModel } from '../../hooks/useResultsTable';
import { ResultRows, ResultsTable, type RowContext } from '../ResultsTable';

export interface BelowCutoffGroupProps {
	head: ReactNode;
	table: ResultsTableModel;
	rowContext: RowContext;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}

const GROUP = 'below-cutoff';

export const BelowCutoffGroup = ({ head, table, rowContext, open, onOpenChange }: BelowCutoffGroupProps) => {
	const count = table.options.data.length;
	const cutoff = rowContext.rankingContext.ranking?.cutoff;
	const title =
		cutoff === undefined
			? count === 1
				? i18n.t('upgrades_tab.results.below_cutoff_group_singular', { ns: 'upgrades' })
				: i18n.t('upgrades_tab.results.below_cutoff_group_count', { ns: 'upgrades', amount: count })
			: count === 1
				? i18n.t('upgrades_tab.results.below_cutoff_group_title_singular', { ns: 'upgrades', abs: String(cutoff.absDps) })
				: i18n.t('upgrades_tab.results.below_cutoff_group_title_count', { ns: 'upgrades', amount: count, abs: String(cutoff.absDps) });

	return (
		<Accordion value={open ? [GROUP] : []} onValueChange={value => onOpenChange(value.includes(GROUP))}>
			<AccordionItem value={GROUP} testId="upgrades-below-cutoff" title={title}>
				<ResultsTable>
					{head}
					<ResultRows table={table} rowContext={rowContext} />
				</ResultsTable>
			</AccordionItem>
		</Accordion>
	);
};
