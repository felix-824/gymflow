import { authConfiguration } from '../src/libs/auth.config';

function config(values: Record<string, string>) {
	return {
		get: <T>(key: string) => values[key] as T,
	};
}

const production = {
	NODE_ENV: 'production',
	SECRET_TOKEN: 'a'.repeat(32),
	SECRET_REFRESH_TOKEN: 'b'.repeat(32),
};

describe('auth production origin policy', () => {
	it('allows a temporary VPS HTTP origin when the explicit production HTTP flag is enabled', () => {
		const result = authConfiguration(
			config({
				...production,
				ALLOW_LOCAL_PRODUCTION_HTTP: 'true',
				AUTH_ALLOWED_ORIGINS: 'http://189.31.40.217:4000',
			}),
		);

		expect(result.allowedOrigins).toEqual(['http://189.31.40.217:4000']);
	});
});
