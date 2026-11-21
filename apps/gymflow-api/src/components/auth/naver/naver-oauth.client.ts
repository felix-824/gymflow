// Naver tokens stay server-side and are used only to obtain the stable application-scoped identity.
export class NaverOAuthClient {
	constructor(
		private readonly clientId: string,
		private readonly secret: string,
		private readonly callback: string,
	) {}
	authorizationUrl(state: string): string {
		const url = new URL('https://nid.naver.com/oauth2.0/authorize');
		url.search = new URLSearchParams({
			response_type: 'code',
			client_id: this.clientId,
			redirect_uri: this.callback,
			state,
		}).toString();
		return url.toString();
	}
	async profile(code: string, state: string): Promise<{ id: string; email?: string }> {
		const tokenResponse = await fetch('https://nid.naver.com/oauth2.0/token', {
			method: 'POST',
			redirect: 'error',
			signal: AbortSignal.timeout(10000),
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({
				grant_type: 'authorization_code',
				client_id: this.clientId,
				client_secret: this.secret,
				redirect_uri: this.callback,
				code,
				state,
			}),
		});
		if (!tokenResponse.ok) throw new Error('Naver authentication unavailable');
		const token = (await tokenResponse.json()) as { access_token?: unknown; token_type?: unknown; error?: unknown };
		if (
			token.error ||
			typeof token.access_token !== 'string' ||
			!/^[\x21-\x7e]{1,8192}$/.test(token.access_token) ||
			typeof token.token_type !== 'string' ||
			token.token_type.toLowerCase() !== 'bearer'
		)
			throw new Error('Invalid Naver credential');
		const profileResponse = await fetch('https://openapi.naver.com/v1/nid/me', {
			redirect: 'error',
			signal: AbortSignal.timeout(10000),
			headers: { Authorization: 'Bearer ' + token.access_token },
		});
		if (!profileResponse.ok) throw new Error('Naver identity unavailable');
		const result = (await profileResponse.json()) as {
			resultcode?: unknown;
			response?: { id?: unknown; email?: unknown };
		};
		const id = result.response?.id;
		if (result.resultcode !== '00' || typeof id !== 'string' || !/^[\x21-\x7e]{1,255}$/.test(id))
			throw new Error('Invalid Naver identity');
		// Email is optional metadata, never an account-linking key or proof of email verification.
		const email = result.response?.email;
		return {
			id,
			...(typeof email === 'string' && email.length <= 320 && /^[^\s@]+@[^\s@]+$/.test(email) ? { email } : {}),
		};
	}
}
