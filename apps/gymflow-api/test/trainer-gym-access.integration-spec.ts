import { fixtureAccessToken } from './auth-session.fixture';
import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { GraphQLModule, GraphQLSchemaHost } from '@nestjs/graphql';
import { ApolloDriver } from '@nestjs/apollo';
import { getConnectionToken, MongooseModule } from '@nestjs/mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import { resolve } from 'node:path';
import { Server } from 'node:http';
import request from 'supertest';
import { TrainerGymAccessModule } from '../src/components/trainer-gym-access/trainer-gym-access.module';
import { TrainerGymAccessService } from '../src/components/trainer-gym-access/trainer-gym-access.service';
import { TrainerGymAccess } from '../src/libs/dto/trainer-gym-access/trainer-gym-access';
import { TrainerGymAccessInput } from '../src/libs/dto/trainer-gym-access/trainer-gym-access.input';
import {
	TrainerGymAccessStatus as Status,
	TrainerGymRelationshipType as Relationship,
} from '../src/libs/enums/trainer-gym-access.enum';
import { Member } from '../src/libs/dto/member/member';
import { MemberStatus, MemberType } from '../src/libs/enums/member.enum';
import { AdminGym, Gyms } from '../src/libs/dto/gym/gym';
import { GymLocation, GymStatus } from '../src/libs/enums/gym.enum';
import { GraphQLAuthContext } from '../src/libs/types/auth-context';

interface Entry {
	_id: string;
	trainerId: string;
	gymId: string;
	previousAccessId: string | null;
	status: Status;
	requestNote: string;
	gymData: { _id: string; gymName: string } | null;
}
interface Result {
	data?: {
		submitTrainerGymAccess: Entry;
		getMyTrainerGymAccesses: { list: Entry[]; metaCounter: { total: number }[] };
		getMyApprovedGyms: Gyms;
	};
	errors?: { message: string }[];
}
const fields =
	'_id trainerId gymId previousAccessId status relationshipType requestNote rejectionReason revocationReason reviewedAt revokedAt createdAt updatedAt gymData{_id gymName}';
const submit = 'mutation($input:TrainerGymAccessInput!){submitTrainerGymAccess(input:$input){' + fields + '}}';
const history =
	'query($input:MyTrainerGymAccessesInquiry!){getMyTrainerGymAccesses(input:$input){list{' +
	fields +
	'}metaCounter{total}}}';
const approved =
	'query($input:TrainerApprovedGymsInquiry!){getMyApprovedGyms(input:$input){list{_id gymName}metaCounter{total}}}';
const page = (number = 1, limit = 20, search = {}) => ({ page: number, limit, search });

// Owned loopback replica set only. This fixture imports no AppModule/DatabaseModule or Program bootstrap.
describe('Trainer Gym Access foundation on disposable replica set', () => {
	let mongo: MongoMemoryReplSet, app: INestApplication, connection: Connection, service: TrainerGymAccessService;
	let accesses: Model<TrainerGymAccess>, members: Model<Member>, gyms: Model<AdminGym>;
	let trainer: Member, other: Member, user: Member, admin: Member, gym: AdminGym;
	beforeAll(async () => {
		mongo = await MongoMemoryReplSet.create({
			binary: { version: '8.2.6', downloadDir: resolve('.tmp/mongodb-binaries') },
			replSet: { count: 1, ip: '127.0.0.1', storageEngine: 'wiredTiger', dbName: 'trainer_gym_access_owned' },
		});
		const uri = mongo.getUri('trainer_gym_access_owned');
		if (!/^mongodb:\/\/127\.0\.0\.1:\d+\/trainer_gym_access_owned(?:\?|$)/.test(uri))
			throw new Error('Owned test database required');
		const module = await Test.createTestingModule({
			imports: [
				MongooseModule.forRoot(uri, { serverSelectionTimeoutMS: 5000 }),
				TrainerGymAccessModule,
				GraphQLModule.forRoot({
					driver: ApolloDriver,
					autoSchemaFile: true,
					context: ({ req, res }: GraphQLAuthContext) => ({ req, res }),
				}),
			],
		}).compile();
		app = module.createNestApplication({ logger: false });
		app.useGlobalPipes(new ValidationPipe());
		await app.init();
		connection = module.get<Connection>(getConnectionToken());
		await Promise.all(Object.values(connection.models).map((model) => model.init()));
		accesses = connection.model<TrainerGymAccess>('TrainerGymAccess');
		members = connection.model<Member>('Member');
		gyms = connection.model<AdminGym>('Gym');
		service = module.get(TrainerGymAccessService);
	});
	afterAll(async () => {
		await app?.close();
		await mongo?.stop();
	});
	afterEach(() => jest.restoreAllMocks());
	beforeEach(async () => {
		await Promise.all(Object.values(connection.models).map((model) => model.deleteMany({}).exec()));
		[trainer, other, user, admin] = await members.create(
			[MemberType.TRAINER, MemberType.TRAINER, MemberType.USER, MemberType.ADMIN].map((memberType, i) => ({
				memberType,
				memberNick: 'access-' + i,
				memberPhone: 'access-phone-' + i,
				memberPassword: 'owned-fixture',
			})),
		);
		gym = await venue('First Gym');
	});
	async function venue(gymName: string, gymStatus = GymStatus.ACTIVE) {
		return await gyms.create({
			gymName,
			gymStatus,
			gymLocation: GymLocation.SEOUL,
			gymAddress: 'Seoul owned fixture address',
			gymImages: ['uploads/gym/10000000-0000-4000-8000-000000000001.jpg'],
			amenities: [],
		});
	}
	function input(changes: Partial<TrainerGymAccessInput> = {}): TrainerGymAccessInput {
		return {
			gymId: String(gym._id),
			relationshipType: Relationship.INDEPENDENT_TRAINER,
			requestNote: '  I have permission to teach here.  ',
			...changes,
		};
	}
	async function gql(query: string, variables: object = {}, account?: Member): Promise<Result> {
		const operation = request(app.getHttpServer() as Server)
			.post('/graphql')
			.set('Apollo-Require-Preflight', 'true');
		if (account) operation.set('Authorization', 'Bearer ' + (await fixtureAccessToken(account, app)));
		return (await operation.send({ query, variables })).body as Result;
	}
	async function record(status: Status, changes: Record<string, unknown> = {}) {
		return await accesses.create({ trainerId: trainer._id, ...input(), gymId: gym._id, status, ...changes });
	}
	it('creates normalized PENDING from current identity and only increments contention versions', async () => {
		const memberBefore = await members.findById(trainer._id).lean();
		const gymBefore = await gyms.findById(gym._id).lean();
		const result = await gql(submit, { input: input() }, trainer);
		expect(result.errors).toBeUndefined();
		expect(result.data!.submitTrainerGymAccess).toMatchObject({
			trainerId: String(trainer._id),
			gymId: String(gym._id),
			status: Status.PENDING,
			requestNote: 'I have permission to teach here.',
			previousAccessId: null,
		});
		const stored = await accesses.findById(result.data!.submitTrainerGymAccess._id).lean();
		expect(stored).toMatchObject({ reviewedBy: null, revokedBy: null, reviewedAt: null, revokedAt: null });
		const memberAfter = await members.findById(trainer._id).lean();
		const gymAfter = await gyms.findById(gym._id).lean();
		expect(memberAfter).toMatchObject({ memberType: MemberType.TRAINER, updatedAt: memberBefore!.updatedAt });
		expect(gymAfter).toMatchObject({
			gymStatus: GymStatus.ACTIVE,
			gymRevision: gymBefore!.gymRevision,
			updatedAt: gymBefore!.updatedAt,
		});
		expect(memberAfter!.__v).toBe(memberBefore!.__v + 1);
		expect(gymAfter!.__v).toBe(gymBefore!.__v + 1);
	});
	it.each(['guest', 'USER', 'ADMIN', 'BLOCK', 'DELETE'])('rejects submit/read operations for %s', async (kind) => {
		let account = kind === 'guest' ? undefined : kind === 'USER' ? user : kind === 'ADMIN' ? admin : trainer;
		if (kind === 'BLOCK' || kind === 'DELETE')
			account = (await members.findByIdAndUpdate(trainer._id, { memberStatus: kind }, { new: true }))!;
		for (const [query, variables] of [
			[submit, { input: input() }],
			[history, { input: page() }],
			[approved, { input: page() }],
		] as const)
			expect((await gql(query, variables, account)).errors).toBeDefined();
		expect(await accesses.countDocuments()).toBe(0);
	});
	it.each([MemberType.USER, MemberType.ADMIN, MemberStatus.BLOCK, MemberStatus.DELETE])(
		'service revalidates current trainer %s',
		async (state) => {
			await members.findByIdAndUpdate(
				trainer._id,
				state === MemberType.USER || state === MemberType.ADMIN ? { memberType: state } : { memberStatus: state },
			);
			await expect(service.submitTrainerGymAccess(trainer._id, input())).rejects.toThrow('active TRAINER');
		},
	);
	it.each([GymStatus.PAUSED, GymStatus.DELETE])(
		'rejects request for %s Gym without retaining contention writes',
		async (gymStatus) => {
			await gyms.findByIdAndUpdate(gym._id, { gymStatus });
			const before = await members.findById(trainer._id).lean();
			await expect(service.submitTrainerGymAccess(trainer._id, input())).rejects.toThrow('ACTIVE Gym');
			expect((await members.findById(trainer._id).lean())!.__v).toBe(before!.__v);
			expect(await accesses.countDocuments()).toBe(0);
		},
	);
	it('rejects missing Gym', async () => {
		await expect(
			service.submitTrainerGymAccess(trainer._id, input({ gymId: String(new Types.ObjectId()) })),
		).rejects.toThrow('ACTIVE Gym');
	});
	it.each([
		'trainerId',
		'status',
		'reviewedBy',
		'reviewedAt',
		'rejectionReason',
		'revokedBy',
		'revokedAt',
		'revocationReason',
		'proofImages',
	])('GraphQL rejects injected %s', async (field) => {
		expect((await gql(submit, { input: { ...input(), [field]: 'injected' } }, trainer)).errors).toBeDefined();
		expect(await accesses.countDocuments()).toBe(0);
	});
	it.each([Status.PENDING, Status.APPROVED])('rejects an operational %s pair', async (status) => {
		await record(status);
		await expect(service.submitTrainerGymAccess(trainer._id, input())).rejects.toThrow('already exists');
		expect(await accesses.countDocuments()).toBe(1);
	});
	it.each([Status.REJECTED, Status.REVOKED])(
		'appends after %s without rewriting any historical bytes',
		async (status) => {
			const previous = await record(status, {
				reviewedBy: admin._id,
				reviewedAt: new Date(),
				rejectionReason: 'Recorded decision',
				revokedBy: admin._id,
				revokedAt: new Date(),
				revocationReason: 'Recorded revocation',
			});
			const before = await accesses.findById(previous._id).lean();
			const created = await service.submitTrainerGymAccess(
				trainer._id,
				input({ previousAccessId: String(previous._id) }),
			);
			expect(String(created._id)).not.toBe(String(previous._id));
			expect(String(created.previousAccessId)).toBe(String(previous._id));
			expect(created.status).toBe(Status.PENDING);
			expect(await accesses.findById(previous._id).lean()).toEqual(before);
		},
	);
	it('requires latest pair history, rejecting missing/stale/cross-pair predecessors and unsolicited first predecessors', async () => {
		await expect(
			service.submitTrainerGymAccess(trainer._id, input({ previousAccessId: String(new Types.ObjectId()) })),
		).rejects.toThrow('history changed');
		const first = await record(Status.REJECTED, { createdAt: new Date('2026-01-01') });
		const latest = await record(Status.REVOKED, { createdAt: new Date('2026-01-02') });
		const unrelated = await record(Status.REJECTED, { trainerId: other._id });
		const otherGym = await venue('Unrelated Gym');
		const wrongGym = await record(Status.REJECTED, { gymId: otherGym._id });
		for (const previousAccessId of [undefined, String(first._id), String(unrelated._id), String(wrongGym._id)])
			await expect(service.submitTrainerGymAccess(trainer._id, input({ previousAccessId }))).rejects.toThrow(
				'history changed',
			);
		expect(
			(await service.submitTrainerGymAccess(trainer._id, input({ previousAccessId: String(latest._id) }))).status,
		).toBe(Status.PENDING);
	});
	it('serializes simultaneous duplicate submissions to one operational record', async () => {
		const results = await Promise.allSettled([
			service.submitTrainerGymAccess(trainer._id, input()),
			service.submitTrainerGymAccess(trainer._id, input()),
		]);
		expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
		expect(await accesses.countDocuments({ trainerId: trainer._id, gymId: gym._id })).toBe(1);
	});
	it('allows multiple Gyms and Trainers while the partial index admits unlimited terminal history', async () => {
		await record(Status.REJECTED);
		await record(Status.REJECTED);
		await record(Status.REVOKED);
		await record(Status.APPROVED);
		await expect(record(Status.PENDING)).rejects.toMatchObject({ code: 11000 });
		const second = await venue('Second Gym');
		await expect(
			service.submitTrainerGymAccess(trainer._id, input({ gymId: String(second._id) })),
		).resolves.toBeDefined();
		await expect(service.submitTrainerGymAccess(other._id, input())).resolves.toBeDefined();
	});
	it('scopes owner history, filters before stable pages, and excludes Admin identities even from service results', async () => {
		const stamp = new Date('2026-01-01');
		const records = await Promise.all(
			[1, 2, 3].map(() => record(Status.REJECTED, { createdAt: stamp, reviewedBy: admin._id, revokedBy: admin._id })),
		);
		await record(Status.REVOKED, { trainerId: other._id });
		const expected = records
			.map((item) => String(item._id))
			.sort()
			.reverse();
		for (const number of [1, 2, 3]) {
			const result = await service.getMyTrainerGymAccesses(
				trainer._id,
				page(number, 1, { status: Status.REJECTED, gymId: String(gym._id) }),
			);
			expect(result.metaCounter).toEqual([{ total: 3 }]);
			expect(String(result.list[0]._id)).toBe(expected[number - 1]);
			expect(result.list[0]).not.toHaveProperty('reviewedBy');
			expect(result.list[0]).not.toHaveProperty('revokedBy');
			expect(result.list[0]).not.toHaveProperty('__v');
			expect(Object.keys(result.list[0].gymData!).sort()).toEqual(['_id', 'gymName']);
		}
		expect((await gql(history, { input: { ...page(), trainerId: String(other._id) } }, trainer)).errors).toBeDefined();
	});
	it.each([GymStatus.PAUSED, GymStatus.DELETE, 'MISSING'])(
		'retains access history with null summary for %s target',
		async (state) => {
			await record(Status.REVOKED);
			if (state === 'MISSING') await gyms.deleteOne({ _id: gym._id });
			else await gyms.findByIdAndUpdate(gym._id, { gymStatus: state });
			const result = await service.getMyTrainerGymAccesses(trainer._id, page());
			expect(result.metaCounter).toEqual([{ total: 1 }]);
			expect(result.list[0].gymData).toBeNull();
			expect(String(result.list[0].gymId)).toBe(String(gym._id));
		},
	);
	it('filters approved ACTIVE Gyms before pagination/totals and treats search literally', async () => {
		const targets = await Promise.all(
			[
				'Allowed .* one',
				'Allowed .* two',
				'Pending Gym',
				'Rejected Gym',
				'Revoked Gym',
				'Paused Gym',
				'Deleted Gym',
				'Missing Gym',
				'Other owner Gym',
			].map((name) => venue(name)),
		);
		const statuses = [
			Status.APPROVED,
			Status.APPROVED,
			Status.PENDING,
			Status.REJECTED,
			Status.REVOKED,
			Status.APPROVED,
			Status.APPROVED,
			Status.APPROVED,
			Status.APPROVED,
		];
		for (const [i, target] of targets.entries())
			await record(statuses[i], { gymId: target._id, trainerId: i === 8 ? other._id : trainer._id });
		await gyms.findByIdAndUpdate(targets[5]._id, { gymStatus: GymStatus.PAUSED });
		await gyms.findByIdAndUpdate(targets[6]._id, { gymStatus: GymStatus.DELETE });
		await gyms.deleteOne({ _id: targets[7]._id });
		const first = await service.getMyApprovedGyms(trainer._id, page(1, 1));
		const second = await service.getMyApprovedGyms(trainer._id, page(2, 1));
		expect(first.metaCounter).toEqual([{ total: 2 }]);
		expect(second.metaCounter).toEqual([{ total: 2 }]);
		expect(String(first.list[0]._id)).not.toBe(String(second.list[0]._id));
		expect([String(first.list[0]._id), String(second.list[0]._id)].sort()).toEqual(
			targets
				.slice(0, 2)
				.map((target) => String(target._id))
				.sort(),
		);
		expect(first.list[0]).not.toHaveProperty('gymRevision');
		expect(first.list[0]).not.toHaveProperty('gymStatus');
		expect((await service.getMyApprovedGyms(trainer._id, page(1, 20, { text: '.*' }))).metaCounter).toEqual([
			{ total: 2 },
		]);
		expect((await gql(approved, { input: page() }, trainer)).data!.getMyApprovedGyms.metaCounter).toEqual([
			{ total: 2 },
		]);
	});
	it('has only foundation mutations and hides internal output fields in GraphQL', async () => {
		const schema = app.get(GraphQLSchemaHost).schema;
		for (const name of ['reviewTrainerGymAccess', 'revokeTrainerGymAccess'])
			expect(schema.getMutationType()!.getFields()[name]).toBeUndefined();
		for (const field of ['reviewedBy', 'revokedBy', '__v', 'proofImages']) {
			const query =
				'query($input:MyTrainerGymAccessesInquiry!){getMyTrainerGymAccesses(input:$input){list{' + field + '}}}';
			expect((await gql(query, { input: page() }, trainer)).errors).toBeDefined();
		}
	});
	it('rolls back inserted request and both contention writes on a later failure', async () => {
		const memberBefore = await members.findById(trainer._id).lean();
		const gymBefore = await gyms.findById(gym._id).lean();
		jest.spyOn(accesses, 'aggregate').mockImplementationOnce(() => {
			throw new Error('Owned post-insert failure');
		});
		await expect(service.submitTrainerGymAccess(trainer._id, input())).rejects.toThrow('post-insert');
		expect(await accesses.countDocuments()).toBe(0);
		expect((await members.findById(trainer._id).lean())!.__v).toBe(memberBefore!.__v);
		expect((await gyms.findById(gym._id).lean())!.__v).toBe(gymBefore!.__v);
	});
	it.each(['gym-PAUSED', 'gym-DELETE'])(
		'revalidates %s after a transaction snapshot and real Member write',
		async (change) => {
			let release!: () => void;
			let entered!: () => void;
			let held = false;
			const resume = new Promise<void>((resolve) => {
				release = resolve;
			});
			const ready = new Promise<void>((resolve) => {
				entered = resolve;
			});
			const original = gyms.collection.findOneAndUpdate.bind(
				gyms.collection,
			) as typeof gyms.collection.findOneAndUpdate;
			jest
				.spyOn(gyms.collection, 'findOneAndUpdate')
				.mockImplementation(async (...args: Parameters<typeof original>) => {
					if (!held) {
						held = true;
						entered();
						await resume;
					}
					return original(...args);
				});
			const pending = service.submitTrainerGymAccess(trainer._id, input()).then(
				() => null,
				(error: unknown) => error as Error,
			);
			await ready;
			try {
				await gyms.updateOne({ _id: gym._id }, { gymStatus: change.slice(4) });
			} finally {
				release();
			}
			expect(await pending).toBeInstanceOf(Error);
			expect(await accesses.countDocuments()).toBe(0);
		},
	);
	it.each([MemberStatus.BLOCK, MemberStatus.DELETE, MemberType.USER])(
		'revalidates concurrent Trainer %s from a stale transaction snapshot',
		async (state) => {
			let release!: () => void;
			let entered!: () => void;
			let held = false;
			const resume = new Promise<void>((resolve) => {
				release = resolve;
			});
			const ready = new Promise<void>((resolve) => {
				entered = resolve;
			});
			const original = members.collection.findOneAndUpdate.bind(
				members.collection,
			) as typeof members.collection.findOneAndUpdate;
			jest
				.spyOn(members.collection, 'findOneAndUpdate')
				.mockImplementation(async (...args: Parameters<typeof original>) => {
					if (!held) {
						held = true;
						// Establish an actual snapshot before the concurrent role/status change, without owning its write lock.
						const session = (args[2] as { session: ClientSession }).session;
						if (!session) throw new Error('Owned transaction session required');
						await members.collection.findOne({ _id: trainer._id }, { session });
						entered();
						await resume;
					}
					return original(...args);
				});
			const pending = service.submitTrainerGymAccess(trainer._id, input()).then(
				() => null,
				(error: unknown) => error as Error,
			);
			await ready;
			try {
				await members.updateOne(
					{ _id: trainer._id },
					state === MemberType.USER ? { memberType: state } : { memberStatus: state },
				);
			} finally {
				release();
			}
			expect(await pending).toBeInstanceOf(Error);
			expect(await accesses.countDocuments()).toBe(0);
		},
	);
});
