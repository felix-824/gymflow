import { authTestSecrets } from './auth-session.fixture';
import 'reflect-metadata';
import { INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule, getConnectionToken } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import request from 'supertest';
import { GoogleAuthModule } from '../src/components/auth/google/google-auth.module';
import { GoogleAuthService, googleReturnPath } from '../src/components/auth/google/google-auth.service';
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

// Only Google HTTP is stubbed. Routes, state, Mongo uniqueness, Member and GymFlow sessions are real.
describe('Google OAuth with disposable MongoDB', () => {
	let mongo: MongoMemoryServer;
	let app: INestApplication;
	let db: Connection;
	let auth: AuthService;
	let provider: { getToken: jest.Mock; verifyIdToken: jest.Mock };
	let claims: Record<string, unknown>;
	const clientId = 'isolated-test.apps.googleusercontent.com';
	beforeAll(async () => {
		mongo = await MongoMemoryServer.create({
			instance: { ip: '127.0.0.1', dbName: 'google_oauth_disposable' },
			binary: { version: '8.2.6', downloadDir: resolve('.tmp/mongodb-binaries') },
		});
		const config = new ConfigService({
			...authTestSecrets,
			GOOGLE_CLIENT_ID: clientId,
			GOOGLE_CLIENT_SECRET: 'isolated-test-not-a-provider-secret',
			GOOGLE_CALLBACK_URL: 'http://localhost:3007/auth/google/callback',
			AUTH_FRONTEND_ORIGIN: 'http://localhost:3000',
		});
		@Module({
			imports: [
				ConfigModule.forRoot({ ignoreEnvFile: true }),
				MongooseModule.forRoot(mongo.getUri()),
				GraphQLModule.forRoot({ ...graphqlOptions(false), driver: ApolloDriver }),
				MemberModule,
				GoogleAuthModule,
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
		const google = module.get(GoogleAuthService);
		provider = { getToken: jest.fn(), verifyIdToken: jest.fn() };
		Object.assign(google.client, provider);
	});
	afterAll(async () => {
		await app?.close();
		await mongo?.stop();
	});
	beforeEach(async () => {
		await Promise.all(Object.values(db.models).map((model) => model.deleteMany({}).exec()));
		claims = {
			iss: 'https://accounts.google.com',
			aud: clientId,
			exp: Math.floor(Date.now() / 1000) + 3600,
			sub: 'google-sub-isolated',
			email: 'isolated@example.invalid',
			email_verified: true,
		};
		provider.getToken.mockReset().mockImplementation(() =>
			Promise.resolve({
				tokens: {
					id_token: 'provider-id-token-never-forwarded',
					access_token: 'provider-access-never-forwarded',
					refresh_token: 'provider-refresh-never-stored',
				},
			}),
		);
		provider.verifyIdToken.mockReset().mockImplementation(() => Promise.resolve({ getPayload: () => claims }));
	});
	const cookie = (response: request.Response, name = 'gymflow_google') =>
		(response.headers['set-cookie'] as unknown as string[] | undefined)
			?.find((value) => value.startsWith(name + '='))
			?.split(';')[0] ?? '';
	async function start(referrer = '/mypage?category=myProfile', locale = 'en') {
		const response = await request(app.getHttpServer()).get('/auth/google').query({ referrer, locale });
		const url = new URL(response.headers.location);
		claims.nonce = url.searchParams.get('nonce');
		return { response, url, cookie: cookie(response) };
	}
	const callback = (flow: Awaited<ReturnType<typeof start>>, state = flow.url.searchParams.get('state')) =>
		request(app.getHttpServer())
			.get('/auth/google/callback')
			.query({ state, code: 'isolated-authorization-code' })
			.set('Cookie', flow.cookie);
	const complete = (binding: string, nick = 'google-user', phone = '+82 10-1234-5678') =>
		typed(
			request(app.getHttpServer())
				.post('/auth/google/complete')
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
	it('starts code flow with state, nonce, S256 and only openid/email; bounds return URLs', async () => {
		const flow = await start('//untrusted.invalid');
		expect(flow.url.origin).toBe('https://accounts.google.com');
		expect(flow.url.searchParams.get('scope')).toBe('openid email');
		expect(flow.url.searchParams.get('response_type')).toBe('code');
		expect(flow.url.searchParams.get('access_type')).toBe('online');
		expect(flow.url.searchParams.get('prompt')).toBe('select_account');
		expect(flow.url.searchParams.get('code_challenge_method')).toBe('S256');
		expect(flow.url.searchParams.get('state')).toHaveLength(43);
		expect(flow.url.searchParams.get('nonce')).toHaveLength(43);
		const row = await db.model('GoogleOAuthTransaction').findOne().lean();
		expect(row!.referrer).toBe('/');
		expect(flow.url.searchParams.get('code_challenge')).toBe(
			createHash('sha256')
				.update(row!.codeVerifier as string)
				.digest('base64url'),
		);
		expect(flow.response.headers['cache-control']).toBe('no-store');
		expect(flow.response.headers['set-cookie'][0]).toContain('HttpOnly');
		for (const path of [
			'https://bad.invalid',
			'/\\bad.invalid',
			'/%2fbad.invalid',
			'/%5cbad.invalid',
			'/\n/bad.invalid',
		])
			expect(googleReturnPath(path)).toBe('/');
	});
	it('rejects missing/wrong browser binding and state without contacting Google', async () => {
		const flow = await start();
		await callback(flow, 'x'.repeat(43));
		await callback({ ...flow, cookie: 'gymflow_google=' + 'x'.repeat(43) });
		await callback({ ...flow, cookie: '' });
		expect(provider.getToken).not.toHaveBeenCalled();
		expect(await db.model<Member>('Member').countDocuments()).toBe(0);
	});
	it('rejects expired and replayed callbacks', async () => {
		const expired = await start();
		await db.model('GoogleOAuthTransaction').updateMany({}, { expiresAt: new Date(Date.now() - 1) });
		expect((await callback(expired)).headers.location).toContain('oauth=error');
		const flow = await start();
		await callback(flow);
		expect((await callback(flow)).headers.location).toContain('oauth=error');
		expect(provider.getToken).toHaveBeenCalledTimes(1);
	});
	it.each(['iss', 'aud', 'exp', 'nonce', 'sub', 'email_verified', 'email'])(
		'rejects invalid %s on first login',
		async (field) => {
			const flow = await start();
			claims[field] = field === 'exp' ? 1 : field === 'email_verified' ? false : '';
			expect((await callback(flow)).headers.location).toContain('oauth=error');
			expect(await db.model('AuthSession').countDocuments()).toBe(0);
			expect(await db.model<Member>('Member').countDocuments()).toBe(0);
		},
	);
	it('fails closed when Google signature verification or exchange fails', async () => {
		const flow = await start();
		provider.verifyIdToken.mockRejectedValueOnce(new Error('sensitive-provider-diagnostic'));
		const rejected = await callback(flow);
		expect(rejected.headers.location).not.toContain('sensitive');
		expect(rejected.headers.location).toContain('oauth=error');
		provider.getToken.mockRejectedValueOnce(new Error('secret-provider-response'));
		expect((await callback(await start())).headers.location).toContain('oauth=error');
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
			.select('+memberGoogleSub +memberEmail +memberEmailVerified +memberPassword');
		expect(member).toMatchObject({
			memberType: MemberType.USER,
			memberGoogleSub: claims.sub,
			memberEmailVerified: true,
		});
		expect(member!.memberPassword).toBeUndefined();
		expect(await db.model<Member>('Member').findById(member!._id).lean()).not.toHaveProperty('memberGoogleSub');
		expect((await complete(binding)).status).toBe(400);
		const restored = await gql('mutation{refreshSession{accessToken}}', refresh);
		const access = restored.body.data.refreshSession.accessToken;
		expect(access).toBeTruthy();
		const profile = await gql('{getMyMember{_id memberType memberPhone}}', '', access);
		expect(profile.body.data.getMyMember._id).toBe(String(member!._id));
		const passwordLogin = await gql('mutation{login(input:{memberNick:"google-user",memberPassword:"pass123"}){_id}}');
		expect(passwordLogin.body.errors).toBeTruthy();
		const rotated = cookie(restored, 'gymflow_refresh');
		await gql('mutation{logoutSession}', rotated);
		await expect(auth.verifyToken(access)).rejects.toThrow();
		expect((await gql('mutation{refreshSession{accessToken}}', rotated)).body.errors).toBeTruthy();
		expect(JSON.stringify(response.body)).not.toMatch(/provider-|accessToken|refreshToken|id_token/);
	});
	it('signs in an existing linked TRAINER without changing its role', async () => {
		const member = await db.model<Member>('Member').create({
			memberGoogleSub: claims.sub,
			memberNick: 'linked',
			memberPhone: '+82 10-9999-0000',
			memberType: MemberType.TRAINER,
		});
		const flow = await start('/trainer/dashboard', 'kr');
		const response = await callback(flow);
		expect(response.headers.location).toContain('/kr/account/join?oauth=success');
		expect(await db.model<Member>('Member').countDocuments()).toBe(1);
		const access = (await gql('mutation{refreshSession{accessToken}}', cookie(response, 'gymflow_refresh'))).body.data
			.refreshSession.accessToken;
		expect((await auth.verifyToken(access))._id.toString()).toBe(String(member._id));
		expect((await auth.verifyToken(access)).memberType).toBe(MemberType.TRAINER);
	});
	it.each([MemberStatus.BLOCK, MemberStatus.DELETE])('rejects linked %s accounts', async (memberStatus) => {
		await db
			.model<Member>('Member')
			.create({ memberGoogleSub: claims.sub, memberNick: 'blocked', memberPhone: '+82 10-9999-0000', memberStatus });
		expect((await callback(await start())).headers.location).toContain('oauth=error');
		expect(await db.model('AuthSession').countDocuments()).toBe(0);
	});
	it('keeps nickname/phone collisions retryable and never merges by email', async () => {
		await db.model<Member>('Member').create({
			memberNick: 'occupied',
			memberPhone: '+82 10-1234-5678',
			memberPassword: await auth.hashPassword('pass123'),
			memberEmail: claims.email,
		});
		const binding = await onboarding();
		expect((await complete(binding, 'occupied', '+82 10-0000-0000')).body.code).toBe('GOOGLE_NICK_TAKEN');
		expect((await complete(binding, 'new-name')).body.code).toBe('GOOGLE_PHONE_TAKEN');
		expect((await complete(binding, 'new-name', '+82 10-0000-0000')).status).toBe(201);
		expect(await db.model<Member>('Member').countDocuments()).toBe(2);
	});
	it('enforces Google sub uniqueness and never reassigns an identity during completion', async () => {
		const binding = await onboarding();
		await db
			.model<Member>('Member')
			.create({ memberGoogleSub: claims.sub, memberNick: 'first', memberPhone: '+82 10-9999-0000' });
		expect((await complete(binding)).body.code).toBe('GOOGLE_IDENTITY_LINKED');
		expect(await db.model<Member>('Member').countDocuments()).toBe(1);
		await expect(
			db
				.model<Member>('Member')
				.create({ memberGoogleSub: claims.sub, memberNick: 'second', memberPhone: '+82 10-9999-1111' }),
		).rejects.toMatchObject({ code: 11000 });
	});
	it('requires trusted completion requests and rejects unknown provider/role input', async () => {
		const binding = await onboarding();
		expect(
			(
				await request(app.getHttpServer())
					.post('/auth/google/complete')
					.set('Cookie', binding)
					.send({ memberNick: 'sample', memberPhone: '+82 10-1234-5678' })
			).status,
		).toBe(400);
		expect(
			(
				await request(app.getHttpServer())
					.post('/auth/google/complete')
					.set('Origin', 'http://localhost:3000')
					.set('Apollo-Require-Preflight', 'true')
					.set('Cookie', binding)
					.send({
						memberNick: 'sample',
						memberPhone: '+82 10-1234-5678',
						memberType: 'ADMIN',
						memberGoogleSub: 'forged',
					})
			).status,
		).toBe(400);
		expect(await db.model<Member>('Member').countDocuments()).toBe(0);
	});
	it('preserves ordinary signup and password login; rejects missing passwords and forged GOOGLE signup', async () => {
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
					'mutation{signup(input:{memberNick:"forged",memberPhone:"another-phone",memberPassword:"pass123",memberAuthType:GOOGLE}){_id}}',
				)
			).body.errors,
		).toBeTruthy();
		await expect(
			db.model<Member>('Member').create({ memberNick: 'no-pass', memberPhone: 'no-pass-phone' }),
		).rejects.toThrow();
	});
});
