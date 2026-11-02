import 'reflect-metadata';
import { Connection, createConnection, Model, mongo, Types } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import {
	applyQaAccessFixture,
	assertQaAccessConnection,
	inspectQaAccessFixture,
	qaAccessMarker,
	qaAccessNote,
	qaAccessReviewerId,
	qaRevocationReason,
	requireQaAccessTarget,
} from '../dev/trainer-gym-access-qa';
import { fixtureIdentity, fixtureRequestId, gymPlan, programPlan } from '../dev/gym-qa-fixtures';
import { demoId, demoTrainers } from '../dev/home-trainer-demo';
import { gymDemoPlans, gymDemoProgram } from '../dev/gym-detail-demo';
import { criticalMongoIndexes } from '../src/database/mongo-readiness';
import MemberSchema from '../src/schemas/Member.model';
import GymSchema from '../src/schemas/Gym.model';
import ProgramSchema from '../src/schemas/Program.model';
import TrainerGymAccessSchema from '../src/schemas/TrainerGymAccess.model';
import { Member } from '../src/libs/dto/member/member';
import { Program } from '../src/libs/dto/program/program';
import { ProgramType } from '../src/libs/enums/program.enum';
import { Gym } from '../src/libs/dto/gym/gym';
import { TrainerGymAccess } from '../src/libs/dto/trainer-gym-access/trainer-gym-access';
import { TrainerGymAccessService } from '../src/components/trainer-gym-access/trainer-gym-access.service';
import { TrainerGymAccessAdminService } from '../src/components/trainer-gym-access/trainer-gym-access-admin.service';
import {
	TrainerGymAccessStatus as Status,
	TrainerGymRelationshipType as Relationship,
} from '../src/libs/enums/trainer-gym-access.enum';
import { dependency } from './helpers';

describe('development access fixture target guard without connections', () => {
	it.each([
		undefined,
		'',
		'mongodb://127.0.0.1/GymFlow',
		'mongodb://127.0.0.1/gymflow_dev',
		'mongodb://127.0.0.1/',
		'not-a-uri',
	])('refuses ambiguous/forbidden target %s without connecting', (MONGO_DEV) => {
		expect(() => requireQaAccessTarget({ MONGO_DEV })).toThrow('GymFlow_dev');
	});
	it.each(['production', ' PRODUCTION '])('refuses environment %s', (NODE_ENV) => {
		expect(() => requireQaAccessTarget({ NODE_ENV, MONGO_DEV: 'mongodb://127.0.0.1/GymFlow_dev' })).toThrow();
	});
	it('refuses development and production aliases', () => {
		const uri = 'mongodb://127.0.0.1/GymFlow_dev';
		expect(() => requireQaAccessTarget({ MONGO_DEV: uri, MONGO_PROD: uri })).toThrow();
	});
	it('accepts only explicit development and rejects a mismatched connected database', () => {
		const env = { MONGO_DEV: 'mongodb://127.0.0.1/GymFlow_dev' };
		expect(requireQaAccessTarget(env)).toBe(env.MONGO_DEV);
		expect(() =>
			assertQaAccessConnection(dependency<Connection>({ name: 'other', db: { databaseName: 'other' } }), env),
		).toThrow('exactly GymFlow_dev');
	});
});

// A private loopback server, never the configured application instance. The exact name exercises the hard guard.
describe('explicit Trainer Gym Access QA fixture on owned disposable data', () => {
	let repl: MongoMemoryReplSet, connection: Connection, env: NodeJS.ProcessEnv;
	let members: Model<Member>, gyms: Model<Gym>, programs: Model<Program>, accesses: Model<TrainerGymAccess>;
	let owner: TrainerGymAccessService, admin: TrainerGymAccessAdminService;
	const names = [
		'members',
		'gyms',
		'programs',
		'reservations',
		'reviews',
		'trainerSchedules',
		'programCreateRequests',
		'trainerGymAccesses',
	];
	beforeAll(async () => {
		repl = await MongoMemoryReplSet.create({
			binary: { version: '8.2.6', downloadDir: resolve('.tmp/mongodb-binaries') },
			replSet: { count: 1, ip: '127.0.0.1', storageEngine: 'wiredTiger' },
		});
		env = { NODE_ENV: 'test', MONGO_DEV: repl.getUri('GymFlow_dev') };
		if (!/^mongodb:\/\/127\.0\.0\.1:\d+\/GymFlow_dev(?:\?|$)/.test(env.MONGO_DEV!))
			throw new Error('Owned test URI required');
		connection = await createConnection(env.MONGO_DEV!, { autoIndex: false, autoCreate: false }).asPromise();
		members = connection.model<Member>('Member', MemberSchema);
		gyms = connection.model<Gym>('Gym', GymSchema);
		programs = connection.model<Program>('Program', ProgramSchema);
		accesses = connection.model<TrainerGymAccess>('TrainerGymAccess', TrainerGymAccessSchema);
		owner = new TrainerGymAccessService(accesses, members, gyms);
		admin = new TrainerGymAccessAdminService(accesses, members, gyms);
	}, 120000);
	afterAll(async () => {
		await connection?.close();
		await repl?.stop();
	});
	beforeEach(async () => {
		await connection.db!.dropDatabase();
		for (const index of criticalMongoIndexes.filter((value) => value.collection !== 'trainerGymAccesses'))
			await connection.db!.collection(index.collection).createIndex(index.key, index.options);
		const definitions = gymPlan(['uploads/gym/10000000-0000-4000-8000-000000000001.jpg']);
		const venues = new Map<string, { id: string; input: (typeof definitions)[number]['input'] }>();
		for (const definition of definitions) {
			const id =
				gymDemoPlans.find((value) => value.gymName === definition.input.gymName)?._id ??
				new Types.ObjectId(fixtureIdentity('test:moru'));
			await gyms.create({ ...definition.input, _id: id, gymStatus: definition.status });
			venues.set(definition.key, { id: String(id), input: definition.input });
		}
		const g4f = [new Types.ObjectId(fixtureIdentity('member:1')), new Types.ObjectId(fixtureIdentity('member:2'))];
		for (const [i, id] of g4f.entries())
			await members.create({
				_id: id,
				memberNick: ['g4f_haneul', 'g4f_jiwon'][i],
				memberFullName: i ? 'Jiwon Baek' : 'Sanches',
				memberPhone: 'owned-' + i,
				memberPassword: 'owned-only',
				memberType: 'TRAINER',
				memberStatus: 'ACTIVE',
				memberDesc: 'Isolated GymFlow G4F development identity.',
				memberPrograms: i ? 2 : 3,
			});
		await members.create({
			_id: qaAccessReviewerId,
			memberNick: 'Admin',
			memberType: 'ADMIN',
			memberStatus: 'ACTIVE',
			memberPhone: 'owned-admin',
			memberPassword: 'owned-only',
		});
		await members.create({
			_id: new Types.ObjectId(fixtureIdentity('member:0')),
			memberNick: 'g4f_fixture_operator',
			memberType: 'USER',
			memberStatus: 'ACTIVE',
			memberPhone: 'owned-user',
			memberPassword: 'owned-only',
		});
		for (const row of programPlan(venues, ['uploads/program/one.jpg', 'uploads/program/two.jpg'])) {
			const id = new Types.ObjectId(
				createHash('sha256')
					.update('owned-test:' + row.key)
					.digest('hex')
					.slice(0, 24),
			);
			await programs.create({ ...row.input, _id: id, memberId: g4f[row.trainer], programStatus: 'ACTIVE' });
			await connection
				.db!.collection('programCreateRequests')
				.insertOne({ memberId: g4f[row.trainer], createRequestId: fixtureRequestId(row.key), programId: id });
		}
		for (const definition of demoTrainers) {
			const memberId = demoId('member:' + definition.key),
				online = definition.type === ProgramType.ONLINE;
			await members.create({
				_id: memberId,
				memberNick: definition.key.replaceAll('-', '_'),
				memberFullName: definition.name,
				memberPhone: 'owned-' + definition.key,
				memberPassword: 'owned-only',
				memberType: 'TRAINER',
				memberStatus: 'ACTIVE',
				memberDesc: definition.bio,
				memberPrograms: definition.key === 'luca-marin' ? 2 : 1,
			});
			await programs.create({
				_id: demoId('program:' + definition.key),
				memberId,
				programName: definition.program,
				programType: definition.type,
				programCategory: definition.category,
				programPrice: definition.price,
				programCapacity: definition.capacity,
				programDuration: 50,
				programImages: ['uploads/program/owned.jpg'],
				programDesc: definition.bio,
				gymId: online ? null : venues.get('aerin')!.id,
				programLocation: online ? 'ONLINE' : 'SEOUL',
				programAddress: online ? undefined : venues.get('aerin')!.input.gymAddress,
			});
		}
		await programs.create(gymDemoProgram());
		await connection
			.db!.collection('reservations')
			.insertOne({ fixture: 'immutable reservation sentinel', venueSnapshot: { gymName: 'historical venue' } });
		await connection
			.db!.collection('reviews')
			.insertOne({ reservationId: new Types.ObjectId(), fixture: 'immutable review sentinel' });
	});
	async function snapshot(business = false) {
		return await Promise.all(
			names.map(async (name) => {
				const rows = await connection.db!.collection(name).find().sort({ _id: 1 }).toArray();
				if (business && ['members', 'gyms'].includes(name)) for (const row of rows) delete row.__v;
				return { name, json: mongo.BSON.EJSON.stringify(rows, { relaxed: false }) };
			}),
		);
	}
	it('previews eight linked Programs/seven required pairs and four separate QA cases without writing', async () => {
		const before = await snapshot(),
			preview = await applyQaAccessFixture(connection, env);
		expect(preview.linkedPrograms).toBe(8);
		expect(preview.onlinePrograms).toBe(2);
		expect(preview.plans).toHaveLength(11);
		expect(preview.actions.every((value) => value.create)).toBe(true);
		expect(preview.indexes.criticalCount).toBe(11);
		expect(await snapshot()).toEqual(before);
	});
	it('uses real request/review/revoke workflows and preserves every non-access business record', async () => {
		const before = await snapshot(true),
			result = await applyQaAccessFixture(connection, env, true);
		expect(result.counts).toEqual({ created: 11, reviewed: 10, revoked: 1, reused: 0 });
		expect(result.indexesCreated).toHaveLength(4);
		for (const [status, count] of [
			[Status.APPROVED, 8],
			[Status.PENDING, 1],
			[Status.REJECTED, 1],
			[Status.REVOKED, 1],
		] as const)
			expect(await accesses.countDocuments({ status })).toBe(count);
		const after = await snapshot(true);
		expect(after.filter((row) => row.name !== 'trainerGymAccesses')).toEqual(
			before.filter((row) => row.name !== 'trainerGymAccesses'),
		);
		for (const row of await accesses.find().lean()) {
			expect(row.requestNote).toContain(qaAccessMarker);
			expect(row.relationshipType).toBe(Relationship.FACILITY_PERMISSION);
			expect(row.createdAt).toBeInstanceOf(Date);
			if (row.status !== Status.PENDING) {
				expect(row.reviewedBy).toEqual(qaAccessReviewerId);
				expect(row.reviewedAt).toBeInstanceOf(Date);
			}
		}
		expect((await members.findById(fixtureIdentity('member:0')).lean())!.memberType).toBe('USER');
		expect(await accesses.countDocuments({ gymId: new Types.ObjectId(fixtureIdentity('test:moru')) })).toBe(0);
	});
	it('second apply is byte-for-byte idempotent including access history and Member/Gym versions', async () => {
		await applyQaAccessFixture(connection, env, true);
		const before = await snapshot();
		const result = await applyQaAccessFixture(connection, env, true);
		expect(result.counts).toEqual({ created: 0, reviewed: 0, revoked: 0, reused: 11 });
		expect(result.indexesCreated).toEqual([]);
		expect(await snapshot()).toEqual(before);
	});
	it.each(['program', 'gym', 'owner', 'reviewer', 'receipt', 'revision'])(
		'blocks unexpected %s provenance before creating any access/index',
		async (kind) => {
			if (kind === 'program')
				await programs.create({
					...(await programs.findOne().lean())!,
					_id: new Types.ObjectId(),
					programName: 'Unverified manual Program',
				});
			if (kind === 'gym') await connection.db!.collection('gyms').insertOne({ gymName: 'Unverified manual Gym' });
			if (kind === 'owner')
				await programs.updateOne({ programName: 'Controlled Movement Pilates' }, { memberId: qaAccessReviewerId });
			if (kind === 'reviewer') await members.updateOne({ _id: qaAccessReviewerId }, { memberType: 'USER' });
			if (kind === 'receipt')
				await connection
					.db!.collection('programCreateRequests')
					.deleteOne({ createRequestId: fixtureRequestId('pilates') });
			if (kind === 'revision')
				await programs.collection.updateOne(
					{ programName: 'Controlled Movement Pilates' },
					{ $unset: { programRevision: '' } },
				);
			await expect(applyQaAccessFixture(connection, env, true)).rejects.toThrow();
			expect(await accesses.countDocuments()).toBe(0);
			await expect(connection.db!.collection('trainerGymAccesses').listIndexes().toArray()).rejects.toMatchObject({
				code: 26,
			});
		},
	);
	it.each(['manual', 'unplanned', 'duplicate'])(
		'preserves unexpected %s access history and refuses writes',
		async (kind) => {
			const first = (await inspectQaAccessFixture(connection, env)).plans[0];
			const payload = {
				trainerId: first.trainerId,
				gymId: kind === 'unplanned' ? new Types.ObjectId() : first.gymId,
				status: Status.PENDING,
				relationshipType: Relationship.FACILITY_PERMISSION,
				requestNote: kind === 'manual' ? 'A manual permission request.' : qaAccessNote(first.key),
			};
			await accesses.create(payload);
			if (kind === 'duplicate') await accesses.create(payload);
			const before = await snapshot();
			await expect(applyQaAccessFixture(connection, env, true)).rejects.toThrow();
			expect(await snapshot()).toEqual(before);
		},
	);
	it('refuses an incompatible index without deleting or replacing it', async () => {
		await connection
			.db!.collection('trainerGymAccesses')
			.createIndex({ trainerId: 1, gymId: 1 }, { unique: true, name: 'owned_incompatible' });
		await expect(applyQaAccessFixture(connection, env, true)).rejects.toThrow('Incompatible');
		expect(await connection.db!.collection('trainerGymAccesses').indexExists('owned_incompatible')).toBe(true);
		expect(await accesses.countDocuments()).toBe(0);
	});
	it('resumes an existing fixture PENDING request without creating another attempt', async () => {
		const first = (await inspectQaAccessFixture(connection, env)).plans[0];
		const pending = await owner.submitTrainerGymAccess(first.trainerId, {
			gymId: String(first.gymId),
			relationshipType: Relationship.FACILITY_PERMISSION,
			requestNote: qaAccessNote(first.key),
		});
		await applyQaAccessFixture(connection, env, true);
		expect((await accesses.findById(pending._id).lean())!.status).toBe(Status.APPROVED);
		expect(await accesses.countDocuments()).toBe(11);
	});
	it.each([Status.REJECTED, Status.REVOKED])(
		'new approval after owned %s creates a linked attempt and preserves terminal bytes',
		async (terminal) => {
			const plan = (await inspectQaAccessFixture(connection, env)).plans[0];
			const current = await owner.submitTrainerGymAccess(plan.trainerId, {
				gymId: String(plan.gymId),
				relationshipType: Relationship.FACILITY_PERMISSION,
				requestNote: qaAccessNote(plan.key),
			});
			if (terminal === Status.REVOKED) {
				await admin.reviewTrainerGymAccess(qaAccessReviewerId, {
					accessId: String(current._id),
					decision: Status.APPROVED,
				});
				await admin.revokeTrainerGymAccess(qaAccessReviewerId, {
					accessId: String(current._id),
					revocationReason: qaRevocationReason,
				});
			} else
				await admin.reviewTrainerGymAccess(qaAccessReviewerId, {
					accessId: String(current._id),
					decision: Status.REJECTED,
					rejectionReason: qaAccessMarker + ' owned terminal test.',
				});
			const before = await accesses.findById(current._id).lean();
			const result = await applyQaAccessFixture(connection, env, true);
			expect(result.counts.created).toBe(11);
			expect(await accesses.findById(current._id).lean()).toEqual(before);
			expect(await accesses.countDocuments({ previousAccessId: current._id, status: Status.APPROVED })).toBe(1);
		},
	);
	it('does not overwrite an approved QA example to force it back to PENDING', async () => {
		const plan = (await inspectQaAccessFixture(connection, env)).plans.find(
			(value) => value.desired === Status.PENDING,
		)!;
		const record = await owner.submitTrainerGymAccess(plan.trainerId, {
			gymId: String(plan.gymId),
			relationshipType: Relationship.FACILITY_PERMISSION,
			requestNote: qaAccessNote(plan.key),
		});
		await admin.reviewTrainerGymAccess(qaAccessReviewerId, { accessId: String(record._id), decision: Status.APPROVED });
		const before = await snapshot();
		await expect(applyQaAccessFixture(connection, env, true)).rejects.toThrow('intent conflicts');
		expect(await snapshot()).toEqual(before);
	});
	it('resumes an interrupted revocation example through the separate revoke operation', async () => {
		const plan = (await inspectQaAccessFixture(connection, env)).plans.find(
			(value) => value.desired === Status.REVOKED,
		)!;
		const record = await owner.submitTrainerGymAccess(plan.trainerId, {
			gymId: String(plan.gymId),
			relationshipType: Relationship.FACILITY_PERMISSION,
			requestNote: qaAccessNote(plan.key),
		});
		await admin.reviewTrainerGymAccess(qaAccessReviewerId, { accessId: String(record._id), decision: Status.APPROVED });
		const before = await accesses.findById(record._id).lean();
		await applyQaAccessFixture(connection, env, true);
		const after = await accesses.findById(record._id).lean();
		expect(after!.status).toBe(Status.REVOKED);
		expect(after!.reviewedAt).toEqual(before!.reviewedAt);
		expect(after!.reviewedBy).toEqual(before!.reviewedBy);
	});
});
