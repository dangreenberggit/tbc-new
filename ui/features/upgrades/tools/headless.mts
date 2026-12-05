const storage = {
	getItem: () => null,
	setItem: () => {},
	removeItem: () => {},
	clear: () => {},
};

const nav = { language: 'en', languages: ['en'], userAgent: 'node' };

const location = {
	protocol: 'http:',
	host: 'localhost',
	hostname: 'localhost',
	origin: 'http://localhost',
	href: 'http://localhost/',
	pathname: '/',
	search: '',
};

const noopElement = () => ({
	style: {},
	classList: { add: () => {}, remove: () => {} },
	appendChild: () => {},
	setAttribute: () => {},
});

export function installBrowserShims(): void {
	const g = globalThis as Record<string, unknown>;
	g.localStorage ??= storage;
	g.sessionStorage ??= storage;
	g.window ??= {
		location,
		localStorage: storage,
		sessionStorage: storage,
		navigator: nav,
		addEventListener: () => {},
		removeEventListener: () => {},
		matchMedia: () => ({ matches: false, addEventListener: () => {} }),
	};
	g.document ??= {
		documentElement: { lang: 'en', classList: { add: () => {}, remove: () => {} } },
		addEventListener: () => {},
		createElement: noopElement,
		querySelector: () => null,
		querySelectorAll: () => [],
		body: { appendChild: () => {} },
	};
}
