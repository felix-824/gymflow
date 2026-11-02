import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { GraphQLModule } from '@nestjs/graphql';
import { ApolloDriver } from '@nestjs/apollo';
import { getConnectionToken, MongooseModule } from '@nestjs/mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection, Model, Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { writeFileSync } from 'node:fs';
import { Server } from 'node:http';
import request from 'supertest';
import { ComponentsModule } from '../src/components/components.module';
import { TrainerGymAccessGuardService } from '../src/components/trainer-gym-access/trainer-gym-access-guard.service';
import { TrainerGymAccessService } from '../src/components/trainer-gym-access/trainer-gym-access.service';
import { TrainerGymAccessAdminService } from '../src/components/trainer-gym-access/trainer-gym-access-admin.service';
import { ProgramService } from '../src/components/program/program.service';
import { ReservationService } from '../src/components/reservation/reservation.service';
import { ReservationUserService } from '../src/components/reservation/reservation-user.service';
import { ReviewService } from '../src/components/review/review.service';
import { AvailabilityService } from '../src/components/availability/availability.service';
import { MemberService } from '../src/components/member/member.service';
import { TrainerGymAccess } from '../src/libs/dto/trainer-gym-access/trainer-gym-access';
import {
	TrainerGymAccessStatus as Status,
	TrainerGymRelationshipType as Relationship,
} from '../src/libs/enums/trainer-gym-access.enum';
import { Program } from '../src/libs/dto/program/program';
import { ProgramInput, ProgramSearch } from '../src/libs/dto/program/program.input';
import { ProgramUpdate } from '../src/libs/dto/program/program.update';
import { Member } from '../src/libs/dto/member/member';
import { AdminGym } from '../src/libs/dto/gym/gym';
import { Reservation } from '../src/libs/dto/reservation/reservation';
import { MemberType, MemberStatus } from '../src/libs/enums/member.enum';
import { ProgramType, ProgramCategory, ProgramLocation, ProgramStatus } from '../src/libs/enums/program.enum';
import { GymLocation, GymStatus } from '../src/libs/enums/gym.enum';
import { ReservationStatus } from '../src/libs/enums/reservation.enum';
import { TrainerScheduleDayOfWeek } from '../src/libs/enums/trainer-schedule.enum';
import { LikeGroup } from '../src/libs/enums/like.enum';
import { GraphQLAuthContext } from '../src/libs/types/auth-context';
import { fixtureAccessToken } from './auth-session.fixture';
import { programGymStages } from '../src/libs/gym.aggregation';
import * as availability from '../src/libs/availability';

const date = '2030-01-08',
	page = { page: 1, limit: 100, search: {} };
function gate() {
	let release!: () => void;
	const promise = new Promise<void>((resolve) => {
		release = resolve;
	});
	return { promise, release };
}

// Owned loopback database only. Never import normal AppModule/DatabaseModule or configured connection values.
describe('Trainer Gym Access security enforcement and commit ordering', () => {
	let mongo: MongoMemoryReplSet, app: INestApplication, connection: Connection;
	let catalog: ProgramService, booking: ReservationService, history: ReservationUserService, reviews: ReviewService;
	let slots: AvailabilityService, people: MemberService, guard: TrainerGymAccessGuardService;
	let owner: TrainerGymAccessService, moderation: TrainerGymAccessAdminService;
	let accesses: Model<TrainerGymAccess>,
		programs: Model<Program>,
		members: Model<Member>,
		gyms: Model<AdminGym>,
		reservations: Model<Reservation>;
	let trainer: Member, other: Member, user: Member, secondUser: Member, admin: Member, gym: AdminGym;
	beforeAll(async () => {
		mongo = await MongoMemoryReplSet.create({
			binary: { version: '8.2.6', downloadDir: resolve('.tmp/mongodb-binaries') },
			replSet: { count: 1, ip: '127.0.0.1', storageEngine: 'wiredTiger', dbName: 'trainer_gym_enforcement_owned' },
		});
		const uri = mongo.getUri('trainer_gym_enforcement_owned');
		if (!/^mongodb:\/\/127\.0\.0\.1:\d+\/trainer_gym_enforcement_owned(?:\?|$)/.test(uri))
			throw new Error('Owned test database required');
		const module = await Test.createTestingModule({
			imports: [
				MongooseModule.forRoot(uri, { serverSelectionTimeoutMS: 5000 }),
				ComponentsModule,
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
		programs = connection.model<Program>('Program');
		members = connection.model<Member>('Member');
		gyms = connection.model<AdminGym>('Gym');
		reservations = connection.model<Reservation>('Reservation');
		catalog = module.get(ProgramService);
		booking = module.get(ReservationService);
		history = module.get(ReservationUserService);
		reviews = module.get(ReviewService);
		slots = module.get(AvailabilityService);
		people = module.get(MemberService);
		guard = module.get(TrainerGymAccessGuardService);
		owner = module.get(TrainerGymAccessService);
		moderation = module.get(TrainerGymAccessAdminService);
	});
	afterAll(async () => {
		await app?.close();
		await mongo?.stop();
	});
	afterEach(() => jest.restoreAllMocks());
	beforeEach(async () => {
		jest.spyOn(availability, 'getSeoulDateTime').mockReturnValue({ reservationDate: '2030-01-07', time: '08:00' });
		await Promise.all(Object.values(connection.models).map((model) => model.deleteMany({}).exec()));
		[trainer, other, user, secondUser, admin] = await members.create(
			[MemberType.TRAINER, MemberType.TRAINER, MemberType.USER, MemberType.USER, MemberType.ADMIN].map(
				(memberType, i) => ({
					memberType,
					memberNick: 'access-security-' + i,
					memberPhone: 'owned-phone-' + i,
					memberPassword: 'owned-secret',
				}),
			),
		);
		gym = await venue('First Gym');
		for (const account of [trainer, other])
			await connection.model('TrainerSchedule').create({
				memberId: account._id,
				dayOfWeek: TrainerScheduleDayOfWeek.TUE,
				isAvailable: true,
				startTime: '09:00',
				endTime: '18:00',
			});
	});
	async function venue(gymName: string) {
		return await gyms.create({
			gymName,
			gymStatus: GymStatus.ACTIVE,
			gymLocation: GymLocation.SEOUL,
			gymAddress: 'Owned Seoul venue',
			gymImages: ['uploads/gym/10000000-0000-4000-8000-000000000001.jpg'],
		});
	}
	function input(changes: Partial<ProgramInput> = {}): ProgramInput {
		return {
			createRequestId: randomUUID(),
			programType: ProgramType.PT_1ON1,
			programCategory: ProgramCategory.YOGA,
			programLocation: ProgramLocation.SEOUL,
			programAddress: gym.gymAddress,
			programName: 'Owned access program',
			programPrice: 1000,
			programDuration: 60,
			programCapacity: 1,
			programImages: ['uploads/program/owned.jpg'],
			...changes,
		};
	}
	async function approve(account = trainer, target = gym, previousAccessId?: string) {
		const pending = await owner.submitTrainerGymAccess(account._id, {
			gymId: String(target._id),
			relationshipType: Relationship.FACILITY_PERMISSION,
			requestNote: 'Permission to teach at this venue.',
			...(previousAccessId ? { previousAccessId } : {}),
		});
		return await moderation.reviewTrainerGymAccess(admin._id, {
			accessId: String(pending._id),
			decision: Status.APPROVED,
		});
	}
	async function state(status: Status, account = trainer, target = gym) {
		return await accesses.create({
			trainerId: account._id,
			gymId: target._id,
			status,
			relationshipType: Relationship.FACILITY_PERMISSION,
			requestNote: 'Owned authorization test record.',
		});
	}
	const revoke = (accessId: Types.ObjectId) =>
		moderation.revokeTrainerGymAccess(admin._id, {
			accessId: String(accessId),
			revocationReason: 'Permission has been withdrawn.',
		});
	const create = (changes: Partial<ProgramInput> = {}, account = trainer) =>
		catalog.createProgram(account._id, input(changes));
	const legacy = (changes: Partial<Program> = {}, account = trainer) =>
		programs.create({ ...input(), memberId: account._id, gymId: gym._id, ...changes });
	const edit = (program: Program, changes: Partial<ProgramUpdate>, byAdmin = false) => {
		const update = { _id: program._id, expectedRevision: program.programRevision, ...changes };
		return byAdmin ? catalog.updateProgramByAdmin(update) : catalog.updateProgram(trainer._id, update);
	};
	const book = (program: Program, account = user, startTime = '09:00') =>
		booking.createReservation(account._id, { programId: String(program._id), reservationDate: date, startTime });
	const list = (search: ProgramSearch = {}, number = 1, limit = 100) =>
		catalog.getPrograms(null, { page: number, limit, search });
	const trainers = (number = 1, limit = 100) =>
		people.getTrainers(user._id, { page: number, limit, search: { gymId: String(gym._id) } });
	const total = (result: { metaCounter: { total: number }[] }) => result.metaCounter[0]?.total ?? 0;
	async function gql(
		query: string,
		variables: object,
		account?: Member,
	): Promise<{ data?: Record<string, unknown>; errors?: { message: string }[] }> {
		const operation = request(app.getHttpServer() as Server)
			.post('/graphql')
			.set('Apollo-Require-Preflight', 'true');
		if (account) operation.set('Authorization', 'Bearer ' + (await fixtureAccessToken(account, app)));
		return (await operation.send({ query, variables })).body as {
			data?: Record<string, unknown>;
			errors?: { message: string }[];
		};
	}

	it('fails closed if the reusable fence is called outside a transaction', async () => {
		const access = await approve(),
			before = await accesses.findById(access._id).lean(),
			session = await connection.startSession();
		try {
			await expect(guard.fenceApprovedAccess(trainer._id, gym._id, session)).rejects.toThrow('active transaction');
		} finally {
			await session.endSession();
		}
		expect(await accesses.findById(access._id).lean()).toEqual(before);
	});
	it('fences the same approved document without changing any moderation/business history', async () => {
		const access = await approve(),
			before = await accesses.findById(access._id).lean();
		await accesses.db.transaction((session) => guard.fenceApprovedAccess(trainer._id, gym._id, session));
		const after = await accesses.findById(access._id).lean();
		expect(after).toEqual({ ...before, __v: before!.__v + 1 });
	});
	it.each([Status.PENDING, Status.REJECTED, Status.REVOKED, 'ABSENT'] as const)(
		'rejects %s in the transactional fence',
		async (status) => {
			if (status !== 'ABSENT') await state(status);
			await expect(
				accesses.db.transaction((session) => guard.fenceApprovedAccess(trainer._id, gym._id, session)),
			).rejects.toThrow('not authorized');
		},
	);
	it.each(['trainer', 'gym'])('rejects a wrong %s even when another pair is approved', async (wrong) => {
		await approve();
		await expect(
			accesses.db.transaction((session) =>
				guard.fenceApprovedAccess(
					wrong === 'trainer' ? other._id : trainer._id,
					wrong === 'gym' ? new Types.ObjectId() : gym._id,
					session,
				),
			),
		).rejects.toThrow('not authorized');
	});
	it('rolls back the access version if a later write fails', async () => {
		const access = await approve(),
			before = await accesses.findById(access._id).lean();
		await expect(
			accesses.db.transaction(async (session) => {
				await guard.fenceApprovedAccess(trainer._id, gym._id, session);
				throw new Error('Owned later failure');
			}),
		).rejects.toThrow('later failure');
		expect(await accesses.findById(access._id).lean()).toEqual(before);
	});
	it('creates a linked Program only with owner approval', async () => {
		await approve();
		const program = await create({ gymId: String(gym._id) });
		expect(program.memberId).toEqual(trainer._id);
		expect(program.gymId).toEqual(gym._id);
		expect(total(await list())).toBe(1);
	});
	it.each([Status.PENDING, Status.REJECTED, Status.REVOKED, 'ABSENT'] as const)(
		'blocks linked create for %s and rolls back counter/receipt',
		async (status) => {
			if (status !== 'ABSENT') await state(status);
			const before = await members.findById(trainer._id).lean();
			await expect(create({ gymId: String(gym._id) })).rejects.toThrow('not authorized');
			expect(await programs.countDocuments()).toBe(0);
			expect(await connection.model('ProgramCreateRequest').countDocuments()).toBe(0);
			expect(await members.findById(trainer._id).lean()).toEqual(before);
		},
	);
	it.each([ProgramType.PT_1ON1, ProgramType.GROUP_CLASS, ProgramType.ONLINE])(
		'creates independent %s without any Gym access',
		async (programType) => {
			const online = programType === ProgramType.ONLINE;
			const program = await create({
				programType,
				programCapacity: programType === ProgramType.PT_1ON1 ? 1 : 5,
				...(online ? { programLocation: ProgramLocation.ONLINE, programAddress: null } : {}),
			});
			expect(program.gymId).toBeNull();
			expect(total(await list())).toBe(1);
		},
	);
	it('does not substitute Admin or other Trainer permission for the authenticated owner', async () => {
		await state(Status.APPROVED, admin);
		await approve(other);
		await expect(create({ gymId: String(gym._id) })).rejects.toThrow('not authorized');
		await expect(create({ gymId: String(gym._id) }, admin)).rejects.toThrow('active trainer');
	});
	it.each([GymStatus.PAUSED, GymStatus.DELETE])('retains %s Gym validation after approval', async (gymStatus) => {
		await approve();
		await gyms.updateOne({ _id: gym._id }, { gymStatus });
		await expect(create({ gymId: String(gym._id) })).rejects.toThrow('ACTIVE Gym');
	});
	it.each([{ programAddress: 'Wrong venue' }, { programLocation: ProgramLocation.BUSAN }])(
		'retains location/address validation %j',
		async (patch) => {
			await approve();
			await expect(create({ gymId: String(gym._id), ...patch })).rejects.toThrow('must match');
		},
	);
	it('reconciles the same committed create receipt after revoke without restoring eligibility', async () => {
		const access = await approve(),
			payload = input({ gymId: String(gym._id) });
		const created = await catalog.createProgram(trainer._id, payload),
			before = await programs.findById(created._id).lean();
		await revoke(access._id);
		expect((await catalog.createProgram(trainer._id, payload))._id).toEqual(created._id);
		expect(await programs.countDocuments()).toBe(1);
		expect(await connection.model('ProgramCreateRequest').countDocuments()).toBe(1);
		expect(await programs.findById(created._id).lean()).toEqual(before);
		expect(total(await list())).toBe(0);
		await expect(book(created)).rejects.toThrow('not authorized');
		await expect(catalog.createProgram(trainer._id, { ...payload, programName: 'Different intent' })).rejects.toThrow(
			'different Program',
		);
	});
	it('requires target permission for null -> Gym and Admin edits use the Program owner', async () => {
		let program = await create();
		await state(Status.APPROVED, admin);
		for (const byAdmin of [false, true])
			await expect(edit(program, { gymId: String(gym._id) }, byAdmin)).rejects.toThrow('not authorized');
		await approve();
		program = await edit(program, { gymId: String(gym._id) }, true);
		expect(program.gymId).toEqual(gym._id);
	});
	it('requires Gym B approval but permits leaving revoked Gym A', async () => {
		const access = await approve();
		let program = await create({ gymId: String(gym._id) });
		await revoke(access._id);
		const second = await venue('Second Gym');
		await expect(edit(program, { gymId: String(second._id) })).rejects.toThrow('not authorized');
		await approve(trainer, second);
		program = await edit(program, { gymId: String(second._id) });
		expect(program.gymId).toEqual(second._id);
	});
	it.each(['unlink', 'online'])('permits %s from revoked Gym without requiring its permission', async (operation) => {
		const access = await approve();
		const program = await create({ gymId: String(gym._id) });
		await revoke(access._id);
		const updated = await edit(program, {
			gymId: null,
			...(operation === 'online'
				? { programType: ProgramType.ONLINE, programLocation: ProgramLocation.ONLINE, programAddress: null }
				: {}),
		});
		expect(updated.gymId).toBeNull();
		expect(total(await list())).toBe(1);
	});
	it('permits non-venue metadata edits and pause after revoke, but blocks reactivation', async () => {
		const access = await approve();
		let program = await create({ gymId: String(gym._id) });
		await revoke(access._id);
		program = await edit(program, { programDesc: 'Permitted description edit', programPrice: 2000 });
		program = await edit(program, { programStatus: ProgramStatus.PAUSED });
		await expect(edit(program, { programStatus: ProgramStatus.ACTIVE })).rejects.toThrow('not authorized');
		await approve(trainer, gym, String(access._id));
		expect((await edit(program, { programStatus: ProgramStatus.ACTIVE })).programStatus).toBe(ProgramStatus.ACTIVE);
	});
	it('keeps expectedRevision and future-reservation unlink protections after revoke', async () => {
		const access = await approve();
		let program = await create({ gymId: String(gym._id) });
		const booked = await book(program);
		await revoke(access._id);
		await expect(edit(program, { gymId: null })).rejects.toThrow('upcoming reservations');
		const before = program;
		program = await edit(program, { programPrice: 2000 });
		await expect(edit(before, { programDesc: 'Stale metadata' })).rejects.toThrow('has changed');
		expect((await reservations.findById(booked._id).lean())!.venueSnapshot!.gymId).toEqual(gym._id);
	});
	it.each([Status.PENDING, Status.REJECTED, Status.REVOKED, 'ABSENT'] as const)(
		'hides stored ACTIVE linked Program with %s access across public paths',
		async (status) => {
			if (status !== 'ABSENT') await state(status);
			const program = await legacy();
			expect(total(await list())).toBe(0);
			await expect(catalog.getProgram(null, program._id)).rejects.toThrow('Program not found');
			await expect(
				slots.getProgramAvailability({ programId: String(program._id), reservationDate: date }),
			).rejects.toThrow('Program not found');
			expect(total(await list({ gymId: String(gym._id) }))).toBe(0);
			expect(total(await trainers())).toBe(0);
			expect(total(await catalog.getTrainerPrograms(trainer._id, page))).toBe(1);
			expect(total(await catalog.getAllProgramsByAdmin(page))).toBe(1);
		},
	);
	it('keeps ACTIVE Trainer/Gym rules in public eligibility', async () => {
		await approve();
		const program = await create({ gymId: String(gym._id) });
		await gyms.updateOne({ _id: gym._id }, { gymStatus: GymStatus.PAUSED });
		expect(total(await list())).toBe(0);
		await gyms.updateOne({ _id: gym._id }, { gymStatus: GymStatus.ACTIVE });
		await members.updateOne({ _id: trainer._id }, { memberStatus: MemberStatus.BLOCK });
		expect(total(await list())).toBe(0);
		await expect(catalog.getProgram(null, program._id)).rejects.toThrow('Program not found');
	});
	it('filters before pages/totals for public search, Trainer Programs and Gym Programs', async () => {
		await legacy({ programName: 'Access search hidden' });
		await approve();
		// Hide that same relation by moving its owner to another unapproved Trainer.
		await programs.updateMany({}, { memberId: other._id });
		const first = await create({ gymId: String(gym._id), programName: 'Access search one' }),
			second = await create({ gymId: String(gym._id), programName: 'Access search two' });
		for (const search of [{ text: 'Access search' }, { memberId: String(trainer._id) }, { gymId: String(gym._id) }]) {
			const a = await list(search, 1, 1),
				b = await list(search, 2, 1);
			expect(total(a)).toBe(2);
			expect(total(b)).toBe(2);
			expect(a.list[0]._id.equals(b.list[0]._id)).toBe(false);
			expect([String(a.list[0]._id), String(b.list[0]._id)].sort()).toEqual(
				[String(first._id), String(second._id)].sort(),
			);
		}
	});
	it('derived Gym Trainers require eligible Programs and are unique before pagination', async () => {
		await approve();
		await approve(other);
		expect(total(await trainers())).toBe(0);
		await create({ gymId: String(gym._id) });
		await create({ gymId: String(gym._id) });
		await create({ gymId: String(gym._id) }, other);
		const first = await trainers(1, 1),
			second = await trainers(2, 1);
		expect(total(first)).toBe(2);
		expect(total(second)).toBe(2);
		expect(first.list[0]._id.equals(second.list[0]._id)).toBe(false);
		const access = await accesses.findOne({ trainerId: trainer._id, gymId: gym._id, status: Status.APPROVED }).lean();
		await revoke(access!._id);
		expect(total(await trainers())).toBe(1);
	});
	it('books with the authoritative Program owner and snapshots the venue', async () => {
		await approve();
		const program = await create({ gymId: String(gym._id) }),
			record = await book(program);
		expect(record.trainerId).toEqual(trainer._id);
		expect(record.memberId).toEqual(user._id);
		expect(record.venueSnapshot).toMatchObject({
			gymId: gym._id,
			gymName: gym.gymName,
			programLocation: ProgramLocation.SEOUL,
			programAddress: gym.gymAddress,
		});
	});
	it.each([Status.PENDING, Status.REJECTED, Status.REVOKED, 'ABSENT'] as const)(
		'blocks new booking for %s access without retaining any transaction writes',
		async (status) => {
			if (status !== 'ABSENT') await state(status);
			const program = await legacy();
			const before = await programs.findById(program._id).lean(),
				trainerBefore = await members.findById(trainer._id).lean();
			await expect(book(program)).rejects.toThrow('not authorized');
			expect(await reservations.countDocuments()).toBe(0);
			expect(await programs.findById(program._id).lean()).toEqual(before);
			expect(await members.findById(trainer._id).lean()).toEqual(trainerBefore);
		},
	);
	it.each(['bookingUser', 'otherTrainer'])('does not authorize booking with the %s approved pair', async (identity) => {
		await state(Status.APPROVED, identity === 'bookingUser' ? user : other);
		const program = await legacy();
		await expect(book(program)).rejects.toThrow('not authorized');
		expect(await reservations.countDocuments()).toBe(0);
	});
	it.each([ProgramType.PT_1ON1, ProgramType.GROUP_CLASS])(
		'preserves independent %s booking with no access',
		async (programType) => {
			const program = await create({ programType, programCapacity: programType === ProgramType.PT_1ON1 ? 1 : 5 }),
				record = await book(program);
			expect(record.venueSnapshot!.gymId).toBeNull();
			expect(record.reservationStatus).toBe(ReservationStatus.PENDING);
		},
	);
	it('preserves ONLINE booking rejection and empty availability without requiring access', async () => {
		const program = await create({
			programType: ProgramType.ONLINE,
			programLocation: ProgramLocation.ONLINE,
			programAddress: null,
		});
		expect(await slots.getProgramAvailability({ programId: String(program._id), reservationDate: date })).toEqual([]);
		await expect(book(program)).rejects.toThrow('Only PT_1ON1 and GROUP_CLASS');
	});
	it('preserves reservation history, status, snapshot and completed review eligibility after revoke', async () => {
		const access = await approve(),
			program = await create({ gymId: String(gym._id) }),
			record = await book(program);
		const before = await reservations.findById(record._id).lean();
		await revoke(access._id);
		expect(await reservations.findById(record._id).lean()).toEqual(before);
		expect((await history.getMyReservations(user._id, page)).list[0]._id).toEqual(record._id);
		await reservations.updateOne({ _id: record._id }, { reservationStatus: ReservationStatus.COMPLETED });
		const review = await reviews.createReview(user._id, {
			reservationId: String(record._id),
			rating: 5,
			content: 'Historical completed reservation remains reviewable.',
		});
		expect(review.programId).toEqual(program._id);
		expect((await reviews.getReviews({ ...page, search: { programId: String(program._id) } })).list[0]._id).toEqual(
			review._id,
		);
		expect((await reservations.findById(record._id).lean())!.venueSnapshot).toEqual(before!.venueSnapshot);
	});
	it('new approved reapplication restores derived visibility/booking without rewriting Program', async () => {
		const first = await approve(),
			program = await create({ gymId: String(gym._id) }),
			before = await programs.findById(program._id).lean();
		await revoke(first._id);
		expect(total(await list())).toBe(0);
		expect(total(await trainers())).toBe(0);
		const next = await approve(trainer, gym, String(first._id));
		expect(next._id.equals(first._id)).toBe(false);
		expect((await accesses.findById(first._id).lean())!.status).toBe(Status.REVOKED);
		expect(total(await list())).toBe(1);
		expect(total(await trainers())).toBe(1);
		expect(await programs.findById(program._id).lean()).toEqual(before);
		await expect(book(program)).resolves.toBeDefined();
	});

	async function fenceWins<T>(operation: () => Promise<T>, accessId: Types.ObjectId): Promise<T> {
		const fenced = gate(),
			resume = gate(),
			revokeEntered = gate();
		const original = guard.fenceApprovedAccess.bind(guard) as typeof guard.fenceApprovedAccess;
		jest.spyOn(guard, 'fenceApprovedAccess').mockImplementationOnce(async (...args: Parameters<typeof original>) => {
			await original(...args);
			fenced.release();
			await resume.promise;
		});
		const pending = operation();
		await fenced.promise;
		const write = accesses.collection.findOneAndUpdate.bind(
			accesses.collection,
		) as typeof accesses.collection.findOneAndUpdate;
		jest.spyOn(accesses.collection, 'findOneAndUpdate').mockImplementationOnce((...args: Parameters<typeof write>) => {
			revokeEntered.release();
			return write(...args);
		});
		const revocation = revoke(accessId);
		await revokeEntered.promise;
		resume.release();
		const [result] = await Promise.all([pending, revocation]);
		return result;
	}
	async function revokeWins(operation: () => Promise<unknown>, accessId: Types.ObjectId): Promise<void> {
		const revoked = gate(),
			resume = gate(),
			attempted = gate();
		const write = accesses.collection.findOneAndUpdate.bind(
			accesses.collection,
		) as typeof accesses.collection.findOneAndUpdate;
		jest
			.spyOn(accesses.collection, 'findOneAndUpdate')
			.mockImplementationOnce(async (...args: Parameters<typeof write>) => {
				const result = await write(...args);
				revoked.release();
				await resume.promise;
				return result;
			});
		const revocation = revoke(accessId);
		await revoked.promise;
		const original = guard.fenceApprovedAccess.bind(guard) as typeof guard.fenceApprovedAccess;
		const guardSpy = jest
			.spyOn(guard, 'fenceApprovedAccess')
			.mockImplementation(async (...args: Parameters<typeof original>) => {
				attempted.release();
				return await original(...args);
			});
		const pending = operation().then(
			() => null,
			(error: unknown) => error,
		);
		await attempted.promise;
		resume.release();
		await revocation;
		expect(await pending).toBeInstanceOf(Error);
		// A real write conflict restarts the transaction; the new attempt must check access again.
		expect(guardSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
	}
	it('booking commits first while revoke contends: preserves booking then denies subsequent bookings', async () => {
		const access = await approve(),
			program = await create({ gymId: String(gym._id) });
		const record = await fenceWins(() => book(program), access._id);
		expect((await accesses.findById(access._id).lean())!.status).toBe(Status.REVOKED);
		expect((await reservations.findById(record._id).lean())!.reservationStatus).toBe(ReservationStatus.PENDING);
		expect((await reservations.findById(record._id).lean())!.venueSnapshot).toEqual({
			gymId: gym._id,
			gymName: gym.gymName,
			programLocation: program.programLocation,
			programAddress: program.programAddress,
		});
		await expect(book(program, secondUser, '10:00')).rejects.toThrow('not authorized');
		expect(await reservations.countDocuments()).toBe(1);
	});
	it('revoke commits first while booking has an old snapshot: retries stay fenced and insert nothing', async () => {
		const access = await approve(),
			program = await create({ gymId: String(gym._id) }),
			before = await programs.findById(program._id).lean();
		await revokeWins(() => book(program), access._id);
		expect(await reservations.countDocuments()).toBe(0);
		expect(await programs.findById(program._id).lean()).toEqual(before);
	});
	it('simultaneous booking/revoke resolves to exactly one valid commit-ordered outcome', async () => {
		const access = await approve(),
			program = await create({ gymId: String(gym._id) });
		const results = await Promise.allSettled([book(program), revoke(access._id)]);
		expect(results[1].status).toBe('fulfilled');
		expect(await reservations.countDocuments()).toBe(results[0].status === 'fulfilled' ? 1 : 0);
		expect((await accesses.findById(access._id).lean())!.status).toBe(Status.REVOKED);
		await expect(book(program, secondUser, '10:00')).rejects.toThrow('not authorized');
	});
	it.each(['create', 'reassign'])('%s fences target access and commits before contending revoke', async (operation) => {
		const target = await venue('Target Gym'),
			targetAccess = await approve(trainer, target);
		await approve();
		const source = operation === 'reassign' ? await create({ gymId: String(gym._id) }) : null;
		const result = await fenceWins(
			() => (source ? edit(source, { gymId: String(target._id) }) : create({ gymId: String(target._id) })),
			targetAccess._id,
		);
		expect(result.gymId).toEqual(target._id);
		expect((await programs.findById(result._id).lean())!.programStatus).toBe(ProgramStatus.ACTIVE);
		expect(total(await list())).toBe(0);
	});
	it.each(['create', 'reassign'])(
		'revoke wins against %s: retries cannot establish the target link',
		async (operation) => {
			const target = await venue('Target Gym'),
				targetAccess = await approve(trainer, target);
			await approve();
			const source = operation === 'reassign' ? await create({ gymId: String(gym._id) }) : null;
			const before = source ? await programs.findById(source._id).lean() : null;
			await revokeWins(
				() => (source ? edit(source, { gymId: String(target._id) }) : create({ gymId: String(target._id) })),
				targetAccess._id,
			);
			if (source) expect(await programs.findById(source._id).lean()).toEqual(before);
			else {
				expect(await programs.countDocuments()).toBe(0);
				expect(await connection.model('ProgramCreateRequest').countDocuments()).toBe(0);
			}
		},
	);
	it('uses the existing partial pair index for the actual correlated public lookup on owned data', async () => {
		await approve();
		const program = await create({ gymId: String(gym._id) });
		await accesses.insertMany(
			Array.from({ length: 300 }, (_, i) => ({
				trainerId: new Types.ObjectId(),
				gymId: gym._id,
				status: i % 2 ? Status.REJECTED : Status.APPROVED,
				relationshipType: Relationship.FACILITY_PERMISSION,
				requestNote: 'Synthetic owned explain record.',
			})),
		);
		const explain: unknown = await programs
			.aggregate([{ $match: { _id: program._id } }, ...programGymStages(true)])
			.explain('executionStats');
		const plan = explain as {
			stages?: {
				$lookup?: { from?: string };
				indexesUsed?: string[];
				totalDocsExamined?: number;
				collectionScans?: number;
			}[];
		};
		const accessStage = plan.stages?.find((stage) => stage.$lookup?.from === 'trainerGymAccesses');
		writeFileSync(
			join(tmpdir(), 'GYMFLOW_TGB3_ACCESS_PLAN.json'),
			JSON.stringify(
				{
					database: 'trainer_gym_enforcement_owned',
					indexesUsed: accessStage?.indexesUsed,
					collectionScans: accessStage?.collectionScans,
					totalDocsExamined: accessStage?.totalDocsExamined,
				},
				null,
				2,
			),
		);
		expect(accessStage?.indexesUsed).toContain('trainerId_1_gymId_1');
		expect(accessStage?.collectionScans).toBe(0);
		expect(accessStage?.totalDocsExamined).toBeLessThanOrEqual(1);
	});
	it('favorites, visits, likes, detail and availability share public eligibility without moderation leakage', async () => {
		const access = await approve(),
			program = await create({ gymId: String(gym._id) });
		await catalog.getProgram(user._id, program._id);
		await catalog.likeTargetProgram(user._id, program._id);
		expect(total(await catalog.getFavorites(user._id, page))).toBe(1);
		expect(total(await catalog.getVisited(user._id, page))).toBe(1);
		expect(
			(await slots.getProgramAvailability({ programId: String(program._id), reservationDate: date })).length,
		).toBeGreaterThan(0);
		await revoke(access._id);
		expect(total(await catalog.getFavorites(user._id, page))).toBe(0);
		expect(total(await catalog.getVisited(user._id, page))).toBe(0);
		await expect(catalog.likeTargetProgram(user._id, program._id)).rejects.toThrow('Program not found');
		await expect(catalog.getProgram(user._id, program._id)).rejects.toThrow('Program not found');
		const result = await gql('query($programId:String!){getProgram(programId:$programId){_id}}', {
			programId: String(program._id),
		});
		expect(result.errors?.[0].message).toBe('Program not found');
		expect(JSON.stringify(result)).not.toMatch(/REVOKED|reviewedBy|revokedBy/);
		expect(await connection.model('Like').countDocuments({ likeGroup: LikeGroup.PROGRAM })).toBe(1);
	});
});
