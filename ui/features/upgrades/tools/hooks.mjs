const VIRTUAL_I18N = 'virtual:i18next-loader';

export function resolve(specifier, context, next) {
	if (specifier === VIRTUAL_I18N) return { url: VIRTUAL_I18N, shortCircuit: true };
	return next(specifier, context);
}

export function load(url, context, next) {
	if (url === VIRTUAL_I18N) {
		return { format: 'module', source: 'export default {};', shortCircuit: true };
	}
	return next(url, context);
}
