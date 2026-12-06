import { Tabs } from '@base-ui/react/tabs';
import i18n from '@i18n/config';
import { TabNav, type TabNavTab, TabPanel, TabPanels } from '@ui-kit/TabNav';
import { useMemo, useState } from 'react';

import { useResultsTable } from '../../hooks/useResultsTable';
import { ALL_SLOTS_PANE, type PaneId, type PaneRows, paneRows, type ResultsViewResult, slotTabs } from '../../model/results_view';
import { simSlotLabel } from '../../utils/format';
import { ExportPanel } from '../ExportPanel';
import { ResultsPane } from '../ResultsPane';
import type { RowContext } from '../ResultsTable';

export interface ResultsPanesProps {
	view: ResultsViewResult;
	rowContext: RowContext;
}

const paneId = (tab: PaneId) => `upgrades-pane-${tab}`;

type SubTab = { id: PaneId; label: string; badge?: string; className?: string };
type PaneContent = { id: PaneId; rows: PaneRows; slot?: ReturnType<typeof slotTabs>[number] };

export const ResultsPanes = ({ view, rowContext }: ResultsPanesProps) => {
	const [activeTab, setActiveTab] = useState<string>(ALL_SLOTS_PANE);
	const [openGroups, setOpenGroups] = useState<ReadonlySet<PaneId>>(new Set());
	const [groupsSeenFor, setGroupsSeenFor] = useState(view);
	const setGroupOpen = (pane: PaneId, open: boolean) =>
		setOpenGroups(current => {
			const next = new Set(current);
			if (open) next.add(pane);
			else next.delete(pane);
			return next;
		});
	const exportTable = useResultsTable(view.shortlist, rowContext);
	const contents = useMemo(
		(): PaneContent[] => [
			{ id: ALL_SLOTS_PANE, rows: paneRows(view, ALL_SLOTS_PANE) },
			...slotTabs(view).map(slot => ({ id: slot.id, slot, rows: paneRows(view, slot.id) })),
		],
		[view],
	);
	if (groupsSeenFor !== view) {
		setGroupsSeenFor(view);
		const kept = [...openGroups].filter(id => contents.some(pane => pane.id === id && pane.rows.belowCutoff.length > 0));
		if (kept.length !== openGroups.size) setOpenGroups(new Set(kept));
	}

	const subTabs: SubTab[] = contents.map(({ id, slot }) =>
		slot
			? {
					id,
					label: simSlotLabel(slot.id),
					badge: String(slot.count),
					className: slot.count === 0 ? 'opacity-60' : undefined,
				}
			: { id, label: i18n.t('upgrades_tab.subtabs.all_slots', { ns: 'upgrades' }) },
	);
	const shownTab = subTabs.find(subTab => subTab.id === activeTab)?.id ?? ALL_SLOTS_PANE;
	const tabs: TabNavTab[] = subTabs.map(subTab => ({ ...subTab, ariaControls: subTab.id === shownTab ? paneId(subTab.id) : '' }));

	return (
		<>
			<Tabs.Root value={shownTab} onValueChange={next => setActiveTab(String(next))}>
				<TabNav tabs={tabs} testId="upgrades-results-subtabs" />
				<TabPanels>
					{contents.map(({ id, rows }) => (
						<TabPanel key={id} value={id} id={paneId(id)} keepMounted={false}>
							<ResultsPane
								rows={rows}
								rowContext={rowContext}
								groupOpen={openGroups.has(id)}
								onGroupOpenChange={open => setGroupOpen(id, open)}
							/>
						</TabPanel>
					))}
				</TabPanels>
			</Tabs.Root>
			<ExportPanel rows={exportTable.getRowModel().rows.map(row => row.original)} />
		</>
	);
};
