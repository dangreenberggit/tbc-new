import { type ComponentPropsWithoutRef, useMemo, useRef } from 'react';

import { type ResultsTableModel, useResultsTable } from '../../hooks/useResultsTable';
import { useVirtualRows } from '../../hooks/useVirtualRows';
import type { RankedItem } from '../../model/engine/rank';
import { simmedBestFirst } from '../../model/results_view';
import { ResultRow, type RowContext } from './ResultRow';
import { RESULTS_COLGROUP, RESULTS_COLUMN_COUNT, UnsortableResultsHead } from './ResultsTableHead';

export type ResultsTableProps = Omit<ComponentPropsWithoutRef<'table'>, 'className'>;

export const ResultsTable = ({ children, ...attributes }: ResultsTableProps) => (
	<div data-testid="upgrades-table-scroll" className="relative overflow-x-auto">
		<table {...attributes} className="w-full min-w-172 table-fixed" data-testid="upgrades-results-table">
			{RESULTS_COLGROUP}
			{children}
		</table>
	</div>
);

export interface ResultRowsProps {
	table: ResultsTableModel;
	rowContext: RowContext;
	notUpgradeKeys?: ReadonlySet<string>;
}

export interface ProvisionalResultsTableProps {
	landedRows: readonly RankedItem[];
	rowContext: RowContext;
}

export const ProvisionalResultsTable = ({ landedRows, rowContext }: ProvisionalResultsTableProps) => {
	const rows = useMemo(() => simmedBestFirst(landedRows), [landedRows]);
	const table = useResultsTable(rows, rowContext, { sortable: false });
	return (
		<ResultsTable data-provisional="true">
			<UnsortableResultsHead />
			<ResultRows table={table} rowContext={rowContext} />
		</ResultsTable>
	);
};

const RowSpacer = ({ height }: { height: number }) => (
	<tr data-testid="upgrades-row-spacer" aria-hidden="true">
		<td colSpan={RESULTS_COLUMN_COUNT} style={{ height }} />
	</tr>
);

export const ResultRows = ({ table, rowContext, notUpgradeKeys }: ResultRowsProps) => {
	const rows = table.getRowModel().rows;
	const tbodyRef = useRef<HTMLTableSectionElement>(null);
	const keys = useMemo(() => rows.map(row => row.id), [rows]);
	const { indexes, paddingTop, paddingBottom, measureRow } = useVirtualRows(keys, tbodyRef);
	return (
		<tbody ref={tbodyRef} data-testid="upgrades-result-rows" data-row-count={rows.length}>
			{paddingTop > 0 && <RowSpacer height={paddingTop} />}
			{indexes.map(index => {
				const row = rows[index];
				if (!row) return null;
				return (
					<ResultRow
						key={row.id}
						ref={measureRow}
						row={row.original}
						position={index + 1}
						context={rowContext}
						notUpgrade={notUpgradeKeys?.has(row.id) ?? false}
					/>
				);
			})}
			{paddingBottom > 0 && <RowSpacer height={paddingBottom} />}
		</tbody>
	);
};
