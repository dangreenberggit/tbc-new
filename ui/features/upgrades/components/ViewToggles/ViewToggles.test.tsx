import { loadEnglishBundles } from '@features/upgrades/testing/locales';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { NO_VIEW_TOGGLES, type ViewSourceOptions } from '../../model/results_view';
import { ViewToggles, type ViewTogglesProps } from './ViewToggles';

loadEnglishBundles();

const BOTH = { withSetPotential: true, onlyBis: true };
const NO_SOURCES: ViewTogglesProps['sources'] = { options: { raids: [], other: [] }, hidden: [], onToggle: vi.fn(), onSetHidden: vi.fn() };
const BLACK_TEMPLE: ViewSourceOptions = { raids: [{ key: 'Black Temple', count: 2 }], other: [] };

describe('ViewToggles', () => {
	it('renders nothing when the run offers no toggle', () => {
		expect(
			render(<ViewToggles offered={NO_VIEW_TOGGLES} toggles={NO_VIEW_TOGGLES} rankedPhase={3} onChange={vi.fn()} sources={NO_SOURCES} />).container
				.innerHTML,
		).toBe('');
	});

	it('shows only the toggles on offer, each checked as set', () => {
		const { getByRole, queryByRole } = render(
			<ViewToggles offered={{ withSetPotential: true, onlyBis: false }} toggles={BOTH} rankedPhase={3} onChange={vi.fn()} sources={NO_SOURCES} />,
		);
		expect(getByRole('checkbox', { name: 'Set potential' }).getAttribute('aria-checked')).toBe('true');
		expect(queryByRole('checkbox', { name: 'BiS only' })).toBeNull();
	});

	it('reports which toggle changed', () => {
		const onChange = vi.fn();
		const { getByRole } = render(<ViewToggles offered={BOTH} toggles={NO_VIEW_TOGGLES} rankedPhase={3} onChange={onChange} sources={NO_SOURCES} />);
		fireEvent.click(getByRole('checkbox', { name: 'BiS only' }));
		expect(onChange).toHaveBeenCalledWith('onlyBis', true);
	});

	it('offers Filter by source after the toggles when the table has a source to filter', () => {
		const { getByRole, getByTestId } = render(
			<ViewToggles offered={BOTH} toggles={NO_VIEW_TOGGLES} rankedPhase={3} onChange={vi.fn()} sources={{ ...NO_SOURCES, options: BLACK_TEMPLE }} />,
		);
		const controls = [...getByTestId('upgrades-view-toggles').querySelectorAll('[data-testid]')].map(element => element.getAttribute('data-testid'));
		expect(controls.filter(id => id?.startsWith('upgrades-view-'))).toEqual([
			'upgrades-view-set-potential',
			'upgrades-view-only-bis',
			'upgrades-view-sources-button',
			'upgrades-view-sources-summary',
		]);
		expect(getByRole('button', { name: 'Filter by source' })).toBeTruthy();
	});

	it('shows only Filter by source when the run offers no toggle but the table has sources', () => {
		const { getByRole, queryByRole } = render(
			<ViewToggles
				offered={NO_VIEW_TOGGLES}
				toggles={NO_VIEW_TOGGLES}
				rankedPhase={3}
				onChange={vi.fn()}
				sources={{ ...NO_SOURCES, options: BLACK_TEMPLE }}
			/>,
		);
		expect(getByRole('button', { name: 'Filter by source' })).not.toBeNull();
		expect(queryByRole('checkbox', { name: 'Set potential' })).toBeNull();
		expect(queryByRole('checkbox', { name: 'BiS only' })).toBeNull();
	});

	it('leaves Filter by source out when the table has no source to filter', () => {
		const { queryByRole } = render(<ViewToggles offered={BOTH} toggles={NO_VIEW_TOGGLES} rankedPhase={3} onChange={vi.fn()} sources={NO_SOURCES} />);
		expect(queryByRole('button', { name: 'Filter by source' })).toBeNull();
	});

	describe('the phase the BiS tags come from', () => {
		const showAt = (maxPhase: number, bisTagPhase: number | undefined) =>
			render(
				<ViewToggles
					offered={BOTH}
					toggles={NO_VIEW_TOGGLES}
					rankedPhase={maxPhase}
					bisTagPhase={bisTagPhase}
					onChange={vi.fn()}
					sources={NO_SOURCES}
				/>,
			);

		it('names the tags’ phase in the BiS only tooltip, not the ranked phase', async () => {
			showAt(5, 3);
			fireEvent.mouseEnter(screen.getByText('BiS only'));
			expect(await screen.findByText(/Phase 3 \(2\.2 - T6\) list/)).toBeTruthy();
			expect(screen.queryByText(/Phase 5 \(2\.4 - SWP\) list/)).toBeNull();
		});

		it('says under the toggles that the BiS list and default sets are from an older phase', () => {
			const { getByTestId } = showAt(5, 3);
			expect(getByTestId('upgrades-bis-phase-notice').textContent).toBe(
				'BiS list and default sets are from Phase 3 (2.2 - T6): wowsims has no Phase 5 (2.4 - SWP) set for this spec.',
			);
		});

		it('says nothing when the tags speak for the ranked phase or no set is a BiS set', () => {
			expect(showAt(3, 3).queryByTestId('upgrades-bis-phase-notice')).toBeNull();
			expect(showAt(3, undefined).queryByTestId('upgrades-bis-phase-notice')).toBeNull();
		});

		it('names the ranked phase in the tooltip when no set is a BiS set', async () => {
			showAt(4, undefined);
			fireEvent.mouseEnter(screen.getByText('BiS only'));
			expect(await screen.findByText(/Phase 4 \(2\.3 - ZA\) list/)).toBeTruthy();
		});
	});
});
