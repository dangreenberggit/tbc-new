import i18n from '@i18n/config';
import { Button } from '@ui-kit/Button';
import { useId, useState } from 'react';

import { hiddenOfferedSourcesOf, offeredSourceKeys, type ViewSourceOptions, withOfferedSourcesHidden } from '../../model/results_view';
import { ViewSourcesDialog } from './ViewSourcesDialog';

export interface ViewSourcesButtonProps {
	options: ViewSourceOptions;
	hidden: readonly string[];
	onToggle: (key: string) => void;
	onSetHidden: (keys: readonly string[]) => void;
}

export const ViewSourcesButton = ({ options, hidden, onToggle, onSetHidden }: ViewSourcesButtonProps) => {
	const [open, setOpen] = useState(false);
	const summaryId = useId();
	const offered = offeredSourceKeys(options);
	const hiddenCount = hiddenOfferedSourcesOf(options, hidden).length;
	return (
		<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
			<Button variant="secondary" data-testid="upgrades-view-sources-button" aria-describedby={summaryId} onClick={() => setOpen(true)}>
				{i18n.t('upgrades_tab.view.filter_by_source', { ns: 'upgrades' })}
			</Button>
			<p className="mb-0 text-sm text-muted" id={summaryId} data-testid="upgrades-view-sources-summary">
				{hiddenCount === 0
					? i18n.t('upgrades_tab.view.sources_summary_none', { ns: 'upgrades' })
					: i18n.t('upgrades_tab.view.sources_summary', { ns: 'upgrades', n: hiddenCount, m: offered.length })}
			</p>
			<ViewSourcesDialog
				open={open}
				onOpenChange={setOpen}
				options={options}
				hidden={hidden}
				onToggle={onToggle}
				onShowAll={() => onSetHidden([])}
				onHideAll={() => onSetHidden(withOfferedSourcesHidden(hidden, offered))}
			/>
		</div>
	);
};
