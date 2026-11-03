import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { validateSync } from 'class-validator';
import { Connection, createConnection, Model, mongo, Types } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { AuthService } from '../src/components/auth/auth.service';
import { RolesGuard } from '../src/components/auth/guards/roles.guard';
import { MemberService } from '../src/components/member/member.service';
import { MemberResolver } from '../src/components/member/member.resolver';
import { ProgramResolver } from '../src/components/program/program.resolver';
import { ReservationResolver } from '../src/components/reservation/reservation.resolver';
import MemberSchema from '../src/schemas/Member.model';
import AuthSessionSchema from '../src/schemas/AuthSession.model';
import { LoginInput } from '../src/libs/dto/member/member.input';
import { Member } from '../src/libs/dto/member/member';
import { MemberStatus, MemberType } from '../src/libs/enums/member.enum';
import {
	assertQaUserConnection,
	assertQaUserIdentity,
	prepareQaUserLogin,
	qaLoginUser,
	qaUserPassword,
	qaUserPreservation,
	requireQaUserTarget,
	runQaUserLogin,
} from '../dev/development-user-login';
import { dependency } from './helpers';

describe('development USER login target guard (no database connection)', () => {
	it.each([
		undefined,
		'',
		'not-a-uri',
		'mongodb://127.0.0.1/GymFlow',
		'mongodb://127.0.0.1/production',
		'mongodb://127.0.0.1/gymflow_dev',
		'mongodb://127.0.0.1/',
		'mongodb://127.0.0.1/other',
		' mongodb://127.0.0.1/GymFlow_dev',
		'mongodb://127.0.0.1/GymFlow_dev?readPreference=secondary',
		'mongodb://127.0.0.1/GymFlow_dev?w=0',
	])('refuses target %s before connecting', async (MONGO_DEV) => {
		expect(() => requireQaUserTarget({ MONGO_DEV })).toThrow();
		await expect(runQaUserLogin({ MONGO_DEV }, true)).rejects.toThrow();
	});
	it.each(['production', ' PRODUCTION '])('refuses environment %s', (NODE_ENV) => {
		expect(() => requireQaUserTarget({ NODE_ENV, MONGO_DEV: 'mongodb://127.0.0.1/GymFlow_dev' })).toThrow();
	});
	it('accepts exact GymFlow_dev and refuses a production alias', () => {
		const MONGO_DEV = 'mongodb://127.0.0.1/GymFlow_dev';
		expect(requireQaUserTarget({ MONGO_DEV })).toBe(MONGO_DEV);
		expect(() => requireQaUserTarget({ MONGO_DEV, MONGO_PROD: MONGO_DEV })).toThrow();
	});
	it.each([
		{ name: 'GymFlow', db: { databaseName: 'GymFlow' } },
		{ name: 'GymFlow_dev', db: { databaseName: 'GymFlow' } },
		{ name: 'other', db: { databaseName: 'GymFlow_dev' } },
	])('refuses mismatched connected database metadata', (connection) => {
		expect(() =>
			assertQaUserConnection(dependency<Connection>(connection), { MONGO_DEV: 'mongodb://127.0.0.1/GymFlow_dev' }),
		).toThrow();
	});
	it('uses a credential accepted by the current real LoginInput', () => {
		expect(
			validateSync(
				Object.assign(new LoginInput(), { memberNick: qaLoginUser.memberNick, memberPassword: qaUserPassword }),
			),
		).toHaveLength(0);
	});
});

// Every automated write belongs to this owned loopback replica set. No dotenv/app bootstrap.
describe('dedicated fictional USER login on disposable GymFlow_dev', () => {
	let repl: MongoMemoryReplSet, connection: Connection, env: NodeJS.ProcessEnv, auth: AuthService;
	let members: Model<Member>, oldPassword: string;
	let db: NonNullable<Connection['db']>;
	const programId = new Types.ObjectId('6aea0fd22e3897dc484b43d1');
	const trainerId = new Types.ObjectId('35967ff0df3e30b94b067009');
	const gymId = new Types.ObjectId('6ae59273fa63c8fdc03e4124');
	beforeAll(async () => {
		repl = await MongoMemoryReplSet.create({
			binary: { version: '8.2.6', downloadDir: resolve('.tmp/mongodb-binaries') },
			replSet: { count: 1, ip: '127.0.0.1', storageEngine: 'wiredTiger' },
		});
		env = {
			NODE_ENV: 'test',
			MONGO_DEV: repl.getUri('GymFlow_dev'),
			SECRET_TOKEN: randomBytes(48).toString('base64'),
			SECRET_REFRESH_TOKEN: randomBytes(48).toString('base64'),
		};
		if (!/^mongodb:\/\/127\.0\.0\.1:\d+\/GymFlow_dev(?:\?|$)/.test(env.MONGO_DEV!))
			throw new Error('Owned loopback fixture URI required');
		connection = await createConnection(env.MONGO_DEV!, { autoIndex: false, autoCreate: false }).asPromise();
		db = connection.db!;
		members = connection.model<Member>('Member', MemberSchema);
		type Session = ConstructorParameters<typeof AuthService>[2] extends Model<infer Row> ? Row : never;
		const sessions = connection.model<Session>('AuthSession', AuthSessionSchema);
		auth = new AuthService(new JwtService(), members, sessions, new ConfigService(env));
		oldPassword = await auth.hashPassword('Preserved1!');
	}, 120000);
	afterAll(async () => {
		await connection?.close();
		await repl?.stop();
	});
	beforeEach(async () => {
		await db.dropDatabase();
		await members.createIndexes();
		await connection.model('AuthSession').createIndexes();
		await members.create([
			{
				_id: new Types.ObjectId('6ae6ece3f321162ff6f181d2'),
				memberNick: 'Artur',
				memberPhone: 'isolated-user',
				memberPassword: oldPassword,
			},
			{
				_id: trainerId,
				memberNick: 'g4f_jiwon',
				memberPhone: 'isolated-trainer',
				memberPassword: oldPassword,
				memberType: MemberType.TRAINER,
			},
			{
				memberNick: 'Admin',
				memberPhone: 'isolated-admin',
				memberPassword: oldPassword,
				memberType: MemberType.ADMIN,
			},
		]);
		await db.collection('gyms').insertOne({ _id: gymId, gymName: 'Haeon Training Suyeong', gymStatus: 'ACTIVE' });
		await db.collection('programs').insertOne({
			_id: programId,
			memberId: trainerId,
			programName: 'Revoked Venue QA Program',
			programStatus: 'ACTIVE',
			gymId,
			programLocation: 'BUSAN',
			programAddress: 'Preserved fictional address',
			__v: 0,
		});
		await db.collection('trainerGymAccesses').insertOne({
			_id: new Types.ObjectId('6aea0fd12e3897dc484b43c1'),
			trainerId,
			gymId,
			status: 'REVOKED',
			revocationReason: 'Preserved manual QA revocation',
			revokedAt: new Date('2026-11-03'),
			__v: 7,
		});
		for (const name of ['reservations', 'reviews', 'trainerSchedules', 'trainerApplications', 'notifications'])
			await db.createCollection(name);
	});
	it('preview is read-only and does not create Members, sessions or indexes', async () => {
		const before = await qaUserPreservation(connection, env);
		expect(await prepareQaUserLogin(connection, env)).toMatchObject({
			applied: false,
			created: 0,
			reused: 0,
			wouldCreate: true,
			preserved: true,
			sessionsCreated: 0,
			verification: null,
		});
		expect(await db.collection('members').countDocuments()).toBe(3);
		expect(await db.collection('authSessions').countDocuments()).toBe(0);
		expect(await qaUserPreservation(connection, env)).toBe(before);
	});
	it('creates exactly one ACTIVE USER with real bcrypt, login, identity and schema defaults', async () => {
		const before = await qaUserPreservation(connection, env);
		const result = await prepareQaUserLogin(connection, env, true);
		expect(result).toMatchObject({
			created: 1,
			reused: 0,
			wouldCreate: false,
			role: 'USER',
			status: 'ACTIVE',
			preserved: true,
			sessionsCreated: 0,
			verification: { login: true, wrongPasswordRejected: true, identity: true, userRole: true },
		});
		const stored = await db.collection('members').findOne({ _id: qaLoginUser._id });
		expect(stored).toMatchObject({ ...qaLoginUser, memberPrograms: 0, memberPoints: 0, __v: 0 });
		expect(stored!.memberPassword).toMatch(/^\$2[aby]\$\d{2}\$/);
		expect(stored!.memberPassword).not.toBe(qaUserPassword);
		expect(await auth.comparePasswords(qaUserPassword, stored!.memberPassword as string)).toBe(true);
		expect(await auth.comparePasswords('WrongQA000!', stored!.memberPassword as string)).toBe(false);
		expect(stored!.createdAt).toBeInstanceOf(Date);
		expect(await db.collection('members').countDocuments()).toBe(4);
		expect(await db.collection('authSessions').countDocuments()).toBe(0);
		expect(await qaUserPreservation(connection, env)).toBe(before);
		expect(JSON.stringify(result)).not.toContain(qaUserPassword);
		expect(JSON.stringify(result)).not.toContain(stored!.memberPassword);
	});
	it('second apply and existing-account preview perform no writes or rehashing', async () => {
		await prepareQaUserLogin(connection, env, true);
		const before = mongo.BSON.serialize((await db.collection('members').findOne({ _id: qaLoginUser._id }))!);
		const preserved = await qaUserPreservation(connection, env);
		const hash = jest.spyOn(AuthService.prototype, 'hashPassword');
		const insert = jest.spyOn(members.collection, 'insertOne');
		const update = jest.spyOn(members.collection, 'updateOne');
		try {
			for (const apply of [true, false]) {
				expect(await prepareQaUserLogin(connection, env, apply)).toMatchObject({
					created: 0,
					reused: 1,
					wouldCreate: false,
					preserved: true,
					sessionsCreated: 0,
					verification: { login: true, wrongPasswordRejected: true },
				});
			}
			expect(hash).not.toHaveBeenCalled();
			expect(insert).not.toHaveBeenCalled();
			expect(update).not.toHaveBeenCalled();
		} finally {
			hash.mockRestore();
			insert.mockRestore();
			update.mockRestore();
		}
		expect(mongo.BSON.serialize((await db.collection('members').findOne({ _id: qaLoginUser._id }))!)).toEqual(before);
		expect(await qaUserPreservation(connection, env)).toBe(preserved);
		expect(await db.collection('members').countDocuments({ memberNick: qaLoginUser.memberNick })).toBe(1);
	});
	it.each([
		{ memberType: 'ADMIN' },
		{ memberType: 'TRAINER' },
		{ memberStatus: 'BLOCK' },
		{ memberStatus: 'DELETE' },
		{ memberNick: 'someone' },
		{ memberPhone: 'unknown' },
		{ memberFullName: 'Unknown Person' },
		{ memberDesc: 'unknown provenance' },
		{ memberAuthType: 'TELEGRAM' },
	])('preserves unexpected existing identity %j without promotion/reset', async (change) => {
		await db.collection('members').insertOne({ ...qaLoginUser, memberPassword: oldPassword, ...change });
		const before = await db.collection('members').find().sort({ _id: 1 }).toArray();
		await expect(prepareQaUserLogin(connection, env, true)).rejects.toThrow('Unexpected QA USER');
		expect(await db.collection('members').find().sort({ _id: 1 }).toArray()).toEqual(before);
	});
	it.each(['nickname', 'phone', 'multiple'])('refuses an unrelated %s collision without writes', async (kind) => {
		if (kind === 'nickname' || kind === 'multiple')
			await db.collection('members').insertOne({ memberNick: qaLoginUser.memberNick, memberPhone: 'collision-nick' });
		if (kind === 'phone' || kind === 'multiple')
			await db.collection('members').insertOne({ memberNick: 'collision-phone', memberPhone: qaLoginUser.memberPhone });
		const before = await qaUserPreservation(connection, env);
		await expect(prepareQaUserLogin(connection, env, true)).rejects.toThrow(/collision|Unexpected QA USER/);
		expect(await qaUserPreservation(connection, env)).toBe(before);
		expect(await db.collection('members').findOne({ _id: qaLoginUser._id })).toBeNull();
	});
	it('refuses an existing different password rather than resetting it', async () => {
		await db.collection('members').insertOne({ ...qaLoginUser, memberPassword: oldPassword });
		await expect(prepareQaUserLogin(connection, env, true)).rejects.toThrow('no password reset');
		expect((await db.collection('members').findOne({ _id: qaLoginUser._id }))!.memberPassword).toBe(oldPassword);
	});
	it('refuses missing/plaintext identities and missing unique indexes', async () => {
		expect(() => assertQaUserIdentity(null)).toThrow();
		expect(() => assertQaUserIdentity({ ...qaLoginUser, memberPassword: qaUserPassword })).toThrow();
		await db.collection('members').dropIndex('memberNick_1');
		const before = await qaUserPreservation(connection, env);
		await expect(prepareQaUserLogin(connection, env, true)).rejects.toThrow('unique Member');
		expect(await qaUserPreservation(connection, env)).toBe(before);
	});
	it('preserves Artur, Jiwon, Admin, revoked history, Program, Reservations, Reviews and schedules byte-for-byte', async () => {
		const before = await qaUserPreservation(connection, env);
		const program = await db.collection('programs').findOne({ _id: programId });
		const accesses = await db.collection('trainerGymAccesses').find().toArray();
		await prepareQaUserLogin(connection, env, true);
		await prepareQaUserLogin(connection, env, true);
		expect(await qaUserPreservation(connection, env)).toBe(before);
		expect(await db.collection('programs').findOne({ _id: programId })).toEqual(program);
		expect(await db.collection('trainerGymAccesses').find().toArray()).toEqual(accesses);
		expect(await db.collection('trainerGymAccesses').countDocuments({ trainerId, gymId, status: 'APPROVED' })).toBe(0);
		expect(await db.collection('reservations').countDocuments({ programId })).toBe(0);
		expect(await db.collection('trainerSchedules').countDocuments()).toBe(0);
	});
	it('real session token resolves the USER and passes the actual Reservation guard without executing a booking', async () => {
		await prepareQaUserLogin(connection, env, true);
		const service = new MemberService(members, undefined!, auth, undefined!, undefined!);
		const loggedIn = await service.login({ memberNick: qaLoginUser.memberNick, memberPassword: qaUserPassword });
		// Sessions/tokens exist only on this owned disposable database, never application GymFlow_dev.
		const receipt = await auth.createSession(loggedIn);
		const resolved = await auth.verifyToken(receipt.accessToken);
		expect(String(resolved._id)).toBe(String(qaLoginUser._id));
		expect(resolved.memberType).toBe(MemberType.USER);
		const guard = new RolesGuard(new Reflector(), auth);
		const req: { headers: { authorization: string }; body: { authMember?: Member } } = {
			headers: { authorization: 'Bearer ' + receipt.accessToken },
			body: {},
		};
		const context = (resolver: object, method: string) =>
			dependency<ExecutionContext>({
				getHandler: () => Object.getOwnPropertyDescriptor(resolver, method)!.value as object,
				getClass: () => ReservationResolver,
				getArgs: () => [null, {}, { req }, {}],
				getType: () => 'graphql',
			});
		await expect(guard.canActivate(context(ReservationResolver.prototype, 'createReservation'))).resolves.toBe(true);
		expect(String(req.body.authMember!._id)).toBe(String(qaLoginUser._id));
		await expect(guard.canActivate(context(ProgramResolver.prototype, 'createProgram'))).rejects.toThrow(
			'Role not permitted',
		);
		await expect(guard.canActivate(context(MemberResolver.prototype, 'updateMemberByAdmin'))).rejects.toThrow(
			'Role not permitted',
		);
		expect(await db.collection('reservations').countDocuments()).toBe(0);
		expect((await members.findById(qaLoginUser._id).lean().exec())!.memberStatus).toBe(MemberStatus.ACTIVE);
	});
});
