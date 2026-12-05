import { useSimHost } from '@sim/context/SimHostContext';
import { useEffect, useEffectEvent } from 'react';

import type { Ranking } from '../model/engine/rank';
import { FIXTURES_ENABLED } from '../utils/dev_flags';
import { loadFixture, recordingOf } from '../utils/fixture';

export type FixtureWindowHooksOptions = {
	onLoaded: (ranking: Ranking) => void;
	currentRanking: () => Ranking | undefined;
};

export function useFixtureWindowHooks({ onLoaded, currentRanking }: FixtureWindowHooksOptions): void {
	const host = useSimHost();
	const show = useEffectEvent(onLoaded);
	const readRanking = useEffectEvent(currentRanking);

	useEffect(() => {
		if (!FIXTURES_ENABLED) return;
		window.__upgradesFixture = payload => loadFixture(host, payload, ranking => show(ranking));
		window.__upgradesRecording = () => recordingOf(host, readRanking());
		return () => {
			delete window.__upgradesFixture;
			delete window.__upgradesRecording;
		};
	}, [host]);
}
