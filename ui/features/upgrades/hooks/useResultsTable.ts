import {
	createColumnHelper,
	createSortedRowModel,
	functionalUpdate,
	rowSortingFeature,
	type SortFn,
	type SortingState,
	tableFeatures,
	type Updater,
	useTable,
} from '@tanstack/react-table';
import { useMemo } from 'react';

import type { RowContext } from '../components/ResultsTable/ResultRow';
import type { RankedItem } from '../model/engine/rank';
import { compareSortValues, type DpsSortKey, SORT_COLUMN_IDS, type SortLabels, sortValue } from '../model/results_columns';
import { rowKey } from '../model/results_view';
import { selectSort, type UpgradesState } from '../model/upgrades_store';
import { sortLabelsFor } from '../utils/format';
import { useUpgradesStore, useUpgradesStoreApi } from './useUpgradesStore';

export const resultsTableFeatures = tableFeatures({ rowSortingFeature, sortedRowModel: createSortedRowModel() });

export type ResultsTableFeatures = typeof resultsTableFeatures;

const byValue: SortFn<ResultsTableFeatures, RankedItem> = (rowA, rowB, columnId) =>
	compareSortValues(rowA.getValue<string | number>(columnId), rowB.getValue<string | number>(columnId));

const column = createColumnHelper<ResultsTableFeatures, RankedItem>();

const resultsColumns = (labels: SortLabels<RankedItem>, dpsKey: DpsSortKey | undefined) =>
	column.columns(SORT_COLUMN_IDS.map(id => column.accessor(row => sortValue(id, row, labels, dpsKey), { id, sortFn: byValue })));

const RESULTS_TABLE_OPTIONS = {
	features: resultsTableFeatures,
	getRowId: (row: RankedItem) => rowKey(row),
	sortDescFirst: true,
	enableSortingRemoval: false,
	enableMultiSort: false,
} as const;

const ENGINE_ORDER: SortingState = [];
const NO_HIDDEN_SOURCES: readonly string[] = [];
const selectEngineOrder = (_state: UpgradesState): SortingState => ENGINE_ORDER;

export interface UseResultsTableOptions {
	sortable?: boolean;
}

export function useResultsTable(rows: readonly RankedItem[], rowContext: RowContext, { sortable = true }: UseResultsTableOptions = {}) {
	const store = useUpgradesStoreApi();
	const sorting = useUpgradesStore(sortable ? selectSort : selectEngineOrder);
	const setSort = useUpgradesStore(state => state.setSort);
	const { dpsKey, hiddenSources } = rowContext;
	const columns = useMemo(() => resultsColumns(sortLabelsFor(hiddenSources ?? NO_HIDDEN_SOURCES), dpsKey), [dpsKey, hiddenSources]);
	const options = useMemo(
		() => ({
			...RESULTS_TABLE_OPTIONS,
			data: rows,
			columns,
			state: { sorting },
			onSortingChange: (updater: Updater<SortingState>) => setSort(functionalUpdate(updater, store.getState().sort)),
		}),
		[rows, columns, sorting, store, setSort],
	);
	return useTable(options);
}

export type ResultsTableModel = ReturnType<typeof useResultsTable>;
