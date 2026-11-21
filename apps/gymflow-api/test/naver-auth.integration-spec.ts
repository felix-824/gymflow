import { authTestSecrets } from './auth-session.fixture';
import 'reflect-metadata';
import { INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule, getConnectionToken } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { resolve } from 'node:path';
import request from 'supertest';
import { NaverAuthModule } from '../src/components/auth/naver/naver-auth.module';
import { MemberModule } from '../src/components/member/member.module';
import { AuthService } from '../src/components/auth/auth.service';
import { GraphQLModule } from '@nestjs/graphql';
import { ApolloDriver } from '@nestjs/apollo';
import { graphqlOptions } from '../src/libs/graphql.config';
import { Member } from '../src/libs/dto/member/member';
import { MemberStatus, MemberType } from '../src/libs/enums/member.enum';
interface TestBody {
	code?: string;
	redirect?: string;
	errors?: unknown[];
	data: { refreshSession: { accessToken: string }; getMyMember: { _id: string }; login: { accessToken: string } };
}
const typed = (operation: request.Test) =>
	operation.then((response) => ({ ...response, body: response.body as TestBody }));

// Only Naver HTTP is stubbed. Routes, state, Mongo uniqueness, Member and GymFlow sessions are real.
describe('Naver OAuth with disposable MongoDB', () => {
	let mongo: MongoMemoryServer;
	let app: INestApplication;
	let db: Connection;
	let auth: AuthService;
	let provider: jest.SpyInstance;
	let claims: Record<string, unknown>;
	const clientId = 'isolated-naver-client';
	beforeAll(async () => {
		mongo = await MongoMemoryServer.create({
			instance: { ip: '127.0.0.1', dbName: 'naver_oauth_disposable' },
			binary: { version: '8.2.6', downloadDir: resolve('.tmp/mongodb-binaries') },
		});
		const config = new ConfigService({
			...authTestSecrets,
			NAVER_CLIENT_ID: clientId,
			NAVER_CLIENT_SECRET: 'isolated-test-not-a-provider-secret',
			NAVER_CALLBACK_URL: 'http://localhost:3007/auth/naver/callback',
			AUTH_FRONTEND_ORIGIN: 'http://localhost:3000',
		});
		@Module({
			imports: [
				ConfigModule.forRoot({ ignoreEnvFile: true }),
				MongooseModule.forRoot(mongo.getUri()),
				GraphQLModule.forRoot({ ...graphqlOptions(false), driver: ApolloDriver }),
				MemberModule,
				NaverAuthModule,
			],
		})
		class FixtureModule {}
		const module = await Test.createTestingModule({ imports: [FixtureModule] })
			.overrideProvider(ConfigService)
			.useValue(config)
			.compile();
		app = module.createNestApplication({ logger: false });
		app.useGlobalPipes(new ValidationPipe());
		await app.init();
		db = module.get<Connection>(getConnectionToken());
		await Promise.all(Object.values(db.models).map((model) => model.init()));
		auth = module.get(AuthService);
		provider = jest.spyOn(globalThis, 'fetch');
	});
	afterAll(async () => {
		provider?.mockRestore();
		await app?.close();
		await mongo?.stop();
	});
	beforeEach(async () => {
		await Promise.all(Object.values(db.models).map((model) => model.deleteMany({}).exec()));
		claims = { id: 'naver-id-isolated', email: 'isolated@example.invalid' };
		provider.mockReset().mockImplementation(async (url: string, options: RequestInit) => {
			if (url === 'https://nid.naver.com/oauth2.0/token') {
				expect(options.method).toBe('POST');
				const body = new URLSearchParams(options.body as URLSearchParams);
				expect(body.get('grant_type')).toBe('authorization_code');
				expect(body.get('client_secret')).toBe('isolated-test-not-a-provider-secret');
				expect(body.get('state')).toHaveLength(43);
				return {
					ok: true,
					json: async () => ({ access_token: 'provider-access-never-forwarded', token_type: 'bearer' }),
				};
			}
			expect(url).toBe('https://openapi.naver.com/v1/nid/me');
			expect(options.headers).toEqual({ Authorization: 'Bearer provider-access-never-forwarded' });
			return { ok: true, json: async () => ({ resultcode: '00', response: claims }) };
		});
	});
	const cookie = (response: request.Response, name = 'gymflow_naver') =>
		(response.headers['set-cookie'] as unknown as string[] | undefined)
			?.find((value) => value.startsWith(name + '='))
			?.split(';')[0] ?? '';
	async function start(referrer = '/mypage?category=myProfile', locale = 'en') {
		const response = await request(app.getHttpServer()).get('/auth/naver').query({ referrer, locale });
		const url = new URL(response.headers.location);
		return { response, url, cookie: cookie(response) };
	}
	const callback = (flow: Awaited<ReturnType<typeof start>>, state = flow.url.searchParams.get('state')) =>
		request(app.getHttpServer())
			.get('/auth/naver/callback')
			.query({ state, code: 'isolated-authorization-code' })
			.set('Cookie', flow.cookie);
	const complete = (binding: string, nick = 'naver-user', phone = '+82 10-1234-5678') =>
		typed(
			request(app.getHttpServer())
				.post('/auth/naver/complete')
				.set('Origin', 'http://localhost:3000')
				.set('Apollo-Require-Preflight', 'true')
				.set('Cookie', binding)
				.send({ memberNick: nick, memberPhone: phone }),
		);
	const gql = (query: string, binding = '', access = '') =>
		typed(
			request(app.getHttpServer())
				.post('/graphql')
				.set('Origin', 'http://localhost:3000')
				.set('Apollo-Require-Preflight', 'true')
				.set('Cookie', binding)
				.set('Authorization', access ? 'Bearer ' + access : '')
				.send({ query }),
		);
	async function onboarding() {
		const flow = await start();
		const response = await callback(flow);
		expect(response.headers.location).toContain('oauth=onboarding');
		return cookie(response);
	}
	it('starts the Naver code flow with state, browser binding and bounded return URL', async () => {
		const flow = await start('//untrusted.invalid');
		expect(flow.url.origin + flow.url.pathname).toBe('https://nid.naver.com/oauth2.0/authorize');
		expect(flow.url.searchParams.get('client_id')).toBe(clientId);
		expect(flow.url.searchParams.get('redirect_uri')).toBe('http://localhost:3007/auth/naver/callback');
		expect(flow.url.searchParams.get('response_type')).toBe('code');
		expect(flow.url.searchParams.get('state')).toHaveLength(43);
		expect(flow.url.searchParams.has('client_secret')).toBe(false);
		expect((await db.model('NaverOAuthTransaction').findOne().lean())!.referrer).toBe('/');
		expect(flow.response.headers['cache-control']).toBe('no-store');
		expect(flow.response.headers['set-cookie'][0]).toContain('HttpOnly');
		expect(provider).not.toHaveBeenCalled();
	});
	it('rejects missing/wrong browser binding and state without contacting Naver', async () => {
		const flow = await start();
		await callback(flow, 'x'.repeat(43));
		await callback({ ...flow, cookie: 'gymflow_naver=' + 'x'.repeat(43) });
		await callback({ ...flow, cookie: '' });
		expect(provider).not.toHaveBeenCalled();
		expect(await db.model<Member>('Member').countDocuments()).toBe(0);
	});
	it('rejects expired and replayed callbacks', async () => {
		const expired = await start();
		await db.model('NaverOAuthTransaction').updateMany({}, { expiresAt: new Date(Date.now() - 1) });
		expect((await callback(expired)).headers.location).toContain('oauth=error');
		const flow = await start();
		await callback(flow);
		expect((await callback(flow)).headers.location).toContain('oauth=error');
		expect(provider).toHaveBeenCalledTimes(2);
	});
	it.each([undefined, '', 123, 'x'.repeat(256), 'bad id'])('rejects invalid identity %s', async (id) => {
		claims.id = id;
		expect((await callback(await start())).headers.location).toContain('oauth=error');
		expect(await db.model('AuthSession').countDocuments()).toBe(0);
	});
	it('handles cancellation once without contacting Naver', async () => {
		const flow = await start();
		const result = await request(app.getHttpServer())
			.get('/auth/naver/callback')
			.query({ state: flow.url.searchParams.get('state'), error: 'access_denied' })
			.set('Cookie', flow.cookie);
		expect(result.headers.location).toContain('oauth=error&provider=naver');
		expect(provider).not.toHaveBeenCalled();
		expect((await callback(flow)).headers.location).toContain('oauth=error');
	});
	it.each(['token-http', 'token-body', 'profile-http', 'profile-body', 'network'])(
		'fails closed for %s',
		async (failure) => {
			provider.mockReset().mockImplementation(async (url: string) => {
				if (failure === 'network') throw new Error('private-provider-diagnostic');
				const token = url.includes('/token');
				return {
					ok: token ? failure !== 'token-http' : failure !== 'profile-http',
					json: async () =>
						token
							? failure === 'token-body'
								? { error: 'private-provider-error' }
								: { access_token: 'token', token_type: 'Bearer' }
							: { resultcode: failure === 'profile-body' ? '99' : '00', response: claims },
				};
			});
			const response = await callback(await start());
			expect(response.headers.location).toContain('oauth=error');
			expect(response.headers.location).not.toContain('private');
			expect(await db.model('AuthSession').countDocuments()).toBe(0);
		},
	);
	it('allows missing email, but never fabricates it or marks it verified', async () => {
		delete claims.email;
		const response = await complete(await onboarding());
		expect(response.status).toBe(201);
		const member = await db.model<Member>('Member').findOne().select('+memberEmail +memberEmailVerified');
		expect(member!.memberEmail).toBeUndefined();
		expect(member!.memberEmailVerified).toBe(false);
	});
	it('completes onboarding once, keeps metadata private, restores and logs out through existing GraphQL', async () => {
		const binding = await onboarding();
		expect(await db.model<Member>('Member').countDocuments()).toBe(0);
		const response = await complete(binding);
		expect(response.status).toBe(201);
		expect(response.body.redirect).toContain('oauth=success');
		const refresh = cookie(response, 'gymflow_refresh');
		expect(refresh).toBeTruthy();
		const member = await db
			.model<Member>('Member')
			.findOne()
			.select('+memberNaverId +memberEmail +memberEmailVerified +memberPassword');
		expect(member).toMatchObject({
			memberType: MemberType.USER,
			memberNaverId: claims.id,
			memberEmailVerified: false,
		});
		expect(member!.memberPassword).toBeUndefined();
		expect(await db.model<Member>('Member').findById(member!._id).lean()).not.toHaveProperty('memberNaverId');
		expect((await complete(binding)).status).toBe(400);
		const restored = await gql('mutation{refreshSession{accessToken}}', refresh);
		const access = restored.body.data.refreshSession.accessToken;
		expect(access).toBeTruthy();
		const profile = await gql('{getMyMember{_id memberType memberPhone}}', '', access);
		expect(profile.body.data.getMyMember._id).toBe(String(member!._id));
		const passwordLogin = await gql('mutation{login(input:{memberNick:"naver-user",memberPassword:"pass123"}){_id}}');
		expect(passwordLogin.body.errors).toBeTruthy();
		const rotated = cookie(restored, 'gymflow_refresh');
		await gql('mutation{logoutSession}', rotated);
		await expect(auth.verifyToken(access)).rejects.toThrow();
		expect((await gql('mutation{refreshSession{accessToken}}', rotated)).body.errors).toBeTruthy();
		expect(JSON.stringify(response.body)).not.toMatch(/provider-|accessToken|refreshToken|id_token/);
	});
	it('signs in an existing linked TRAINER without changing its role', async () => {
		const member = await db.model<Member>('Member').create({
			memberNaverId: claims.id,
			memberNick: 'linked',
			memberPhone: '+82 10-9999-0000',
			memberType: MemberType.TRAINER,
		});
		const flow = await start('/trainer/dashboard', 'kr');
		const response = await callback(flow);
		expect(response.headers.location).toContain('/kr/account/join?oauth=success&provider=naver');
		expect(await db.model<Member>('Member').countDocuments()).toBe(1);
		const access = (await gql('mutation{refreshSession{accessToken}}', cookie(response, 'gymflow_refresh'))).body.data
			.refreshSession.accessToken;
		expect((await auth.verifyToken(access))._id.toString()).toBe(String(member._id));
		expect((await auth.verifyToken(access)).memberType).toBe(MemberType.TRAINER);
	});
	it.each([MemberStatus.BLOCK, MemberStatus.DELETE])('rejects linked %s accounts', async (memberStatus) => {
		await db
			.model<Member>('Member')
			.create({ memberNaverId: claims.id, memberNick: 'blocked', memberPhone: '+82 10-9999-0000', memberStatus });
		expect((await callback(await start())).headers.location).toContain('oauth=error');
		expect(await db.model('AuthSession').countDocuments()).toBe(0);
	});
	it('keeps Google and Naver identities separate even when ID text and email match', async () => {
		const google = await db.model<Member>('Member').create({
			memberGoogleSub: claims.id,
			memberEmail: claims.email,
			memberNick: 'google-existing',
			memberPhone: '+82 10-9999-2222',
		});
		const binding = await onboarding();
		expect((await complete(binding)).status).toBe(201);
		expect(await db.model<Member>('Member').countDocuments()).toBe(2);
		const original = await db.model<Member>('Member').findById(google._id).select('+memberGoogleSub +memberNaverId');
		expect(original!.memberGoogleSub).toBe(claims.id);
		expect(original!.memberNaverId).toBeUndefined();
	});
	it('permits only one callback exchange and one concurrent completion', async () => {
		const flow = await start();
		const results = await Promise.all([callback(flow), callback(flow)]);
		expect(results.filter((result) => result.headers.location.includes('oauth=onboarding'))).toHaveLength(1);
		expect(provider).toHaveBeenCalledTimes(2);
		const binding = cookie(results.find((result) => result.headers.location.includes('oauth=onboarding'))!);
		const completed = await Promise.all([complete(binding), complete(binding)]);
		expect(completed.map((result) => result.status).sort()).toEqual([201, 400]);
		expect(await db.model<Member>('Member').countDocuments()).toBe(1);
		expect(await db.model('AuthSession').countDocuments()).toBe(1);
	});
	it('keeps nickname/phone collisions retryable and never merges by email', async () => {
		await db.model<Member>('Member').create({
			memberNick: 'occupied',
			memberPhone: '+82 10-1234-5678',
			memberPassword: await auth.hashPassword('pass123'),
			memberEmail: claims.email,
		});
		const binding = await onboarding();
		expect((await complete(binding, 'occupied', '+82 10-0000-0000')).body.code).toBe('NAVER_NICK_TAKEN');
		expect((await complete(binding, 'new-name')).body.code).toBe('NAVER_PHONE_TAKEN');
		expect((await complete(binding, 'new-name', '+82 10-0000-0000')).status).toBe(201);
		expect(await db.model<Member>('Member').countDocuments()).toBe(2);
	});
	it('enforces Naver sub uniqueness and never reassigns an identity during completion', async () => {
		const binding = await onboarding();
		await db
			.model<Member>('Member')
			.create({ memberNaverId: claims.id, memberNick: 'first', memberPhone: '+82 10-9999-0000' });
		expect((await complete(binding)).body.code).toBe('NAVER_IDENTITY_LINKED');
		expect(await db.model<Member>('Member').countDocuments()).toBe(1);
		await expect(
			db
				.model<Member>('Member')
				.create({ memberNaverId: claims.id, memberNick: 'second', memberPhone: '+82 10-9999-1111' }),
		).rejects.toMatchObject({ code: 11000 });
	});
	it('requires trusted completion requests and rejects unknown provider/role input', async () => {
		const binding = await onboarding();
		expect(
			(
				await request(app.getHttpServer())
					.post('/auth/naver/complete')
					.set('Cookie', binding)
					.send({ memberNick: 'sample', memberPhone: '+82 10-1234-5678' })
			).status,
		).toBe(400);
		expect(
			(
				await request(app.getHttpServer())
					.post('/auth/naver/complete')
					.set('Origin', 'http://localhost:3000')
					.set('Apollo-Require-Preflight', 'true')
					.set('Cookie', binding)
					.send({
						memberNick: 'sample',
						memberPhone: '+82 10-1234-5678',
						memberType: 'ADMIN',
						memberNaverId: 'forged',
					})
			).status,
		).toBe(400);
		expect(await db.model<Member>('Member').countDocuments()).toBe(0);
	});
	it('preserves ordinary signup and password login; rejects missing passwords and forged NAVER signup', async () => {
		const signup = await gql(
			'mutation{signup(input:{memberNick:"password",memberPhone:"ordinary-phone",memberPassword:"pass123"}){_id accessToken}}',
		);
		expect(signup.body.errors).toBeUndefined();
		expect(
			(await gql('mutation{login(input:{memberNick:"password",memberPassword:"pass123"}){accessToken}}')).body.data
				.login.accessToken,
		).toBeTruthy();
		expect(
			(
				await gql(
					'mutation{signup(input:{memberNick:"forged",memberPhone:"another-phone",memberPassword:"pass123",memberAuthType:NAVER}){_id}}',
				)
			).body.errors,
		).toBeTruthy();
		await expect(
			db.model<Member>('Member').create({ memberNick: 'no-pass', memberPhone: 'no-pass-phone' }),
		).rejects.toThrow();
	});
});
