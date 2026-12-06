import i18n from '@i18n/config';

export interface EligibleCountProps {
	count: number | undefined;
}

export const EligibleCount = ({ count }: EligibleCountProps) => (
	<p className="mb-0" data-testid="upgrades-eligible-count" data-count={count}>
		{count === undefined
			? i18n.t('upgrades_tab.eligible_count_unknown', { ns: 'upgrades' })
			: i18n.t('upgrades_tab.eligible_count', { ns: 'upgrades', count })}
	</p>
);
