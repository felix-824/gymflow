import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Connection, createConnection, Types } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { AuthService } from '../src/components/auth/auth.service';
import MemberSchema from '../src/schemas/Member.model';
import AuthSessionSchema from '../src/schemas/AuthSession.model';
import { Member } from '../src/libs/dto/member/member';
import {
	assertQaLoginConnection,
	assertQaLoginTrainer,
	prepareQaTrainerLogin,
	qaLoginPassword,
	qaLoginPreservation,
	qaLoginTrainer,
	QaLoginAuthSession,
	requireQaLoginTarget,
	runQaTrainerLogin,
} from '../dev/development-trainer-login';
import { dependency } from './helpers';

describe('development trainer login target guard (no database connection)', () => {
	it.each([
		undefined,
		'',
		'not-a-uri',
		'mongodb://127.0.0.1/GymFlow',
		'mongodb://127.0.0.1/gymflow_dev',
		'mongodb://127.0.0.1/',
		'mongodb://127.0.0.1/other',
		' mongodb://127.0.0.1/GymFlow_dev',
		'mongodb://127.0.0.1/GymFlow_dev?readPreference=secondary',
		'mongodb://127.0.0.1/GymFlow_dev?w=0',
	])('refuses target %s before connecting', async (MONGO_DEV) => {
		expect(() => requireQaLoginTarget({ MONGO_DEV })).toThrow();
		await expect(runQaTrainerLogin({ MONGO_DEV }, true)).rejects.toThrow();
	});
	it.each(['production', ' PRODUCTION '])('refuses environment %s', (NODE_ENV) => {
		expect(() => requireQaLoginTarget({ NODE_ENV, MONGO_DEV: 'mongodb://127.0.0.1/GymFlow_dev' })).toThrow();
	});
	it('accepts exact GymFlow_dev but refuses a production alias', () => {
		const MONGO_DEV = 'mongodb://127.0.0.1/GymFlow_dev';
		expect(requireQaLoginTarget({ MONGO_DEV })).toBe(MONGO_DEV);
		expect(() => requireQaLoginTarget({ MONGO_DEV, MONGO_PROD: MONGO_DEV })).toThrow();
	});
	it.each([
		{ name: 'GymFlow', db: { databaseName: 'GymFlow' } },
		{ name: 'GymFlow_dev', db: { databaseName: 'GymFlow' } },
		{ name: 'other', db: { databaseName: 'GymFlow_dev' } },
	])('rejects mismatched connected database metadata', (connection) => {
		expect(() =>
			assertQaLoginConnection(dependency<Connection>(connection), { MONGO_DEV: 'mongodb://127.0.0.1/GymFlow_dev' }),
		).toThrow();
	});
});

// Owned loopback replica set only. No dotenv/application configuration or application bootstrap is loaded.
describe('single fictional trainer credential on isolated GymFlow_dev', () => {
	let repl: MongoMemoryReplSet, connection: Connection, env: NodeJS.ProcessEnv, auth: AuthService;
	let oldPassword: string;
	let db: NonNullable<Connection['db']>;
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
			throw new Error('Owned fixture URI required');
		connection = await createConnection(env.MONGO_DEV!, { autoIndex: false, autoCreate: false }).asPromise();
		db = connection.db!;
		auth = new AuthService(
			new JwtService(),
			connection.model<Member>('Member', MemberSchema),
			connection.model<QaLoginAuthSession>('AuthSession', AuthSessionSchema),
			new ConfigService(env),
		);
		oldPassword = await auth.hashPassword('Discarded1!');
	}, 120000);
	afterAll(async () => {
		await connection?.close();
		await repl?.stop();
	});
	beforeEach(async () => {
		await db.dropDatabase();
		await db.collection('members').insertOne({
			...qaLoginTrainer,
			memberPassword: oldPassword,
			memberImage: 'preserved.png',
			memberPrograms: 2,
			__v: 9,
			createdAt: new Date('2026-01-01'),
			updatedAt: new Date('2026-01-02'),
		});
		await db.collection('members').insertOne({
			_id: new Types.ObjectId(),
			memberNick: 'unrelated',
			memberPassword: oldPassword,
			memberType: 'USER',
			memberStatus: 'ACTIVE',
		});
		const gymId = new Types.ObjectId();
		await db.collection('gyms').insertOne({ _id: gymId, gymName: 'Isolated fictional venue', gymStatus: 'ACTIVE' });
		for (const status of ['PENDING', 'APPROVED', 'REJECTED', 'REVOKED'])
			await db.collection('trainerGymAccesses').insertOne({
				_id: new Types.ObjectId(),
				trainerId: qaLoginTrainer._id,
				gymId,
				relationshipType: 'FACILITY_PERMISSION',
				status,
				requestNote: 'Preserved fixture request note.',
				createdAt: new Date(),
				rejectionReason: status === 'REJECTED' ? 'Preserved reason' : null,
				revocationReason: status === 'REVOKED' ? 'Preserved reason' : null,
			});
		for (const name of [
			'programs',
			'reservations',
			'reviews',
			'trainerSchedules',
			'trainerApplications',
			'programCreateRequests',
			'authSessions',
			'notifications',
		])
			await db
				.collection(name)
				.insertOne({ _id: new Types.ObjectId(), fixture: 'unchanged', expiresAt: new Date('2099-01-01') });
	});
	it('preview identifies the exact fixture and changes no data or indexes', async () => {
		const before = await qaLoginPreservation(connection, env);
		const member = await db.collection('members').findOne({ _id: qaLoginTrainer._id });
		const indexes = await db.collection('members').listIndexes().toArray();
		const result = await prepareQaTrainerLogin(connection, env);
		expect(result).toMatchObject({
			applied: false,
			changed: false,
			wouldChange: true,
			loginIdentifier: 'g4f_jiwon',
			preserved: true,
			sessionsCreated: 0,
		});
		expect(await qaLoginPreservation(connection, env)).toBe(before);
		expect(await db.collection('members').findOne({ _id: qaLoginTrainer._id })).toEqual(member);
		expect(await db.collection('members').listIndexes().toArray()).toEqual(indexes);
	});
	it.each([
		{ memberType: 'USER' },
		{ memberType: 'ADMIN' },
		{ memberStatus: 'BLOCK' },
		{ memberStatus: 'DELETE' },
		{ memberNick: 'manual-user' },
		{ memberFullName: 'Unknown Trainer' },
		{ memberPhone: 'unknown-phone' },
		{ memberDesc: 'unknown source' },
		{ memberAuthType: 'TELEGRAM' },
	])('refuses changed fixture provenance/role/status %j', async (change) => {
		await db.collection('members').updateOne({ _id: qaLoginTrainer._id }, { $set: change });
		const before = await qaLoginPreservation(connection, env);
		await expect(prepareQaTrainerLogin(connection, env, true)).rejects.toThrow('fictional ACTIVE Jiwon');
		expect(await qaLoginPreservation(connection, env)).toBe(before);
		expect((await db.collection('members').findOne({ _id: qaLoginTrainer._id }))!.memberPassword).toBe(oldPassword);
	});
	it('refuses missing, unknown-ID and plaintext credential accounts', async () => {
		expect(() => assertQaLoginTrainer(null)).toThrow();
		expect(() =>
			assertQaLoginTrainer({
				...qaLoginTrainer,
				_id: new Types.ObjectId(),
				memberPassword: oldPassword,
			}),
		).toThrow();
		expect(() => assertQaLoginTrainer({ ...qaLoginTrainer, memberPassword: qaLoginPassword })).toThrow();
		await db.collection('members').deleteOne({ _id: qaLoginTrainer._id });
		await expect(prepareQaTrainerLogin(connection, env, true)).rejects.toThrow();
	});
	it('uses real auth hashing; valid/invalid service login and owner history preserve every other byte', async () => {
		const before = await qaLoginPreservation(connection, env);
		const result = await prepareQaTrainerLogin(connection, env, true);
		expect(result).toMatchObject({
			applied: true,
			changed: true,
			preserved: true,
			sessionsCreated: 0,
			verification: {
				login: true,
				wrongPasswordRejected: true,
				identity: true,
				ownerAccessRead: true,
				accessCount: 4,
				statuses: { PENDING: 1, APPROVED: 1, REJECTED: 1, REVOKED: 1 },
			},
		});
		const stored = (await db.collection<{ memberPassword: string }>('members').findOne({ _id: qaLoginTrainer._id }))!
			.memberPassword;
		expect(stored).not.toBe(qaLoginPassword);
		expect(stored).toMatch(/^\$2[aby]\$/);
		expect(await auth.comparePasswords(qaLoginPassword, stored)).toBe(true);
		expect(await auth.comparePasswords('WrongQA000!', stored)).toBe(false);
		expect(await qaLoginPreservation(connection, env)).toBe(before);
		expect(JSON.stringify(result)).not.toContain(stored);
	});
	it('second execution is byte-identical, without hashing again or creating Members/sessions', async () => {
		await prepareQaTrainerLogin(connection, env, true);
		const member = await db.collection('members').findOne({ _id: qaLoginTrainer._id });
		const before = await qaLoginPreservation(connection, env);
		const hash = jest.spyOn(AuthService.prototype, 'hashPassword');
		try {
			expect(await prepareQaTrainerLogin(connection, env, true)).toMatchObject({
				changed: false,
				alreadyUsable: true,
				preserved: true,
				sessionsCreated: 0,
			});
			expect(hash).not.toHaveBeenCalled();
		} finally {
			hash.mockRestore();
		}
		expect(await db.collection('members').findOne({ _id: qaLoginTrainer._id })).toEqual(member);
		expect(await qaLoginPreservation(connection, env)).toBe(before);
		expect(await db.collection('members').countDocuments()).toBe(2);
		expect(await db.collection('authSessions').countDocuments()).toBe(1);
	});
});
