import 'reflect-metadata';
import { createConnection, Connection, Model, mongo, Types } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { resolve } from 'node:path';
import { Test } from '@nestjs/testing';
import {
	inspectRevokedProgramFixture,
	prepareRevokedProgramFixture,
	revokedProgramName,
	revokedProgramNote,
	runRevokedProgramFixture,
} from '../dev/revoked-program-qa';
import { fixtureIdentity, gymPlan } from '../dev/gym-qa-fixtures';
import { qaAccessReviewerId } from '../dev/trainer-gym-access-qa';
import { criticalMongoIndexes } from '../src/database/mongo-readiness';
import MemberSchema from '../src/schemas/Member.model';
import GymSchema from '../src/schemas/Gym.model';
import ProgramSchema from '../src/schemas/Program.model';
import TrainerGymAccessSchema from '../src/schemas/TrainerGymAccess.model';
import ProgramCreateRequestSchema from '../src/schemas/ProgramCreateRequest.model';
import { Member } from '../src/libs/dto/member/member';
import { Gym } from '../src/libs/dto/gym/gym';
import { Program } from '../src/libs/dto/program/program';
import { TrainerGymAccess } from '../src/libs/dto/trainer-gym-access/trainer-gym-access';
import { ProgramCreateRequest } from '../src/libs/types/program-create-request';
import {
	TrainerGymAccessStatus as Status,
	TrainerGymRelationshipType,
} from '../src/libs/enums/trainer-gym-access.enum';
import { MemberService } from '../src/components/member/member.service';
import { GymService } from '../src/components/gym/gym.service';
import { ProgramService } from '../src/components/program/program.service';
import { TrainerGymAccessGuardService } from '../src/components/trainer-gym-access/trainer-gym-access-guard.service';
import { TrainerGymAccessService } from '../src/components/trainer-gym-access/trainer-gym-access.service';
import { TrainerGymAccessAdminService } from '../src/components/trainer-gym-access/trainer-gym-access-admin.service';
import { dependency } from './helpers';

describe('narrow existing-Program revocation fixture on an owned disposable replica set', () => {
	let repl: MongoMemoryReplSet, connection: Connection, env: NodeJS.ProcessEnv;
	let members: Model<Member>, gyms: Model<Gym>, programs: Model<Program>, accesses: Model<TrainerGymAccess>;
	let services: { owner: TrainerGymAccessService; moderation: TrainerGymAccessAdminService; catalog: ProgramService };
	let trainer: Member, gym: Gym, oldId: Types.ObjectId;
	const bson = (value: unknown) => mongo.BSON.EJSON.stringify(value, { relaxed: false });
	beforeAll(async () => {
		repl = await MongoMemoryReplSet.create({
			binary: { version: '8.2.6', downloadDir: resolve('.tmp/mongodb-binaries') },
			replSet: { count: 1, ip: '127.0.0.1', storageEngine: 'wiredTiger' },
		});
		env = { NODE_ENV: 'test', MONGO_DEV: repl.getUri('GymFlow_dev') };
		if (!/^mongodb:\/\/127\.0\.0\.1:\d+\/GymFlow_dev(?:\?|$)/.test(env.MONGO_DEV!))
			throw new Error('Owned test database required');
		connection = await createConnection(env.MONGO_DEV!, { autoIndex: false, autoCreate: false }).asPromise();
		members = connection.model<Member>('Member', MemberSchema);
		gyms = connection.model<Gym>('Gym', GymSchema);
		programs = connection.model<Program>('Program', ProgramSchema);
		accesses = connection.model<TrainerGymAccess>('TrainerGymAccess', TrainerGymAccessSchema);
		const receipts = connection.model<ProgramCreateRequest>('ProgramCreateRequest', ProgramCreateRequestSchema);
		for (const index of criticalMongoIndexes)
			await connection.db!.collection(index.collection).createIndex(index.key, index.options);
		const people = new MemberService(members, dependency(null), dependency(null), dependency(null), dependency(null));
		const venues = new GymService(dependency(gyms), members, programs, new TrainerGymAccessGuardService(accesses));
		services = {
			owner: new TrainerGymAccessService(accesses, members, gyms),
			moderation: new TrainerGymAccessAdminService(accesses, members, gyms),
			catalog: new ProgramService(
				programs,
				dependency(null),
				people,
				dependency(null),
				dependency(null),
				dependency(null),
				dependency(null),
				receipts,
				members,
				venues,
			),
		};
	}, 120000);
	afterAll(async () => {
		await connection?.close();
		await repl?.stop();
	});
	beforeEach(async () => {
		// Only this test-owned server/connection; never use configured application values.
		for (const model of Object.values(connection.models)) await model.deleteMany({}).exec();
		trainer = await members.create({
			_id: new Types.ObjectId(fixtureIdentity('member:2')),
			memberNick: 'g4f_jiwon',
			memberFullName: 'Jiwon Baek',
			memberDesc: 'Isolated GymFlow G4F development identity.',
			memberType: 'TRAINER',
			memberStatus: 'ACTIVE',
			memberPassword: 'owned-only',
			memberPhone: 'owned-trainer',
			memberPrograms: 2,
		});
		await members.create({
			_id: qaAccessReviewerId,
			memberNick: 'Admin',
			memberType: 'ADMIN',
			memberStatus: 'ACTIVE',
			memberPassword: 'owned-only',
			memberPhone: 'owned-admin',
		});
		const definition = gymPlan(['uploads/gym/10000000-0000-4000-8000-000000000001.jpg']).find(
			(row) => row.key === 'haeon',
		)!;
		gym = await gyms.create({ ...definition.input, gymStatus: 'ACTIVE' });
		await programs.create(
			['Controlled Movement Pilates', 'Mobility and Movement Practice'].map((programName) => ({
				memberId: trainer._id,
				gymId: new Types.ObjectId(),
				programName,
				programType: 'PT_1ON1',
				programCategory: 'REHAB',
				programLocation: 'SEOUL',
				programAddress: 'Owned historical venue',
				programStatus: 'ACTIVE',
				programPrice: 1000,
				programDuration: 50,
				programCapacity: 1,
				programImages: ['uploads/program/owned.jpg'],
			})),
		);
		const old = await services.owner.submitTrainerGymAccess(trainer._id, {
			gymId: String(gym._id),
			relationshipType: TrainerGymRelationshipType.FACILITY_PERMISSION,
			requestNote: 'Owned manual QA request',
		});
		oldId = old._id;
		await services.moderation.reviewTrainerGymAccess(qaAccessReviewerId, {
			accessId: String(oldId),
			decision: Status.APPROVED,
		});
		await services.moderation.revokeTrainerGymAccess(qaAccessReviewerId, {
			accessId: String(oldId),
			revocationReason: 'Owned prior manual revocation',
		});
	});
	const run = (apply = false) => prepareRevokedProgramFixture(connection, env, services, apply);
	async function snapshot() {
		const names = [...new Set([...criticalMongoIndexes.map((index) => index.collection), 'programs', 'gyms'])].sort();
		return await Promise.all(
			names.map(async (name) => ({
				name,
				rows: bson(await connection.db!.collection(name).find().sort({ _id: 1 }).toArray()),
			})),
		);
	}
	it('previews without writes, then uses real services once and preserves old history/original Programs', async () => {
		const before = await snapshot(),
			old = bson(await accesses.findById(oldId).lean().exec());
		const originals = bson(await programs.find({ memberId: trainer._id }).sort({ _id: 1 }).lean().exec());
		expect((await run()).counts).toEqual({ requested: 0, approved: 0, programsCreated: 0 });
		expect(await snapshot()).toEqual(before);
		const first = await run(true);
		expect(first).toMatchObject({
			counts: { requested: 1, approved: 1, programsCreated: 1 },
			accessStatus: 'APPROVED',
			programStatus: 'ACTIVE',
			publiclyEligible: true,
			approvedGymAvailable: true,
		});
		expect(first.previousAccessId).toBe(String(oldId));
		expect(bson(await accesses.findById(oldId).lean().exec())).toBe(old);
		expect(
			bson(
				await programs
					.find({ _id: { $ne: first.programId } })
					.sort({ _id: 1 })
					.lean()
					.exec(),
			),
		).toBe(originals);
		expect((await members.findById(trainer._id).lean().exec())!.memberPrograms).toBe(3);
		const committed = await snapshot();
		expect((await run(true)).counts).toEqual({ requested: 0, approved: 0, programsCreated: 0 });
		expect(await snapshot()).toEqual(committed);
	});
	it('manual revocation leaves ACTIVE Program/venue/history intact and rerunning never reapproves it', async () => {
		const first = await run(true),
			program = bson(await programs.findById(first.programId).lean().exec());
		await services.moderation.revokeTrainerGymAccess(qaAccessReviewerId, {
			accessId: first.accessId!,
			revocationReason: 'Owned manual UI transition',
		});
		expect(bson(await programs.findById(first.programId).lean().exec())).toBe(program);
		const before = await snapshot();
		expect(await run(true)).toMatchObject({
			phase: 'MANUAL_REVOKED',
			counts: { requested: 0, approved: 0, programsCreated: 0 },
			accessStatus: 'REVOKED',
			programStatus: 'ACTIVE',
			approvedGymAvailable: false,
			publiclyEligible: false,
		});
		expect(await snapshot()).toEqual(before);
	});
	it('resumes an owned pending request after interruption without duplicating the request', async () => {
		const preview = await inspectRevokedProgramFixture(connection, env);
		await services.owner.submitTrainerGymAccess(trainer._id, {
			gymId: String(gym._id),
			previousAccessId: String(preview.previous._id),
			relationshipType: TrainerGymRelationshipType.FACILITY_PERMISSION,
			requestNote: revokedProgramNote,
		});
		expect((await run(true)).counts).toEqual({ requested: 0, approved: 1, programsCreated: 1 });
		expect(await accesses.countDocuments()).toBe(2);
	});
	it('preserves an unrelated operational request and refuses changes', async () => {
		await services.owner.submitTrainerGymAccess(trainer._id, {
			gymId: String(gym._id),
			previousAccessId: String(oldId),
			relationshipType: TrainerGymRelationshipType.FACILITY_PERMISSION,
			requestNote: 'Another manual request',
		});
		const before = await snapshot();
		await expect(run(true)).rejects.toThrow();
		expect(await snapshot()).toEqual(before);
	});
	it('preserves a colliding Program name without a fixture receipt', async () => {
		const original = await programs.findOne().lean().exec();
		await programs.create({ ...original, _id: new Types.ObjectId(), programName: revokedProgramName });
		const before = await snapshot();
		await expect(run(true)).rejects.toThrow('collision');
		expect(await snapshot()).toEqual(before);
	});
});

describe('revoked Program fixture production guard', () => {
	it.each([
		{ NODE_ENV: 'production', MONGO_DEV: 'mongodb://127.0.0.1/GymFlow_dev' },
		{ MONGO_DEV: 'mongodb://127.0.0.1/GymFlow' },
		{ MONGO_DEV: 'mongodb://127.0.0.1/GymFlow_dev', MONGO_PROD: 'mongodb://127.0.0.1/GymFlow_dev' },
	])('refuses %j before provider compilation or any connection', async (env) => {
		const compile = jest.spyOn(Test, 'createTestingModule');
		await expect(runRevokedProgramFixture(env, true)).rejects.toThrow('GymFlow_dev');
		expect(compile).not.toHaveBeenCalled();
		compile.mockRestore();
	});
});
