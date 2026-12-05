import { iterationsAndCap, type RunSettings } from './run_state';

export type SettingsState = {
	excludedSources: readonly string[];
	selectedSetKeys: readonly string[];
	prune: boolean;
	candidateCap?: number;
	iterations: number;
	defaultsFor?: string;
};

export type SettingsScope = { specPhase: string; defaultGearSetKeys: readonly string[]; poolSourceKeys: readonly string[] };

const normalizeCap = (cap: number | undefined): number | undefined => (cap !== undefined && cap > 0 ? cap : undefined);

const toggled = (keys: readonly string[], key: string): readonly string[] => (keys.includes(key) ? keys.filter(k => k !== key) : [...keys, key]);

const offeredExclusions = (excluded: readonly string[], poolSourceKeys: readonly string[]): readonly string[] => {
	const valid = new Set(poolSourceKeys);
	return excluded.filter(key => valid.has(key));
};

export const initialSettings = (initial: { iterations: number }): SettingsState => ({
	excludedSources: [],
	selectedSetKeys: [],
	prune: false,
	candidateCap: undefined,
	iterations: initial.iterations,
});

export const withExcludedSourceToggled = (state: SettingsState, key: string): SettingsState => ({
	...state,
	excludedSources: toggled(state.excludedSources, key),
});

export const withGearSetToggled = (state: SettingsState, key: string): SettingsState => ({ ...state, selectedSetKeys: toggled(state.selectedSetKeys, key) });

export const withPrune = (state: SettingsState, prune: boolean): SettingsState => (state.prune === prune ? state : { ...state, prune });

export function withCandidateCap(state: SettingsState, cap: number | undefined): SettingsState {
	const candidateCap = normalizeCap(cap);
	return state.candidateCap === candidateCap ? state : { ...state, candidateCap };
}

export const withIterations = (state: SettingsState, iterations: number): SettingsState => (state.iterations === iterations ? state : { ...state, iterations });

export function appliedSettings(state: SettingsState, scope: SettingsScope | undefined): SettingsState {
	if (!scope || state.defaultsFor === scope.specPhase) return state;
	return {
		...state,
		selectedSetKeys: scope.defaultGearSetKeys,
		excludedSources: offeredExclusions(state.excludedSources, scope.poolSourceKeys),
		defaultsFor: scope.specPhase,
	};
}

export function afterPhaseChange(state: SettingsState, poolSourceKeys: readonly string[]): SettingsState {
	const excludedSources = offeredExclusions(state.excludedSources, poolSourceKeys);
	const unchanged = state.selectedSetKeys.length === 0 && state.defaultsFor === undefined && excludedSources.length === state.excludedSources.length;
	return unchanged ? state : { ...state, selectedSetKeys: [], excludedSources, defaultsFor: undefined };
}

export function withoutUnofferedExclusions(state: SettingsState, poolSourceKeys: readonly string[]): SettingsState {
	const kept = offeredExclusions(state.excludedSources, poolSourceKeys);
	return kept.length === state.excludedSources.length ? state : { ...state, excludedSources: kept };
}

export const pruneEffective = (state: SettingsState): boolean => state.prune && state.selectedSetKeys.length > 0;

export const toRunSettings = (state: SettingsState, selectedGearSetItemIds: readonly number[]): RunSettings => ({
	...iterationsAndCap(state.iterations, state.candidateCap),
	excludedSources: state.excludedSources,
	selectedGearSetKeys: state.selectedSetKeys,
	selectedGearSetItemIds: selectedGearSetItemIds,
	prune: pruneEffective(state) && selectedGearSetItemIds.length > 0,
});
