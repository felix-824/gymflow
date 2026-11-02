import { fixtureAccessToken } from './auth-session.fixture';
import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { GraphQLModule } from '@nestjs/graphql';
import { ApolloDriver } from '@nestjs/apollo';
import { getConnectionToken, MongooseModule } from '@nestjs/mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import { resolve } from 'node:path';
import { Server } from 'node:http';
import request from 'supertest';
import { TrainerGymAccessModule } from '../src/components/trainer-gym-access/trainer-gym-access.module';
import { TrainerGymAccessService } from '../src/components/trainer-gym-access/trainer-gym-access.service';
import { TrainerGymAccessAdminService } from '../src/components/trainer-gym-access/trainer-gym-access-admin.service';
import { TrainerGymAccess } from '../src/libs/dto/trainer-gym-access/trainer-gym-access';
import {
	TrainerGymAccessStatus as Status,
	TrainerGymRelationshipType as Relationship,
} from '../src/libs/enums/trainer-gym-access.enum';
import { Member } from '../src/libs/dto/member/member';
import { MemberStatus, MemberType } from '../src/libs/enums/member.enum';
import { AdminGym } from '../src/libs/dto/gym/gym';
import { GymLocation, GymStatus } from '../src/libs/enums/gym.enum';
import { GraphQLAuthContext } from '../src/libs/types/auth-context';

const fields =
	'_id trainerId gymId previousAccessId status relationshipType requestNote reviewedBy reviewedAt rejectionReason revokedBy revokedAt revocationReason createdAt updatedAt trainerData{_id memberNick memberFullName memberImage memberStatus memberType} gymData{_id gymName gymStatus gymLocation gymAddress gymImage}';
const listQuery =
	'query($input:TrainerGymAccessesAdminInquiry!){getTrainerGymAccessesByAdmin(input:$input){list{' +
	fields +
	'}metaCounter{total}}}';
const detailQuery = 'query($accessId:String!){getTrainerGymAccessByAdmin(accessId:$accessId){' + fields + '}}';
const reviewMutation = 'mutation($input:TrainerGymAccessReview!){reviewTrainerGymAccess(input:$input){' + fields + '}}';
const revokeMutation = 'mutation($input:TrainerGymAccessRevoke!){revokeTrainerGymAccess(input:$input){' + fields + '}}';
const page = (number = 1, limit = 20, search = {}) => ({ page: number, limit, search });

// Imports no normal AppModule/DatabaseModule or Program startup; all writes are owned test data.
describe('Trainer Gym Access Admin moderation on disposable replica set', () => {
	let mongo: MongoMemoryReplSet, app: INestApplication, connection: Connection;
	let service: TrainerGymAccessAdminService, owner: TrainerGymAccessService;
	let accesses: Model<TrainerGymAccess>, members: Model<Member>, gyms: Model<AdminGym>;
	let admin: Member, secondAdmin: Member, trainer: Member, user: Member, gym: AdminGym;
	beforeAll(async () => {
		mongo = await MongoMemoryReplSet.create({
			binary: { version: '8.2.6', downloadDir: resolve('.tmp/mongodb-binaries') },
			replSet: { count: 1, ip: '127.0.0.1', storageEngine: 'wiredTiger', dbName: 'trainer_gym_access_admin_owned' },
		});
		const uri = mongo.getUri('trainer_gym_access_admin_owned');
		if (!/^mongodb:\/\/127\.0\.0\.1:\d+\/trainer_gym_access_admin_owned(?:\?|$)/.test(uri))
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
		service = module.get(TrainerGymAccessAdminService);
		owner = module.get(TrainerGymAccessService);
	});
	afterAll(async () => {
		await app?.close();
		await mongo?.stop();
	});
	afterEach(() => jest.restoreAllMocks());
	beforeEach(async () => {
		await Promise.all(Object.values(connection.models).map((model) => model.deleteMany({}).exec()));
		await connection.collection('programs').deleteMany({});
		await connection.collection('reservations').deleteMany({});
		[admin, secondAdmin, trainer, user] = await members.create(
			[MemberType.ADMIN, MemberType.ADMIN, MemberType.TRAINER, MemberType.USER].map((memberType, i) => ({
				memberType,
				memberNick: 'moderation-' + i,
				memberPhone: 'private-phone-' + i,
				memberPassword: 'private-password',
				memberFullName: 'Display ' + i,
			})),
		);
		gym = await gyms.create({
			gymName: 'Owned Gym',
			gymStatus: GymStatus.ACTIVE,
			gymLocation: GymLocation.SEOUL,
			gymAddress: 'Owned Seoul address',
			gymImages: ['uploads/gym/10000000-0000-4000-8000-000000000001.jpg'],
			amenities: [],
		});
	});
	const input = () => ({
		gymId: String(gym._id),
		relationshipType: Relationship.FACILITY_PERMISSION,
		requestNote: 'Permission to teach at this Gym.',
	});
	async function pending() {
		return await owner.submitTrainerGymAccess(trainer._id, input());
	}
	async function review(
		accessId: Types.ObjectId,
		decision: Status,
		reviewer = admin,
		rejectionReason = 'Not verified.',
	) {
		return await service.reviewTrainerGymAccess(reviewer._id, {
			accessId: String(accessId),
			decision,
			...(decision === Status.REJECTED ? { rejectionReason } : {}),
		});
	}
	async function revoke(accessId: Types.ObjectId, reviewer = admin, revocationReason = 'Permission withdrawn.') {
		return await service.revokeTrainerGymAccess(reviewer._id, { accessId: String(accessId), revocationReason });
	}
	async function gql(
		query: string,
		variables: object,
		account?: Member,
		token?: string,
	): Promise<{ data?: Record<string, unknown>; errors?: { message: string }[] }> {
		const operation = request(app.getHttpServer() as Server)
			.post('/graphql')
			.set('Apollo-Require-Preflight', 'true');
		if (token || account)
			operation.set('Authorization', 'Bearer ' + (token ?? (await fixtureAccessToken(account!, app))));
		return (await operation.send({ query, variables })).body as {
			data?: Record<string, unknown>;
			errors?: { message: string }[];
		};
	}
	it.each(['guest', 'USER', 'TRAINER', 'BLOCK', 'DELETE'])('denies all Admin operations for %s', async (kind) => {
		const access = await pending();
		let account = kind === 'guest' ? undefined : kind === 'USER' ? user : kind === 'TRAINER' ? trainer : admin;
		if (kind === 'BLOCK' || kind === 'DELETE')
			account = (await members.findByIdAndUpdate(admin._id, { memberStatus: kind }, { new: true }))!;
		for (const [query, variables] of [
			[listQuery, { input: page() }],
			[detailQuery, { accessId: String(access._id) }],
			[reviewMutation, { input: { accessId: String(access._id), decision: Status.APPROVED } }],
			[revokeMutation, { input: { accessId: String(access._id), revocationReason: 'Not allowed.' } }],
		] as const)
			expect((await gql(query, variables, account)).errors).toBeDefined();
		expect((await accesses.findById(access._id).lean())!.status).toBe(Status.PENDING);
	});
	it.each([MemberType.USER, MemberType.TRAINER, MemberStatus.BLOCK, MemberStatus.DELETE])(
		'revalidates stale Admin JWT and direct service identity after %s',
		async (state) => {
			const access = await pending(),
				token = await fixtureAccessToken(admin, app);
			await members.updateOne(
				{ _id: admin._id },
				state === MemberType.USER || state === MemberType.TRAINER ? { memberType: state } : { memberStatus: state },
			);
			expect(
				(
					await gql(
						reviewMutation,
						{ input: { accessId: String(access._id), decision: Status.APPROVED } },
						undefined,
						token,
					)
				).errors,
			).toBeDefined();
			await expect(service.getTrainerGymAccessesByAdmin(admin._id, page())).rejects.toThrow('active ADMIN');
			await expect(service.getTrainerGymAccessByAdmin(admin._id, String(access._id))).rejects.toThrow('active ADMIN');
			await expect(review(access._id, Status.REJECTED)).rejects.toThrow('active ADMIN');
			await expect(revoke(access._id)).rejects.toThrow('active ADMIN');
		},
	);
	it('lists/detail through real Admin GraphQL with bounded private-safe summaries', async () => {
		const access = await pending();
		const result = await gql(detailQuery, { accessId: String(access._id) }, admin);
		expect(result.errors).toBeUndefined();
		expect(result.data!.getTrainerGymAccessByAdmin).toMatchObject({
			trainerData: { _id: String(trainer._id), memberType: MemberType.TRAINER, memberStatus: MemberStatus.ACTIVE },
			gymData: { _id: String(gym._id), gymStatus: GymStatus.ACTIVE, gymAddress: gym.gymAddress },
		});
		const detail = await service.getTrainerGymAccessByAdmin(admin._id, String(access._id));
		expect(Object.keys(detail.trainerData!).sort()).toEqual([
			'_id',
			'memberFullName',
			'memberImage',
			'memberNick',
			'memberStatus',
			'memberType',
		]);
		expect(Object.keys(detail.gymData!).sort()).toEqual([
			'_id',
			'gymAddress',
			'gymImage',
			'gymLocation',
			'gymName',
			'gymStatus',
		]);
		expect(detail).not.toHaveProperty('__v');
		expect((await gql(listQuery, { input: page() }, admin)).data).toMatchObject({
			getTrainerGymAccessesByAdmin: { metaCounter: [{ total: 1 }] },
		});
		for (const field of ['memberPassword', 'memberPhone', 'memberEmail', 'authSessions'])
			expect(
				(
					await gql(
						'query($accessId:String!){getTrainerGymAccessByAdmin(accessId:$accessId){trainerData{' + field + '}}}',
						{ accessId: String(access._id) },
						admin,
					)
				).errors,
			).toBeDefined();
	});
	it('keeps terminal/missing-reference history and deterministic filtered pages/totals', async () => {
		const stamp = new Date('2026-01-01'),
			records = [];
		for (const status of [Status.REJECTED, Status.REVOKED, Status.PENDING])
			records.push(
				await accesses.create({ trainerId: trainer._id, ...input(), gymId: gym._id, status, createdAt: stamp }),
			);
		const expected = records
			.map((record) => String(record._id))
			.sort()
			.reverse();
		for (const number of [1, 2, 3]) {
			const result = await service.getTrainerGymAccessesByAdmin(
				admin._id,
				page(number, 1, { trainerId: String(trainer._id), gymId: String(gym._id) }),
			);
			expect(result.metaCounter).toEqual([{ total: 3 }]);
			expect(String(result.list[0]._id)).toBe(expected[number - 1]);
		}
		expect(
			(await service.getTrainerGymAccessesByAdmin(admin._id, page(1, 10, { status: Status.REJECTED }))).metaCounter,
		).toEqual([{ total: 1 }]);
		expect(
			(await service.getTrainerGymAccessesByAdmin(admin._id, page(1, 10, { trainerId: String(user._id) }))).metaCounter,
		).toEqual([{ total: 0 }]);
		await members.deleteOne({ _id: trainer._id });
		await gyms.deleteOne({ _id: gym._id });
		const historical = await service.getTrainerGymAccessByAdmin(admin._id, String(records[0]._id));
		expect(historical.trainerData).toBeNull();
		expect(historical.gymData).toBeNull();
		expect((await service.getTrainerGymAccessesByAdmin(admin._id, page())).metaCounter).toEqual([{ total: 3 }]);
	});
	it('returns unavailable current summaries and rejects invalid/missing detail IDs', async () => {
		const access = await pending();
		await members.updateOne({ _id: trainer._id }, { memberStatus: MemberStatus.DELETE });
		await gyms.updateOne({ _id: gym._id }, { gymStatus: GymStatus.DELETE });
		const detail = await service.getTrainerGymAccessByAdmin(admin._id, String(access._id));
		expect(detail.trainerData!.memberStatus).toBe(MemberStatus.DELETE);
		expect(detail.gymData!.gymStatus).toBe(GymStatus.DELETE);
		await expect(service.getTrainerGymAccessByAdmin(admin._id, 'bad')).rejects.toThrow('Invalid');
		await expect(service.getTrainerGymAccessByAdmin(admin._id, String(new Types.ObjectId()))).rejects.toThrow(
			'not found',
		);
	});
	it('approves via GraphQL, preserves request fields and Member roles, and does not change Program/Reservation sentinels', async () => {
		const access = await pending(),
			before = await accesses.findById(access._id).lean(),
			memberBefore = await members.findById(trainer._id).lean();
		const program = {
			_id: new Types.ObjectId(),
			memberId: trainer._id,
			gymId: gym._id,
			programStatus: 'ACTIVE',
			privateSentinel: 'unchanged',
		};
		const reservation = {
			_id: new Types.ObjectId(),
			programId: program._id,
			reservationStatus: 'CONFIRMED',
			venueSnapshot: { gymName: gym.gymName },
			privateSentinel: 'unchanged',
		};
		await connection.collection('programs').insertOne(program);
		await connection.collection('reservations').insertOne(reservation);
		expect(
			(await gql(reviewMutation, { input: { accessId: String(access._id), decision: Status.APPROVED } }, admin)).errors,
		).toBeUndefined();
		const after = await accesses.findById(access._id).lean();
		expect(after).toMatchObject({
			status: Status.APPROVED,
			reviewedBy: admin._id,
			rejectionReason: null,
			revokedBy: null,
			revokedAt: null,
			revocationReason: null,
		});
		expect(after!.reviewedAt).toBeInstanceOf(Date);
		for (const field of [
			'trainerId',
			'gymId',
			'previousAccessId',
			'requestNote',
			'relationshipType',
			'createdAt',
		] as const)
			expect(after![field]).toEqual(before![field]);
		expect((await members.findById(trainer._id).lean())!.memberType).toBe(memberBefore!.memberType);
		await revoke(access._id);
		expect(await connection.collection('programs').findOne({ _id: program._id })).toEqual(program);
		expect(await connection.collection('reservations').findOne({ _id: reservation._id })).toEqual(reservation);
	});
	it.each([MemberType.USER, MemberType.ADMIN, MemberStatus.BLOCK, MemberStatus.DELETE, 'MISSING' as const])(
		'refuses approval for current Trainer %s',
		async (state) => {
			const access = await pending();
			if (state === 'MISSING') await members.deleteOne({ _id: trainer._id });
			else
				await members.updateOne(
					{ _id: trainer._id },
					state === MemberType.USER || state === MemberType.ADMIN ? { memberType: state } : { memberStatus: state },
				);
			await expect(review(access._id, Status.APPROVED)).rejects.toThrow('active TRAINER');
			expect((await accesses.findById(access._id).lean())!.status).toBe(Status.PENDING);
		},
	);
	it.each([GymStatus.PAUSED, GymStatus.DELETE, 'MISSING'])('refuses approval for current Gym %s', async (state) => {
		const access = await pending();
		if (state === 'MISSING') await gyms.deleteOne({ _id: gym._id });
		else await gyms.updateOne({ _id: gym._id }, { gymStatus: state });
		await expect(review(access._id, Status.APPROVED)).rejects.toThrow('ACTIVE Gym');
		expect((await accesses.findById(access._id).lean())!.status).toBe(Status.PENDING);
	});
	it.each([Status.APPROVED, Status.REJECTED])(
		'reconciles same %s retry without changing any Access bytes',
		async (decision) => {
			const access = await pending();
			await review(access._id, decision);
			const before = await accesses.findById(access._id).lean();
			await review(access._id, decision);
			expect(await accesses.findById(access._id).lean()).toEqual(before);
			await expect(review(access._id, decision, secondAdmin)).rejects.toThrow('different');
			if (decision === Status.REJECTED)
				await expect(review(access._id, decision, admin, 'Changed intent.')).rejects.toThrow('different');
			await expect(
				review(access._id, decision === Status.APPROVED ? Status.REJECTED : Status.APPROVED),
			).rejects.toThrow('different');
		},
	);
	it('returns persisted APPROVED retry even if Trainer/Gym availability later changes', async () => {
		const access = await pending();
		await review(access._id, Status.APPROVED);
		const before = await accesses.findById(access._id).lean();
		await members.updateOne({ _id: trainer._id }, { memberStatus: MemberStatus.BLOCK });
		await gyms.updateOne({ _id: gym._id }, { gymStatus: GymStatus.PAUSED });
		expect((await review(access._id, Status.APPROVED)).status).toBe(Status.APPROVED);
		expect(await accesses.findById(access._id).lean()).toEqual(before);
	});
	it.each([GymStatus.PAUSED, GymStatus.DELETE, 'MISSING'])(
		'rejects with trimmed reason despite inactive/missing Trainer and %s Gym',
		async (state) => {
			const access = await pending();
			await members.deleteOne({ _id: trainer._id });
			if (state === 'MISSING') await gyms.deleteOne({ _id: gym._id });
			else await gyms.updateOne({ _id: gym._id }, { gymStatus: state });
			const result = await review(access._id, Status.REJECTED, admin, '  Not verified.  ');
			expect(result).toMatchObject({
				status: Status.REJECTED,
				reviewedBy: admin._id,
				rejectionReason: 'Not verified.',
				revokedBy: null,
				revokedAt: null,
				revocationReason: null,
			});
			expect(result.reviewedAt).toBeInstanceOf(Date);
		},
	);
	it('revokes via GraphQL, preserves approval audit, reconciles retries, and never resurrects REVOKED', async () => {
		const access = await pending();
		await review(access._id, Status.APPROVED);
		const approved = await accesses.findById(access._id).lean();
		const result = await gql(
			revokeMutation,
			{ input: { accessId: String(access._id), revocationReason: '  Permission withdrawn.  ' } },
			secondAdmin,
		);
		expect(result.errors).toBeUndefined();
		const revoked = await accesses.findById(access._id).lean();
		expect(revoked).toMatchObject({
			status: Status.REVOKED,
			reviewedBy: approved!.reviewedBy,
			reviewedAt: approved!.reviewedAt,
			revokedBy: secondAdmin._id,
			revocationReason: 'Permission withdrawn.',
		});
		expect(revoked!.revokedAt).toBeInstanceOf(Date);
		await revoke(access._id, secondAdmin);
		expect(await accesses.findById(access._id).lean()).toEqual(revoked);
		await expect(revoke(access._id, admin)).rejects.toThrow('different');
		await expect(revoke(access._id, secondAdmin, 'Changed intent.')).rejects.toThrow('different');
		for (const decision of [Status.APPROVED, Status.REJECTED])
			await expect(review(access._id, decision)).rejects.toThrow('different');
	});
	it.each([Status.PENDING, Status.REJECTED])('cannot revoke %s', async (status) => {
		const access = await pending();
		if (status === Status.REJECTED) await review(access._id, status);
		await expect(revoke(access._id)).rejects.toThrow('different');
	});
	it('allows revocation to close an approval after Trainer/Gym disappear', async () => {
		const access = await pending();
		await review(access._id, Status.APPROVED);
		await members.deleteOne({ _id: trainer._id });
		await gyms.deleteOne({ _id: gym._id });
		expect((await revoke(access._id)).status).toBe(Status.REVOKED);
	});
	it.each([Status.REJECTED, Status.REVOKED])(
		'reapplies after moderated %s and preserves terminal history plus stale guard',
		async (terminal) => {
			const access = await pending();
			if (terminal === Status.REVOKED) {
				await review(access._id, Status.APPROVED);
				await revoke(access._id);
			} else await review(access._id, Status.REJECTED);
			const before = await accesses.findById(access._id).lean();
			const next = await owner.submitTrainerGymAccess(trainer._id, {
				...input(),
				previousAccessId: String(access._id),
			});
			expect(String(next._id)).not.toBe(String(access._id));
			expect(String(next.previousAccessId)).toBe(String(access._id));
			expect(await accesses.findById(access._id).lean()).toEqual(before);
			await review(next._id, Status.REJECTED);
			await expect(
				owner.submitTrainerGymAccess(trainer._id, { ...input(), previousAccessId: String(access._id) }),
			).rejects.toThrow('history changed');
		},
	);
	it.each(['trainerId', 'gymId', 'reviewedBy', 'reviewedAt', 'revokedBy', 'revokedAt', 'status', '__v'])(
		'GraphQL rejects client-owned %s moderation metadata',
		async (field) => {
			const access = await pending();
			expect(
				(
					await gql(
						reviewMutation,
						{ input: { accessId: String(access._id), decision: Status.APPROVED, [field]: String(admin._id) } },
						admin,
					)
				).errors,
			).toBeDefined();
			expect(
				(
					await gql(
						revokeMutation,
						{
							input: {
								accessId: String(access._id),
								revocationReason: 'Permission withdrawn.',
								[field]: String(admin._id),
							},
						},
						admin,
					)
				).errors,
			).toBeDefined();
		},
	);
	it.each([undefined, null, '', '   ', 'x'.repeat(1001)])(
		'GraphQL rejects invalid rejection/revocation reason %s',
		async (reason) => {
			const access = await pending();
			expect(
				(
					await gql(
						reviewMutation,
						{ input: { accessId: String(access._id), decision: Status.REJECTED, rejectionReason: reason } },
						admin,
					)
				).errors,
			).toBeDefined();
			await review(access._id, Status.APPROVED);
			expect(
				(await gql(revokeMutation, { input: { accessId: String(access._id), revocationReason: reason } }, admin))
					.errors,
			).toBeDefined();
		},
	);
	it.each([Status.PENDING, Status.REVOKED])('review mutation cannot set %s', async (decision) => {
		const access = await pending();
		expect(
			(await gql(reviewMutation, { input: { accessId: String(access._id), decision } }, admin)).errors,
		).toBeDefined();
	});
	it('first committed APPROVE vs REJECT wins with one authoritative audit record', async () => {
		const access = await pending();
		const outcomes = await Promise.allSettled([
			review(access._id, Status.APPROVED),
			review(access._id, Status.REJECTED, secondAdmin),
		]);
		expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
		const stored = await accesses.findById(access._id).lean();
		expect([Status.APPROVED, Status.REJECTED]).toContain(stored!.status);
		expect(String(stored!.reviewedBy)).toBe(String(stored!.status === Status.APPROVED ? admin._id : secondAdmin._id));
		await expect(
			review(access._id, stored!.status === Status.APPROVED ? Status.REJECTED : Status.APPROVED),
		).rejects.toThrow('different');
	});
	it.each([Status.APPROVED, Status.REJECTED])(
		'simultaneous distinct-Admin %s keeps the first reviewer/time',
		async (decision) => {
			const access = await pending();
			const outcomes = await Promise.allSettled([
				review(access._id, decision),
				review(access._id, decision, secondAdmin),
			]);
			expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
			const stored = await accesses.findById(access._id).lean();
			const winner = String(stored!.reviewedBy) === String(admin._id) ? admin : secondAdmin;
			await review(access._id, decision, winner);
			expect(await accesses.findById(access._id).lean()).toEqual(stored);
		},
	);
	it.each([Status.APPROVED, Status.REJECTED])(
		'simultaneous same-Admin %s retries reconcile one decision',
		async (decision) => {
			const access = await pending();
			const results = await Promise.all([review(access._id, decision), review(access._id, decision)]);
			expect(results[0].reviewedAt).toEqual(results[1].reviewedAt);
			expect(await accesses.countDocuments()).toBe(1);
		},
	);
	it.each([true, false])('simultaneous revocations preserve one audit record (same actor: %s)', async (sameActor) => {
		const access = await pending();
		await review(access._id, Status.APPROVED);
		const outcomes = await Promise.allSettled([
			revoke(access._id),
			revoke(access._id, sameActor ? admin : secondAdmin),
		]);
		expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(sameActor ? 2 : 1);
		const stored = await accesses.findById(access._id).lean();
		const winner = String(stored!.revokedBy) === String(admin._id) ? admin : secondAdmin;
		await revoke(access._id, winner);
		expect(await accesses.findById(access._id).lean()).toEqual(stored);
	});
	it('approval vs duplicate submit keeps one operational pair', async () => {
		const access = await pending();
		const outcomes = await Promise.allSettled([
			review(access._id, Status.APPROVED),
			owner.submitTrainerGymAccess(trainer._id, input()),
		]);
		expect(outcomes[0].status).toBe('fulfilled');
		expect(outcomes[1].status).toBe('rejected');
		expect(
			await accesses.countDocuments({
				trainerId: trainer._id,
				gymId: gym._id,
				status: { $in: [Status.PENDING, Status.APPROVED] },
			}),
		).toBe(1);
	});
	it.each([Status.REJECTED, Status.REVOKED])(
		'moderated %s vs reapply preserves history and operational uniqueness',
		async (terminal) => {
			const access = await pending();
			if (terminal === Status.REVOKED) await review(access._id, Status.APPROVED);
			const resubmit = () =>
				owner.submitTrainerGymAccess(trainer._id, { ...input(), previousAccessId: String(access._id) });
			const outcomes = await Promise.allSettled([
				terminal === Status.REJECTED ? review(access._id, terminal) : revoke(access._id),
				resubmit(),
			]);
			expect(outcomes[0].status).toBe('fulfilled');
			if (outcomes[1].status === 'rejected') await resubmit();
			expect(
				await accesses.countDocuments({
					trainerId: trainer._id,
					gymId: gym._id,
					status: { $in: [Status.PENDING, Status.APPROVED] },
				}),
			).toBe(1);
			const terminalBefore = await accesses.findById(access._id).lean();
			if (terminal === Status.REJECTED) await review(access._id, terminal);
			else await revoke(access._id);
			expect(await accesses.findById(access._id).lean()).toEqual(terminalBefore);
			await expect(
				accesses.create({ ...input(), trainerId: trainer._id, gymId: gym._id, status: Status.APPROVED }),
			).rejects.toMatchObject({ code: 11000 });
		},
	);
	it.each([Status.APPROVED, Status.REJECTED, Status.REVOKED])(
		'rolls back %s and all fences on post-transition failure',
		async (decision) => {
			const access = await pending();
			if (decision === Status.REVOKED) await review(access._id, Status.APPROVED);
			const before = await accesses.findById(access._id).lean(),
				adminBefore = await members.findById(admin._id).lean(),
				trainerBefore = await members.findById(trainer._id).lean(),
				gymBefore = await gyms.findById(gym._id).lean();
			jest.spyOn(accesses, 'aggregate').mockImplementationOnce(() => {
				throw new Error('Owned post-transition failure');
			});
			await expect(decision === Status.REVOKED ? revoke(access._id) : review(access._id, decision)).rejects.toThrow(
				'post-transition',
			);
			expect(await accesses.findById(access._id).lean()).toEqual(before);
			expect(await members.findById(admin._id).lean()).toEqual(adminBefore);
			expect(await members.findById(trainer._id).lean()).toEqual(trainerBefore);
			expect(await gyms.findById(gym._id).lean()).toEqual(gymBefore);
		},
	);
	it.each([Status.APPROVED, Status.REJECTED, Status.REVOKED])(
		'refuses inconsistent historical %s metadata',
		async (status) => {
			const access = await pending();
			await accesses.updateOne({ _id: access._id }, { status });
			await expect(status === Status.REVOKED ? revoke(access._id) : review(access._id, status)).rejects.toThrow(
				'inconsistent',
			);
			if (status === Status.APPROVED) await expect(revoke(access._id)).rejects.toThrow('inconsistent');
		},
	);

	async function memberRace(accessId: Types.ObjectId, changedId: Types.ObjectId, changes: object, decision: Status) {
		let entered!: () => void,
			release!: () => void,
			held = false;
		const ready = new Promise<void>((resolve) => {
				entered = resolve;
			}),
			resume = new Promise<void>((resolve) => {
				release = resolve;
			});
		const original = members.collection.findOneAndUpdate.bind(
			members.collection,
		) as typeof members.collection.findOneAndUpdate;
		jest
			.spyOn(members.collection, 'findOneAndUpdate')
			.mockImplementation(async (...args: Parameters<typeof original>) => {
				if (!held) {
					held = true;
					const session = (args[2] as { session: ClientSession }).session;
					if (!session) throw new Error('Owned transaction session required');
					await members.collection.findOne({ _id: changedId }, { session });
					entered();
					await resume;
				}
				return original(...args);
			});
		const operation = (decision === Status.REVOKED ? revoke(accessId) : review(accessId, decision)).then(
			() => null,
			(error: unknown) => error,
		);
		await ready;
		try {
			await members.updateOne({ _id: changedId }, changes);
		} finally {
			release();
		}
		expect(await operation).toBeInstanceOf(Error);
	}
	it.each([Status.APPROVED, Status.REJECTED, Status.REVOKED])(
		'revalidates concurrent Admin deactivation during %s',
		async (decision) => {
			const access = await pending();
			if (decision === Status.REVOKED) await review(access._id, Status.APPROVED);
			const before = await accesses.findById(access._id).lean();
			await memberRace(access._id, admin._id, { memberStatus: MemberStatus.BLOCK }, decision);
			expect(await accesses.findById(access._id).lean()).toEqual(before);
		},
	);
	it.each([MemberType.USER, MemberStatus.BLOCK, MemberStatus.DELETE])(
		'approval fences concurrent Trainer %s from a real stale snapshot',
		async (state) => {
			const access = await pending();
			await memberRace(
				access._id,
				trainer._id,
				state === MemberType.USER ? { memberType: state } : { memberStatus: state },
				Status.APPROVED,
			);
			expect((await accesses.findById(access._id).lean())!.status).toBe(Status.PENDING);
		},
	);
	it.each([GymStatus.PAUSED, GymStatus.DELETE])(
		'approval fences concurrent Gym %s after real Member writes',
		async (gymStatus) => {
			const access = await pending();
			let entered!: () => void,
				release!: () => void,
				held = false;
			const ready = new Promise<void>((resolve) => {
					entered = resolve;
				}),
				resume = new Promise<void>((resolve) => {
					release = resolve;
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
			const operation = review(access._id, Status.APPROVED).then(
				() => null,
				(error: unknown) => error,
			);
			await ready;
			try {
				await gyms.updateOne({ _id: gym._id }, { gymStatus });
			} finally {
				release();
			}
			expect(await operation).toBeInstanceOf(Error);
			expect((await accesses.findById(access._id).lean())!.status).toBe(Status.PENDING);
		},
	);
	it('owner approved-Gym selector reflects approval/revoke without leaking Admin metadata', async () => {
		const access = await pending();
		expect((await owner.getMyApprovedGyms(trainer._id, page())).metaCounter).toEqual([{ total: 0 }]);
		await review(access._id, Status.APPROVED);
		expect((await owner.getMyApprovedGyms(trainer._id, page())).metaCounter).toEqual([{ total: 1 }]);
		await revoke(access._id);
		expect((await owner.getMyApprovedGyms(trainer._id, page())).metaCounter).toEqual([{ total: 0 }]);
		const history = await owner.getMyTrainerGymAccesses(trainer._id, page());
		expect(history.list[0]).not.toHaveProperty('reviewedBy');
		expect(history.list[0]).not.toHaveProperty('revokedBy');
		for (const field of ['reviewedBy', 'revokedBy', 'trainerData'])
			expect(
				(
					await gql(
						'query($input:MyTrainerGymAccessesInquiry!){getMyTrainerGymAccesses(input:$input){list{' + field + '}}}',
						{ input: page() },
						trainer,
					)
				).errors,
			).toBeDefined();
	});
});
