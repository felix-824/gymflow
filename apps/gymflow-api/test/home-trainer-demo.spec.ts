import { createConnection, Connection, mongo } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import {
	assertDemoConnection,
	demoId,
	demoTrainers,
	requireDemoTarget,
	seedHomeTrainers,
	verifyExistingDemo,
} from '../dev/home-trainer-demo';

describe('homepage demo production guard', () => {
	test.each(['production', ' Production '])('refuses %s', (NODE_ENV) => {
		expect(() => requireDemoTarget({ NODE_ENV, MONGO_DEV: 'mongodb://localhost/GymFlow_dev' })).toThrow();
	});
	test.each(['GymFlow', 'test', 'gymflow_dev', ''])('refuses database %s', (database) => {
		expect(() => requireDemoTarget({ MONGO_DEV: 'mongodb://localhost/' + database })).toThrow();
	});
	test('requires explicit target isolated from production', () => {
		expect(() => requireDemoTarget({})).toThrow();
		expect(() =>
			requireDemoTarget({ MONGO_DEV: 'mongodb://localhost/GymFlow_dev', MONGO_PROD: 'mongodb://other/GymFlow_dev' }),
		).toThrow();
		expect(requireDemoTarget({ MONGO_DEV: 'mongodb://localhost/GymFlow_dev' })).toContain('/GymFlow_dev');
	});
	test('rejects an actual connected database mismatch', () => {
		expect(() =>
			assertDemoConnection({ name: 'GymFlow', db: { databaseName: 'GymFlow' } } as Connection, {
				MONGO_DEV: 'mongodb://localhost/GymFlow_dev',
			}),
		).toThrow();
	});
	test('stable identities, distinct portraits and deterministic modest ranks', () => {
		expect(demoId('member:daniel-park').equals(demoId('member:daniel-park'))).toBe(true);
		expect(new Set(demoTrainers.map((trainer) => trainer.portrait)).size).toBe(4);
		expect(new Set(demoTrainers.map((trainer) => demoId('member:' + trainer.key).toString())).size).toBe(4);
		expect(demoTrainers.map((trainer) => trainer.rank)).toEqual([20, 18, 16, 14]);
	});
	test('never overwrites an existing identity or edited demo', () => {
		expect(verifyExistingDemo(null, { memberNick: 'demo' })).toBe(false);
		expect(() => verifyExistingDemo({ memberNick: 'other' }, { memberNick: 'demo' })).toThrow();
		expect(verifyExistingDemo({ memberNick: 'demo', memberViews: 1 }, { memberNick: 'demo' })).toBe(true);
	});
});

// Disposable replica set only; no .env loading or application bootstrap.
describe('homepage demo isolated persistence', () => {
	let repl: MongoMemoryReplSet;
	let connection: Connection;
	let env: NodeJS.ProcessEnv;
	const venue = {
		_id: new mongo.ObjectId('6ae59271fa63c8fdc03e40fc'),
		gymStatus: 'ACTIVE',
		gymLocation: 'SEOUL',
		gymAddress: '24 Seongsu-ro, Seoul',
	};
	beforeAll(async () => {
		repl = await MongoMemoryReplSet.create({
			binary: { version: '8.2.6', downloadDir: '.tmp/mongodb-binaries' },
			replSet: { count: 1 },
		});
		env = { NODE_ENV: 'test', MONGO_DEV: repl.getUri('GymFlow_dev') };
		connection = await createConnection(env.MONGO_DEV!, { autoCreate: false, autoIndex: false }).asPromise();
	}, 120000);
	beforeEach(async () => {
		await connection.db!.dropDatabase();
		for (const name of ['members', 'programs', 'gyms']) await connection.db!.createCollection(name);
		await connection.db!.collection('members').createIndex({ memberNick: 1 }, { unique: true });
		await connection.db!.collection('members').createIndex({ memberPhone: 1 }, { unique: true });
		await connection.db!.collection('gyms').insertOne(venue);
	});
	afterAll(async () => {
		await connection?.close();
		await repl?.stop();
	});
	test('preview writes nothing', async () => {
		const result = await seedHomeTrainers(connection, env);
		expect(result.applied).toBe(false);
		expect(await connection.db!.collection('members').countDocuments()).toBe(0);
		expect(await connection.db!.collection('programs').countDocuments()).toBe(0);
	});
	test('creates four complete trainers, coherent Programs and genuinely reuses them', async () => {
		const qa = { memberNick: 'g5_qa_trainer', memberType: 'TRAINER', memberStatus: 'ACTIVE', memberRank: 0 };
		await connection.db!.collection('members').insertOne(qa);
		const result = await seedHomeTrainers(connection, env, true);
		expect(result.membersCreated).toBe(4);
		expect(result.programsCreated).toBe(4);
		const trainers = await connection
			.db!.collection<{
				memberRank: number;
				memberType: string;
				memberStatus: string;
				memberImage: string;
				memberDesc: string;
				memberPassword: string;
				memberPrograms: number;
			}>('members')
			.find({ memberNick: { $ne: qa.memberNick } })
			.sort({ memberRank: -1 })
			.toArray();
		expect(trainers.map((trainer) => trainer.memberRank)).toEqual([20, 18, 16, 14]);
		for (const trainer of trainers) {
			expect(trainer.memberType).toBe('TRAINER');
			expect(trainer.memberStatus).toBe('ACTIVE');
			expect(trainer.memberImage).toMatch(/^uploads\/member\/.+\.png$/);
			expect(trainer.memberDesc.length).toBeGreaterThan(30);
			expect(trainer.memberPassword).toMatch(/^\$2[aby]\$/);
			expect(trainer.memberPrograms).toBe(
				await connection.db!.collection('programs').countDocuments({ memberId: trainer._id, programStatus: 'ACTIVE' }),
			);
		}
		const online = await connection.db!.collection('programs').findOne({ programType: 'ONLINE' });
		expect(online?.programLocation).toBe('ONLINE');
		expect(online?.gymId).toBeNull();
		const before = mongo.BSON.EJSON.stringify(
			await connection.db!.collection('members').find({}).sort({ _id: 1 }).toArray(),
		);
		const beforePrograms = mongo.BSON.EJSON.stringify(
			await connection.db!.collection('programs').find({}).sort({ _id: 1 }).toArray(),
		);
		const repeat = await seedHomeTrainers(connection, env, true);
		expect(repeat).toMatchObject({ membersCreated: 0, programsCreated: 0, membersReused: 4, programsReused: 4 });
		expect(
			mongo.BSON.EJSON.stringify(await connection.db!.collection('members').find({}).sort({ _id: 1 }).toArray()),
		).toBe(before);
		expect(
			mongo.BSON.EJSON.stringify(await connection.db!.collection('programs').find({}).sort({ _id: 1 }).toArray()),
		).toBe(beforePrograms);
		expect(await connection.db!.collection('gyms').findOne({ _id: venue._id })).toEqual(venue);
	});
	test('later collision rolls back earlier writes and preserves the colliding account', async () => {
		await connection.db!.collection('members').insertOne({ memberNick: 'mina_han', memberPhone: 'unrelated' });
		await expect(seedHomeTrainers(connection, env, true)).rejects.toThrow('another account');
		expect(await connection.db!.collection('members').countDocuments()).toBe(1);
		expect(await connection.db!.collection('programs').countDocuments()).toBe(0);
	});
	test('production environment is refused before any write', async () => {
		await expect(seedHomeTrainers(connection, { ...env, NODE_ENV: 'production' }, true)).rejects.toThrow();
		expect(await connection.db!.collection('members').countDocuments()).toBe(0);
	});
	test('missing venue refuses all writes', async () => {
		await connection.db!.collection('gyms').deleteMany({});
		await expect(seedHomeTrainers(connection, env, true)).rejects.toThrow('venue');
		expect(await connection.db!.collection('members').countDocuments()).toBe(0);
	});
});
