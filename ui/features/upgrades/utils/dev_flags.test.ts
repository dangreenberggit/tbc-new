import { afterEach, describe, expect, it, vi } from 'vitest';

import { readDevFlags } from './dev_flags';

describe('readDevFlags', () => {
	it('reads nothing from an empty query', () => {
		expect(readDevFlags('')).toEqual({});
	});

	it('reads the dev switch and the cap', () => {
		expect(readDevFlags('?upgrades-dev&cap=10')).toEqual({ cap: 10, dev: true });
	});

	it('ignores the cap without upgrades-dev', () => {
		expect(readDevFlags('?cap=10')).toEqual({});
	});

	it('ignores a cap that is not a positive whole number', () => {
		expect(readDevFlags('?upgrades-dev&cap=0')).toEqual({ dev: true });
		expect(readDevFlags('?upgrades-dev&cap=-3')).toEqual({ dev: true });
		expect(readDevFlags('?upgrades-dev&cap=2.5')).toEqual({ dev: true });
		expect(readDevFlags('?upgrades-dev&cap=abc')).toEqual({ dev: true });
	});
});

describe('DEV_FLAGS', () => {
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.resetModules();
		window.history.replaceState(null, '', '/');
	});

	const importWith = async (dev: boolean, harness: string) => {
		vi.stubEnv('DEV', dev);
		vi.stubEnv('VITE_TBC_TAB_FIXTURES', harness);
		window.history.replaceState(null, '', '/?upgrades-dev&cap=40');
		vi.resetModules();
		return import('./dev_flags');
	};

	it('is empty on a production build, whatever the query says', async () => {
		const fresh = await importWith(false, '');
		expect(fresh.FIXTURES_ENABLED).toBe(false);
		expect(fresh.DEV_FLAGS).toEqual({});
	});

	it('reads the page query on the dev server', async () => {
		const fresh = await importWith(true, '');
		expect(fresh.FIXTURES_ENABLED).toBe(true);
		expect(fresh.DEV_FLAGS).toEqual({ cap: 40, dev: true });
	});

	it('reads the page query in a build with VITE_TBC_TAB_FIXTURES set to 1', async () => {
		const fresh = await importWith(false, '1');
		expect(fresh.FIXTURES_ENABLED).toBe(true);
		expect(fresh.DEV_FLAGS).toEqual({ cap: 40, dev: true });
	});
});
