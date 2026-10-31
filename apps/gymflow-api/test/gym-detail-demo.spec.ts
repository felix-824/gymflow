import { Connection, createConnection, mongo } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import {
	gymDemoCopies,
	gymDemoPlans,
	gymDemoProgram,
	gymDemoProgramId,
	jiwonId,
	jiwonPrograms,
	lucaId,
	lucaOriginalProgram,
	naruId,
	portrait,
	polishGymDemos,
	seedGymDemo,
	verifyGymDemoAssets,
} from '../dev/gym-detail-demo';
import { assertDemoConnection, requireDemoTarget } from '../dev/home-trainer-demo';
import { trainerGymStages } from '../src/libs/gym.aggregation';

describe('G6H target and immutable local assets', () => {
	test.each(['production', ' Production '])('refuses %s before accessing assets or connecting', async (NODE_ENV) => {
		await expect(polishGymDemos({ NODE_ENV, MONGO_DEV: 'mongodb://localhost/GymFlow_dev' }, true)).rejects.toThrow(
			'non-production',
		);
	});
	test.each(['GymFlow', 'test', 'gymflow_dev', ''])('refuses target %s', (name) => {
		expect(() => requireDemoTarget({ MONGO_DEV: 'mongodb://localhost/' + name })).toThrow();
	});
	test('actual DB and configured production alias are independently guarded', () => {
		expect(() =>
			assertDemoConnection({ name: 'GymFlow', db: { databaseName: 'GymFlow' } } as Connection, {
				MONGO_DEV: 'mongodb://localhost/GymFlow_dev',
			}),
		).toThrow();
		expect(() =>
			requireDemoTarget({ MONGO_DEV: 'mongodb://localhost/GymFlow_dev', MONGO_PROD: 'mongodb://other/GymFlow_dev' }),
		).toThrow();
	});
	test('six distinct primary images satisfy Gym upload paths; coherent short galleries', () => {
		expect(new Set(gymDemoPlans.map((plan) => plan.images[0])).size).toBe(6);
		for (const gym of gymDemoPlans) {
			expect(gym.images.length).toBeGreaterThan(0);
			expect(gym.images.length).toBeLessThanOrEqual(5);
			for (const image of gym.images)
				expect(image).toMatch(
					/^uploads\/gym\/[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.(jpg|png|webp)$/,
				);
		}
		expect(gymDemoPlans[1].images).toEqual(gymDemoCopies.slice(0, 2).map((asset) => asset.destination));
		expect(new Set(gymDemoCopies.map((asset) => asset.destination)).size).toBe(5);
	});
	test('missing or changed approved sources refuse the operation', async () => {
		const root = await mkdtemp(path.join(tmpdir(), 'gymflow-g6h-assets-'));
		try {
			await expect(verifyGymDemoAssets({ UPLOAD_ROOT: root })).rejects.toThrow();
			await mkdir(path.join(root, 'program'));
			await writeFile(path.join(root, gymDemoCopies[0].source.slice('uploads/'.length)), Buffer.from('unapproved'));
			await expect(verifyGymDemoAssets({ UPLOAD_ROOT: root })).rejects.toThrow();
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});
});

// Own disposable replica set only. These tests never read application connection values.
describe('G6H transaction, fixture preservation and derived public relationships', () => {
	let repl: MongoMemoryReplSet, connection: Connection, env: NodeJS.ProcessEnv;
	const names = [
		'gyms',
		'members',
		'programs',
		'reservations',
		'reviews',
		'likes',
		'views',
		'boardArticles',
		'authSessions',
	];
	const snapshot = async () =>
		mongo.BSON.EJSON.stringify(
			await Promise.all(
				names.map(async (name) => ({
					name,
					rows: await connection.db!.collection(name).find().sort({ _id: 1 }).toArray(),
				})),
			),
			{ relaxed: false },
		);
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
		for (const name of names) await connection.db!.createCollection(name);
		await connection.db!.collection('gyms').insertMany(
			gymDemoPlans.map((gym) => ({
				_id: gym._id,
				gymName: gym.gymName,
				gymLocation: gym.gymLocation,
				gymAddress: gym.gymAddress,
				gymStatus: 'ACTIVE',
				gymImages: gym.before,
				gymDesc: 'Fictional GymFlow development venue.',
				gymRevision: 1,
				__v: 1,
				deletedAt: null,
				amenities: [],
				openingHours: null,
				gymPhone: null,
				createdAt: new Date('2026-10-31'),
				updatedAt: new Date('2026-10-31'),
			})),
		);
		await connection.db!.collection('members').insertMany([
			{
				_id: jiwonId,
				memberNick: 'g4f_jiwon',
				memberFullName: 'Jiwon Baek',
				memberType: 'TRAINER',
				memberStatus: 'ACTIVE',
				memberDesc: 'Isolated GymFlow G4F development identity.',
				memberPrograms: 2,
				memberImage: '',
				secretPreserved: 'existing',
				__v: 0,
			},
			{
				_id: lucaId,
				memberNick: 'luca_marin',
				memberFullName: 'Luca Marin',
				memberType: 'TRAINER',
				memberStatus: 'ACTIVE',
				memberImage: 'uploads/member/0d51cfb7-4da8-42cf-a1d3-5e7d6d87a015.png',
				memberPrograms: 1,
				memberRank: 16,
			},
			{ memberNick: 'g5_qa_trainer', preserved: true },
		]);
		const base = gymDemoProgram();
		await connection.db!.collection('programs').insertMany([
			{
				...base,
				_id: jiwonPrograms[0],
				programName: 'Controlled Movement Pilates',
				memberId: jiwonId,
				gymId: gymDemoPlans[0]._id,
				programAddress: gymDemoPlans[0].gymAddress,
			},
			{ ...base, _id: jiwonPrograms[1], programName: 'Mobility and Movement Practice', memberId: jiwonId },
			{
				...base,
				_id: lucaOriginalProgram,
				programName: 'Everyday Strength Personal Training',
				gymId: gymDemoPlans[0]._id,
				programAddress: gymDemoPlans[0].gymAddress,
			},
		]);
		for (const name of names.filter((name) => !['gyms', 'members', 'programs'].includes(name)))
			await connection.db!.collection(name).insertOne({ preserved: true });
	});
	afterAll(async () => {
		await connection?.close();
		await repl?.stop();
	});
	test('preview writes nothing and reports the exact plan', async () => {
		const before = await snapshot();
		expect(await seedGymDemo(connection, env)).toMatchObject({
			applied: false,
			created: 0,
			updated: 0,
			plannedCreate: 1,
			plannedUpdate: 8,
		});
		expect(await snapshot()).toBe(before);
	});
	test('creates one physical offering, enriches only target fields, derives two trainers and reruns without writes', async () => {
		const originalPrograms = await connection.db!.collection('programs').find().sort({ _id: 1 }).toArray();
		const jiwon = await connection.db!.collection('members').findOne({ _id: jiwonId });
		const gyms = await connection.db!.collection('gyms').find().sort({ _id: 1 }).toArray();
		const preserved = await Promise.all(names.slice(3).map((name) => connection.db!.collection(name).find().toArray()));
		expect(await seedGymDemo(connection, env, true)).toMatchObject({
			created: 1,
			updated: 8,
			reused: 0,
			conflicted: 0,
			skipped: 0,
		});
		expect(
			await connection
				.db!.collection('programs')
				.find({ _id: { $ne: gymDemoProgramId } })
				.sort({ _id: 1 })
				.toArray(),
		).toEqual(originalPrograms);
		expect(await connection.db!.collection('members').findOne({ _id: jiwonId })).toEqual({
			...jiwon,
			memberImage: portrait,
		});
		for (const gym of gyms) {
			const current = await connection.db!.collection('gyms').findOne({ _id: gym._id });
			expect(current).toEqual({
				...gym,
				gymImages: gymDemoPlans.find((item) => item._id.equals(gym._id))!.images,
				gymRevision: 2,
				__v: gym._id.equals(naruId) ? 3 : 2,
				updatedAt: expect.any(Date) as unknown,
			});
		}
		expect(await Promise.all(names.slice(3).map((name) => connection.db!.collection(name).find().toArray()))).toEqual(
			preserved,
		);
		const linked = await connection.db!.collection('programs').find({ gymId: naruId }).toArray();
		expect(linked).toHaveLength(2);
		for (const program of linked) {
			expect(program.programLocation).toBe('SEOUL');
			expect(program.programAddress).toBe(gymDemoPlans[1].gymAddress);
			expect(program.programType).not.toBe('ONLINE');
		}
		const trainers = await connection
			.db!.collection('members')
			.aggregate([{ $match: { memberType: 'TRAINER', memberStatus: 'ACTIVE' } }, ...trainerGymStages(naruId)])
			.toArray();
		expect(trainers.map((member) => String(member._id)).sort()).toEqual([jiwonId, lucaId].map(String).sort());
		expect(trainers.every((member) => !('gymId' in member))).toBe(true);
		expect(trainers.find((member) => String(member._id) === String(lucaId))?.memberPrograms).toBe(2);
		const inserted = await connection.db!.collection('programs').findOne({ _id: gymDemoProgramId });
		expect(inserted).toMatchObject({
			programRevision: 0,
			programLikes: 0,
			programViews: 0,
			programRank: 0,
			createdAt: expect.any(Date) as unknown,
			updatedAt: expect.any(Date) as unknown,
			__v: 0,
		});
		const after = await snapshot();
		expect(await seedGymDemo(connection, env, true)).toMatchObject({
			created: 0,
			updated: 0,
			reused: 9,
			plannedCreate: 0,
			plannedUpdate: 0,
		});
		expect(await snapshot()).toBe(after);
	});
	test.each(['portrait', 'gallery', 'status', 'count', 'address', 'title', 'identity'])(
		'fails closed on %s conflict before any writes',
		async (kind) => {
			if (kind === 'portrait')
				await connection
					.db!.collection('members')
					.updateOne({ _id: jiwonId }, { $set: { memberImage: 'uploads/member/custom.png' } });
			if (kind === 'gallery')
				await connection
					.db!.collection('gyms')
					.updateOne({ _id: naruId }, { $set: { gymImages: [gymDemoPlans[3].images[0]] } });
			if (kind === 'status')
				await connection.db!.collection('members').updateOne({ _id: lucaId }, { $set: { memberStatus: 'BLOCK' } });
			if (kind === 'count')
				await connection.db!.collection('members').updateOne({ _id: lucaId }, { $set: { memberPrograms: 99 } });
			if (kind === 'address')
				await connection.db!.collection('gyms').updateOne({ _id: naruId }, { $set: { gymAddress: 'Changed address' } });
			if (kind === 'title')
				await connection.db!.collection('programs').insertOne({ programName: gymDemoProgram().programName });
			if (kind === 'identity')
				await connection
					.db!.collection('members')
					.updateOne({ _id: jiwonId }, { $set: { memberFullName: 'Changed identity' } });
			const before = await snapshot();
			await expect(seedGymDemo(connection, env, true)).rejects.toThrow(/conflict|collision|edited/);
			expect(await snapshot()).toBe(before);
		},
	);
	test('deterministic Program ID collision is preserved', async () => {
		await connection.db!.collection('programs').insertOne({ _id: gymDemoProgramId, programName: 'Unrelated' });
		const before = await snapshot();
		await expect(seedGymDemo(connection, env, true)).rejects.toThrow('collision');
		expect(await snapshot()).toBe(before);
	});
	test('a real database rejection after gallery/portrait writes rolls back the entire transaction', async () => {
		await connection.db!.command({
			collMod: 'programs',
			validator: { mustNotBeInserted: { $eq: true } },
			validationLevel: 'strict',
		});
		const before = await snapshot();
		await expect(seedGymDemo(connection, env, true)).rejects.toThrow();
		expect(await snapshot()).toBe(before);
	});
	test('wrong actual database refuses all operations', async () => {
		const wrong = connection.useDb('GymFlow_wrong_test');
		await expect(seedGymDemo(wrong, env, true)).rejects.toThrow('exactly GymFlow_dev');
		expect(await wrong.db!.listCollections().toArray()).toEqual([]);
	});
});
