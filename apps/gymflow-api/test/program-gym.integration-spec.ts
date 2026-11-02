import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { GraphQLModule, GraphQLSchemaHost } from '@nestjs/graphql';
import { ApolloDriver } from '@nestjs/apollo';
import { MongooseModule, getConnectionToken } from '@nestjs/mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection, Model, Types } from 'mongoose';
import { GraphQLInputObjectType, GraphQLObjectType } from 'graphql';
import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { Server } from 'node:http';
import request from 'supertest';
import { ComponentsModule } from '../src/components/components.module';
import { ProgramService } from '../src/components/program/program.service';
import { GymService } from '../src/components/gym/gym.service';
import { MemberService } from '../src/components/member/member.service';
import { ReservationService } from '../src/components/reservation/reservation.service';
import { ReservationUserService } from '../src/components/reservation/reservation-user.service';
import { ReviewService } from '../src/components/review/review.service';
import { AvailabilityService } from '../src/components/availability/availability.service';
import { Program } from '../src/libs/dto/program/program';
import { ProgramInput, ProgramSearch } from '../src/libs/dto/program/program.input';
import { ProgramUpdate } from '../src/libs/dto/program/program.update';
import { GymUpdate } from '../src/libs/dto/gym/gym.update';
import { AdminGym } from '../src/libs/dto/gym/gym';
import { Member } from '../src/libs/dto/member/member';
import { Reservation } from '../src/libs/dto/reservation/reservation';
import { ProgramCreateRequest } from '../src/libs/types/program-create-request';
import { TrainerGymAccess } from '../src/libs/dto/trainer-gym-access/trainer-gym-access';
import { MemberStatus, MemberType } from '../src/libs/enums/member.enum';
import { ProgramType, ProgramCategory, ProgramLocation, ProgramStatus } from '../src/libs/enums/program.enum';
import { GymLocation, GymStatus } from '../src/libs/enums/gym.enum';
import { ReservationStatus } from '../src/libs/enums/reservation.enum';
import { TrainerScheduleDayOfWeek } from '../src/libs/enums/trainer-schedule.enum';
import { GraphQLAuthContext } from '../src/libs/types/auth-context';
import { fixtureAccessToken } from './auth-session.fixture';
import * as availability from '../src/libs/availability';

function gate() {
	let release!: () => void;
	const promise = new Promise<void>((resolve) => {
		release = resolve;
	});
	return { promise, release };
}
const image = 'uploads/gym/10000000-0000-4000-8000-000000000001.png';
const date = '2030-01-08';
const inquiry = { page: 1, limit: 100, search: {} };
const legacyFields = [
	'programType',
	'programCategory',
	'programLocation',
	'programName',
	'programAddress',
	'programPrice',
	'programDuration',
	'programCapacity',
	'programImages',
	'programDesc',
] as const;

// Owned disposable replica set only. Never import AppModule, DatabaseModule or an application URI.
describe('Program Gym relation, public eligibility and transactional venue serialization', () => {
	let app: INestApplication, mongo: MongoMemoryReplSet, connection: Connection;
	let catalog: ProgramService,
		venue: GymService,
		people: MemberService,
		booking: ReservationService,
		history: ReservationUserService,
		reviews: ReviewService;
	let programs: Model<Program>, gyms: Model<AdminGym>, members: Model<Member>, reservations: Model<Reservation>;
	let user: Member, trainer: Member, other: Member, admin: Member, gym: AdminGym;
	beforeAll(async () => {
		mongo = await MongoMemoryReplSet.create({
			binary: { version: '8.2.6', downloadDir: resolve('.tmp/mongodb-binaries') },
			replSet: { count: 1, ip: '127.0.0.1', storageEngine: 'wiredTiger', dbName: 'program_gym_owned' },
		});
		const module = await Test.createTestingModule({
			imports: [
				MongooseModule.forRoot(mongo.getUri()),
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
		programs = connection.model<Program>('Program');
		gyms = connection.model<AdminGym>('Gym');
		members = connection.model<Member>('Member');
		reservations = connection.model<Reservation>('Reservation');
		catalog = module.get(ProgramService);
		venue = module.get(GymService);
		people = module.get(MemberService);
		booking = module.get(ReservationService);
		history = module.get(ReservationUserService);
		reviews = module.get(ReviewService);
	});
	afterAll(async () => {
		await app?.close();
		await mongo?.stop();
	});
	beforeEach(async () => {
		jest.spyOn(availability, 'getSeoulDateTime').mockReturnValue({ reservationDate: '2030-01-07', time: '08:00' });
		await Promise.all(Object.values(connection.models).map((model) => model.deleteMany({}).exec()));
		[user, trainer, other, admin] = await members.create(
			[MemberType.USER, MemberType.TRAINER, MemberType.TRAINER, MemberType.ADMIN].map((memberType, index) => ({
				memberType,
				memberNick: 'link-actor-' + index,
				memberPhone: 'link-phone-' + index,
				memberPassword: 'fixture-only',
			})),
		);
		gym = await gyms.create({
			gymName: 'Original Gym',
			gymLocation: GymLocation.SEOUL,
			gymAddress: 'Seoul venue',
			gymImages: [image],
			gymStatus: GymStatus.ACTIVE,
		});
		// Explicit permissions for this owned venue-regression fixture, never application data.
		await grant(trainer._id, gym._id);
		await grant(other._id, gym._id);
		await connection.model('TrainerSchedule').create({
			memberId: trainer._id,
			dayOfWeek: TrainerScheduleDayOfWeek.TUE,
			isAvailable: true,
			startTime: '09:00',
			endTime: '18:00',
		});
	});
	afterEach(() => jest.restoreAllMocks());
	const input = (extra: Partial<ProgramInput> = {}): ProgramInput => ({
		createRequestId: randomUUID(),
		programType: ProgramType.PT_1ON1,
		programCategory: ProgramCategory.YOGA,
		programLocation: ProgramLocation.SEOUL,
		programAddress: ' Seoul venue ',
		programName: 'Linked program',
		programPrice: 1000,
		programDuration: 60,
		programCapacity: 1,
		programImages: ['fixture.jpg'],
		...extra,
	});
	const create = (extra: Partial<ProgramInput> = {}, owner?: Member) =>
		catalog.createProgram((owner ?? trainer)._id, input(extra));
	const linked = () => create({ gymId: String(gym._id) });
	const edit = (program: Program, extra: Partial<ProgramUpdate>, byAdmin = false) => {
		const patch = { _id: program._id, expectedRevision: program.programRevision, ...extra };
		return byAdmin ? catalog.updateProgramByAdmin(patch) : catalog.updateProgram(trainer._id, patch);
	};
	const gymEdit = (extra: Partial<GymUpdate>, record?: AdminGym) =>
		venue.updateGymByAdmin(admin._id, {
			_id: String((record ?? gym)._id),
			expectedRevision: (record ?? gym).gymRevision,
			...extra,
		});
	const book = (program: Program) =>
		booking.createReservation(user._id, { programId: String(program._id), reservationDate: date, startTime: '09:00' });
	const list = (search: ProgramSearch = {}, page = 1, limit = 100) =>
		catalog.getPrograms(null, { page, limit, search });
	const trainers = (gymId?: string, page = 1, limit = 100) =>
		people.getTrainers(user._id, { page, limit, search: gymId === undefined ? {} : { gymId } });
	const total = (result: { metaCounter: { total: number }[] }) => result.metaCounter[0]?.total ?? 0;
	async function gql(query: string, variables: Record<string, unknown>, actor: Member | null = trainer) {
		const req = request(app.getHttpServer() as Server)
			.post('/graphql')
			.set('Apollo-Require-Preflight', 'true');
		if (actor) req.set('Authorization', 'Bearer ' + (await fixtureAccessToken(actor, app)));
		return (await req.send({ query, variables })).body as {
			data?: Record<string, unknown>;
			errors?: { message: string }[];
		};
	}
	async function grant(trainerId: Types.ObjectId, gymId: Types.ObjectId) {
		const accessModel = connection.model<TrainerGymAccess>('TrainerGymAccess');
		await accessModel.create({
			trainerId,
			gymId,
			status: 'APPROVED',
			relationshipType: 'FACILITY_PERMISSION',
			requestNote: 'Owned regression permission.',
			reviewedBy: admin._id,
			reviewedAt: new Date(),
		});
	}
	async function secondGym(extra: object = {}) {
		const record = await gyms.create({
			gymName: 'Second Gym',
			gymLocation: GymLocation.SEOUL,
			gymAddress: 'Seoul venue',
			gymImages: [image],
			gymStatus: GymStatus.ACTIVE,
			...extra,
		});
		await grant(trainer._id, record._id);
		return record;
	}

	it.each([ProgramType.PT_1ON1, ProgramType.GROUP_CLASS])(
		'creates %s independently and with an ACTIVE Gym',
		async (programType) => {
			for (const gymId of [undefined, null, String(gym._id)]) {
				const program = await create({
					programType,
					gymId,
					programCapacity: programType === ProgramType.PT_1ON1 ? 1 : 8,
				});
				expect(program.gymId?.toString() ?? null).toBe(gymId ?? null);
			}
		},
	);
	it.each(['', 'bad', 'z'.repeat(24), new Types.ObjectId().toString()])(
		'rejects invalid/nonexistent new assignment %j atomically',
		async (gymId) => {
			await expect(create({ gymId })).rejects.toThrow();
			expect(await programs.countDocuments()).toBe(0);
			expect(await connection.model('ProgramCreateRequest').countDocuments()).toBe(0);
			expect((await members.findById(trainer._id).lean())!.memberPrograms).toBe(0);
		},
	);
	it.each([GymStatus.PAUSED, GymStatus.DELETE])('rejects %s assignment on create and update', async (gymStatus) => {
		await gyms.updateOne({ _id: gym._id }, { $set: { gymStatus } });
		await expect(linked()).rejects.toThrow('ACTIVE Gym');
		const program = await create();
		await expect(edit(program, { gymId: String(gym._id) })).rejects.toThrow('ACTIVE Gym');
		expect((await programs.findById(program._id).lean())!.gymId).toBeNull();
	});
	it.each([{ programLocation: ProgramLocation.BUSAN }, { programAddress: 'Different venue' }])(
		'rejects mismatch %j without changing client fields',
		async (patch) => {
			await expect(create({ gymId: String(gym._id), ...patch })).rejects.toThrow('must match');
			const program = await create();
			await expect(edit(program, { gymId: String(gym._id), ...patch })).rejects.toThrow('must match');
			expect((await programs.findById(program._id).lean())!.programAddress).toBe(' Seoul venue ');
		},
	);
	it('requires explicit unlink when transitioning ONLINE', async () => {
		await expect(
			create({ gymId: String(gym._id), programType: ProgramType.ONLINE, programLocation: ProgramLocation.ONLINE }),
		).rejects.toThrow('cannot have a Gym');
		const program = await linked();
		await expect(
			edit(program, { programType: ProgramType.ONLINE, programLocation: ProgramLocation.ONLINE }),
		).rejects.toThrow('cannot have a Gym');
		const online = await edit(program, {
			gymId: null,
			programType: ProgramType.ONLINE,
			programLocation: ProgramLocation.ONLINE,
			programAddress: null,
		});
		expect(online.gymId).toBeNull();
	});
	it('preserves ownership and existing ADMIN authority', async () => {
		const program = await linked();
		await expect(
			catalog.updateProgram(other._id, { _id: program._id, expectedRevision: 0, gymId: null }),
		).rejects.toThrow('not found');
		await expect(catalog.createProgram(user._id, input({ gymId: String(gym._id) }))).rejects.toThrow('active trainer');
		expect((await edit(program, { gymId: null }, true)).gymId).toBeNull();
		const result = await gql(
			'mutation($input:ProgramInput!){createProgram(input:$input){_id}}',
			{ input: input({ gymId: String(gym._id) }) },
			user,
		);
		expect(result.errors).toBeDefined();
	});
	it('keeps byte-identical legacy hash and recovers omitted/null historical retries', async () => {
		const payload = input();
		const expected = createHash('sha256')
			.update(JSON.stringify(legacyFields.map((key) => [key, payload[key] ?? null])))
			.digest('hex');
		const program = await catalog.createProgram(trainer._id, payload);
		const receipt = (await connection
			.model<ProgramCreateRequest>('ProgramCreateRequest')
			.findOne({ createRequestId: payload.createRequestId })
			.lean())!;
		expect(receipt.payloadHash).toBe(expected);
		for (const gymId of [undefined, null])
			expect((await catalog.createProgram(trainer._id, { ...payload, gymId }))._id).toEqual(program._id);
		expect(await programs.countDocuments()).toBe(1);
		await expect(catalog.createProgram(trainer._id, { ...payload, gymId: String(gym._id) })).rejects.toThrow(
			'different Program submission',
		);
	});
	it('normalizes linked hash, returns same Gym retry even after pause, conflicts on other Gym', async () => {
		const payload = input({ gymId: String(gym._id) });
		const program = await catalog.createProgram(trainer._id, payload);
		const receipt = (await connection
			.model<ProgramCreateRequest>('ProgramCreateRequest')
			.findOne({ createRequestId: payload.createRequestId })
			.lean())!;
		expect(receipt.payloadHash).toBe(
			createHash('sha256')
				.update(JSON.stringify([...legacyFields.map((key) => [key, payload[key] ?? null]), ['gymId', String(gym._id)]]))
				.digest('hex'),
		);
		await gymEdit({ gymStatus: GymStatus.PAUSED });
		expect(
			(await catalog.createProgram(trainer._id, { ...payload, gymId: String(gym._id).toUpperCase() }))._id,
		).toEqual(program._id);
		const otherGym = await secondGym();
		await expect(catalog.createProgram(trainer._id, { ...payload, gymId: String(otherGym._id) })).rejects.toThrow(
			'different Program submission',
		);
		expect(await programs.countDocuments()).toBe(1);
	});
	it('supports null → Gym A → Gym B → null, omitted preserves, stale edits fail', async () => {
		let program = await create();
		program = await edit(program, { gymId: String(gym._id) });
		const preserved = await edit(program, { programPrice: 2000 });
		expect(preserved.gymId).toEqual(gym._id);
		await expect(edit(program, { gymId: null })).rejects.toThrow('has changed');
		const otherGym = await secondGym();
		program = await edit(preserved, { gymId: String(otherGym._id) });
		expect(program.gymId).toEqual(otherGym._id);
		program = await edit(program, { gymId: null });
		expect(program.gymId).toBeNull();
		expect(program.programRevision).toBe(4);
	});
	it.each([false, true])('protects venue changes from upcoming reservations, admin=%s', async (byAdmin) => {
		const program = await linked();
		await book(program);
		const otherGym = await secondGym();
		for (const gymId of [null, String(otherGym._id)])
			await expect(edit(program, { gymId }, byAdmin)).rejects.toThrow('upcoming reservations');
		expect((await edit(program, { programPrice: 2000 }, byAdmin)).gymId).toEqual(gym._id);
	});
	it.each([GymStatus.PAUSED, GymStatus.DELETE])(
		'allows unrelated edits/unlink but blocks reactivation with %s Gym',
		async (gymStatus) => {
			let program = await linked();
			await gymEdit({ gymStatus });
			program = await edit(program, { programName: 'Still editable' });
			program = await edit(program, { programStatus: ProgramStatus.PAUSED });
			await expect(edit(program, { programStatus: ProgramStatus.ACTIVE })).rejects.toThrow('ACTIVE Gym');
			const inactive = await secondGym({ gymStatus });
			await expect(edit(program, { gymId: String(inactive._id) })).rejects.toThrow('ACTIVE Gym');
			program = await edit(program, { gymId: null, programStatus: ProgramStatus.ACTIVE });
			expect(program.programStatus).toBe(ProgramStatus.ACTIVE);
		},
	);
	it.each([GymStatus.PAUSED, GymStatus.DELETE, 'missing'] as const)(
		'hides %s Gym consistently across public surfaces; management retains ID',
		async (state) => {
			const program = await linked();
			await catalog.likeTargetProgram(user._id, program._id);
			await catalog.getProgram(user._id, program._id);
			const independent = await create();
			if (state === 'missing') await gyms.deleteOne({ _id: gym._id });
			else await gymEdit({ gymStatus: state });
			expect(total(await list())).toBe(1);
			expect((await list({}, 1, 1)).list[0]._id).toEqual(independent._id);
			await expect(catalog.getProgram(null, program._id)).rejects.toThrow('not found');
			await expect(catalog.getProgram(user._id, program._id)).rejects.toThrow('not found');
			await expect(catalog.likeTargetProgram(user._id, program._id)).rejects.toThrow('not found');
			await expect(
				app.get(AvailabilityService).getProgramAvailability({ programId: String(program._id), reservationDate: date }),
			).rejects.toThrow('not found');
			expect(total(await catalog.getFavorites(user._id, inquiry))).toBe(0);
			expect(total(await catalog.getVisited(user._id, inquiry))).toBe(0);
			const owned = await catalog.getTrainerPrograms(trainer._id, inquiry);
			const hidden = owned.list.find((item) => item._id.equals(program._id))!;
			expect(hidden.gymId).toEqual(gym._id);
			expect(hidden.gymData).toBeNull();
			expect(total(await catalog.getAllProgramsByAdmin(inquiry))).toBe(2);
			expect((await programs.findById(program._id).lean())!.programStatus).toBe(ProgramStatus.ACTIVE);
		},
	);
	it.each(['invalid', 'string', 'array'])('fails closed on raw invalid %s references', async (kind) => {
		const program = await create();
		const gymId = kind === 'invalid' ? 'not-an-id' : kind === 'string' ? String(gym._id) : [gym._id];
		await programs.collection.updateOne({ _id: program._id }, { $set: { gymId } });
		expect(total(await list())).toBe(0);
		await expect(catalog.getProgram(null, program._id)).rejects.toThrow();
		await expect(book(program)).rejects.toThrow();
	});
	it('restores dynamic eligibility when Gym resumes; only whitelisted venue output', async () => {
		const program = await linked();
		const publicProgram = await catalog.getProgram(null, program._id);
		expect(publicProgram.gymData!.gymName).toBe(gym.gymName);
		for (const field of ['gymStatus', 'gymRevision', 'deletedAt', '__v'])
			expect(publicProgram.gymData).not.toHaveProperty(field);
		const paused = await gymEdit({ gymStatus: GymStatus.PAUSED });
		expect(total(await list())).toBe(0);
		await gymEdit({ gymStatus: GymStatus.ACTIVE }, paused);
		expect(total(await list())).toBe(1);
		expect((await catalog.getProgram(null, program._id)).gymId).toEqual(gym._id);
	});
	it('keeps legacy absent/null venues public and combines Gym filters before pagination/count', async () => {
		await linked();
		await linked();
		const absent = await create();
		await programs.collection.updateOne({ _id: absent._id }, { $unset: { gymId: '' } });
		await create();
		expect(total(await list())).toBe(4);
		const search = {
			gymId: String(gym._id),
			locationList: [ProgramLocation.SEOUL],
			categoryList: [ProgramCategory.YOGA],
			text: 'Linked',
			pricesRange: { start: 0, end: 2000 },
		};
		expect(total(await list(search, 2, 1))).toBe(2);
		expect((await list(search, 2, 1)).list).toHaveLength(1);
		expect(total(await list({ ...search, typeList: [ProgramType.GROUP_CLASS] }))).toBe(0);
		expect(total(await list({ gymId: String(new Types.ObjectId()) }))).toBe(0);
		await expect(list({ gymId: '' })).rejects.toThrow('Invalid identifier');
		await gymEdit({ gymStatus: GymStatus.PAUSED });
		expect(total(await list(search))).toBe(0);
	});
	it('derives unique eligible Trainers, filters before pagination and preserves unfiltered search', async () => {
		await linked();
		await linked();
		await create({ gymId: String(gym._id) }, other);
		const pausedOnly = await members.create({
			memberNick: 'paused-owner',
			memberPhone: 'paused-owner',
			memberPassword: 'fixture',
			memberType: MemberType.TRAINER,
		});
		await grant(pausedOnly._id, gym._id);
		const pausedProgram = await create({ gymId: String(gym._id) }, pausedOnly);
		await programs.updateOne({ _id: pausedProgram._id }, { $set: { programStatus: ProgramStatus.PAUSED } });
		expect(total(await trainers())).toBe(3);
		const first = await trainers(String(gym._id), 1, 1),
			second = await trainers(String(gym._id), 2, 1);
		expect(total(first)).toBe(2);
		expect(total(second)).toBe(2);
		expect(first.list[0]._id.equals(second.list[0]._id)).toBe(false);
		await members.updateOne({ _id: other._id }, { $set: { memberStatus: MemberStatus.BLOCK } });
		expect(total(await trainers(String(gym._id)))).toBe(1);
		await gymEdit({ gymStatus: GymStatus.PAUSED });
		expect(total(await trainers(String(gym._id)))).toBe(0);
		expect(total(await trainers(String(new Types.ObjectId())))).toBe(0);
		await expect(trainers('bad')).rejects.toThrow('Invalid identifier');
	});
	it('exposes nullable GraphQL contracts and validates every public Gym input/filter', async () => {
		const schema = app.get(GraphQLSchemaHost).schema;
		for (const name of ['ProgramInput', 'ProgramUpdate', 'ProgramSearch', 'TrainerSearch'])
			expect(String((schema.getType(name) as GraphQLInputObjectType).getFields().gymId.type)).toBe('String');
		const fields = (schema.getType('Program') as GraphQLObjectType).getFields();
		expect(String(fields.gymId.type)).toBe('String');
		expect(String(fields.gymData.type)).toBe('Gym');
		const created = await gql('mutation($input:ProgramInput!){createProgram(input:$input){_id gymId}}', {
			input: input({ gymId: String(gym._id) }),
		});
		expect(created.errors).toBeUndefined();
		for (const [query, variables] of [
			['mutation($input:ProgramInput!){createProgram(input:$input){_id}}', { input: input({ gymId: '' }) }],
			[
				'query($input:ProgramsInquiry!){getPrograms(input:$input){list{_id}}}',
				{ input: { ...inquiry, search: { gymId: 'bad' } } },
			],
			[
				'query($input:TrainersInquiry!){getTrainers(input:$input){list{_id}}}',
				{ input: { ...inquiry, search: { gymId: 'bad' } } },
			],
		] as [string, Record<string, unknown>][])
			expect((await gql(query, variables)).errors).toBeDefined();
	});
	it('snapshots authoritative Gym and Program, keeps old snapshot through rename and historical move', async () => {
		let program = await linked();
		const record = await book(program);
		expect(record.venueSnapshot!.gymId).toEqual(gym._id);
		expect(record.venueSnapshot!.gymName).toBe('Original Gym');
		expect(record.venueSnapshot!.programAddress).toBe(' Seoul venue ');
		await gymEdit({ gymName: 'Renamed Gym' });
		await reservations.updateOne({ _id: record._id }, { $set: { reservationStatus: ReservationStatus.COMPLETED } });
		const moved = await secondGym({ gymLocation: GymLocation.BUSAN, gymAddress: 'Busan venue' });
		program = await edit(program, {
			gymId: String(moved._id),
			programLocation: ProgramLocation.BUSAN,
			programAddress: 'Busan venue',
		});
		expect(program.gymId).toEqual(moved._id);
		const stored = (await reservations.findById(record._id).lean())!.venueSnapshot!;
		expect(stored.gymName).toBe('Original Gym');
		expect(stored.programLocation).toBe(ProgramLocation.SEOUL);
		expect(stored.gymId).toEqual(gym._id);
	});
	it('keeps independent booking snapshot nullable', async () => {
		const record = await book(await create());
		expect(record.venueSnapshot!.gymId).toBeNull();
		expect(record.venueSnapshot!.gymName).toBeNull();
	});
	it.each([GymStatus.PAUSED, GymStatus.DELETE])(
		'blocks new bookings at %s but preserves reservation management and reviews',
		async (gymStatus) => {
			const program = await linked();
			const record = await book(program);
			await gymEdit({ gymStatus });
			await expect(book(program)).rejects.toThrow('ACTIVE Gym');
			expect((await history.getMyReservations(user._id, inquiry)).list[0]._id).toEqual(record._id);
			expect((await history.cancelReservation(user._id, record._id)).reservationStatus).toBe(
				ReservationStatus.CANCELLED,
			);
			await reservations.updateOne({ _id: record._id }, { $set: { reservationStatus: ReservationStatus.COMPLETED } });
			const review = await reviews.createReview(user._id, {
				reservationId: String(record._id),
				rating: 5,
				content: 'Preserved completed history',
			});
			expect(review.programId).toEqual(program._id);
			expect((await reservations.findById(record._id).lean())!.venueSnapshot!.gymName).toBe('Original Gym');
		},
	);
	it('rejects linked booking with corrupted physical consistency', async () => {
		const program = await linked();
		await programs.updateOne({ _id: program._id }, { $set: { programAddress: 'Corrupted address' } });
		await expect(book(program)).rejects.toThrow('must match');
		expect(await reservations.countDocuments()).toBe(0);
	});
	it.each([ProgramStatus.ACTIVE, ProgramStatus.PAUSED, ProgramStatus.DELETE])(
		'blocks Gym physical changes with ANY %s Program reference',
		async (programStatus) => {
			const program = await linked();
			await programs.updateOne({ _id: program._id }, { $set: { programStatus } });
			for (const patch of [{ gymLocation: GymLocation.BUSAN }, { gymAddress: 'Corrected address' }])
				await expect(gymEdit(patch)).rejects.toThrow('any Program references');
			expect((await gyms.findById(gym._id).lean())!.gymRevision).toBe(0);
			expect((await gymEdit({ gymName: 'Allowed name', gymDesc: 'Allowed description' })).gymRevision).toBe(1);
		},
	);
	it('allows unreferenced Gym relocation after unlink and after terminal Program removal', async () => {
		let program = await linked();
		program = await edit(program, { gymId: null });
		const updated = await gymEdit({ gymAddress: 'Corrected address' });
		expect(updated.gymAddress).toBe('Corrected address');
		program = await edit(program, { gymId: String(gym._id), programAddress: 'Corrected address' });
		program = await edit(program, { programStatus: ProgramStatus.DELETE });
		await catalog.removeProgramByAdmin(program._id);
		expect((await gymEdit({ gymAddress: 'Another address' }, updated)).gymAddress).toBe('Another address');
	});

	// Hold the loser's first actual Gym write before it reaches Mongo. Its transaction
	// already has a snapshot. The winner commits; release forces a real write conflict
	// and authoritative revalidation, with fixed business revision/payload on retry.
	async function race<L, W>(loser: () => Promise<L>, winner: () => Promise<W>, collection = gyms.collection) {
		const entered = gate(),
			resume = gate();
		let held = false;
		const original = collection.findOneAndUpdate.bind(collection) as typeof collection.findOneAndUpdate;
		const spy = jest
			.spyOn(collection, 'findOneAndUpdate')
			.mockImplementation(async (...args: Parameters<typeof original>) => {
				if (!held) {
					held = true;
					entered.release();
					await resume.promise;
				}
				return original(...args);
			});
		const pending = loser().then(
			(value) => ({ value, error: null }),
			(error: unknown) => ({ value: undefined, error: error as Error }),
		);
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			await Promise.race([
				entered.promise,
				new Promise<never>((_, reject) => {
					timer = setTimeout(() => reject(new Error('Race did not reach Gym fence')), 15000);
				}),
			]);
			if (timer) clearTimeout(timer);
			const won = await winner();
			resume.release();
			return { won, lost: await pending };
		} finally {
			if (timer) clearTimeout(timer);
			resume.release();
			await pending;
			spy.mockRestore();
		}
	}
	it.each([GymStatus.PAUSED, GymStatus.DELETE])(
		'booking wins vs %s: snapshot commits before deactivation',
		async (gymStatus) => {
			const program = await linked();
			const { won, lost } = await race(
				() => gymEdit({ gymStatus }),
				() => book(program),
			);
			expect(lost.error).toBeNull();
			expect(lost.value!.gymStatus).toBe(gymStatus);
			expect(won.venueSnapshot!.gymId).toEqual(gym._id);
			expect(won.venueSnapshot!.gymName).toBe('Original Gym');
			expect(await reservations.countDocuments()).toBe(1);
			await expect(book(program)).rejects.toThrow('ACTIVE Gym');
		},
	);
	it.each([GymStatus.PAUSED, GymStatus.DELETE])(
		'%s wins vs booking: retried booking fails with no snapshot/seat',
		async (gymStatus) => {
			const program = await linked();
			const { won, lost } = await race(
				() => book(program),
				() => gymEdit({ gymStatus }),
			);
			expect(won.gymStatus).toBe(gymStatus);
			expect(lost.error!.message).toContain('ACTIVE Gym');
			expect(await reservations.countDocuments()).toBe(0);
		},
	);
	it.each([GymStatus.PAUSED, GymStatus.DELETE])(
		'assignment wins vs %s: relation commits first, then becomes private',
		async (gymStatus) => {
			const program = await create();
			const { won, lost } = await race(
				() => gymEdit({ gymStatus }),
				() => edit(program, { gymId: String(gym._id) }),
			);
			expect(won.gymId).toEqual(gym._id);
			expect(lost.error).toBeNull();
			expect(total(await list())).toBe(0);
		},
	);
	it.each([GymStatus.PAUSED, GymStatus.DELETE])(
		'%s wins vs assignment: relation stays independent',
		async (gymStatus) => {
			const program = await create();
			const { lost } = await race(
				() => edit(program, { gymId: String(gym._id) }),
				() => gymEdit({ gymStatus }),
			);
			expect(lost.error!.message).toContain('ACTIVE Gym');
			expect((await programs.findById(program._id).lean())!.gymId).toBeNull();
			expect((await programs.findById(program._id).lean())!.programRevision).toBe(0);
		},
	);
	it.each([{ gymAddress: 'Corrected venue' }, { gymLocation: GymLocation.BUSAN }])(
		'physical edit wins vs new assignment %j: mismatching assignment aborts',
		async (patch) => {
			const program = await create();
			const { lost } = await race(
				() => edit(program, { gymId: String(gym._id) }),
				() => gymEdit(patch),
			);
			expect(lost.error!.message).toContain('must match');
			expect((await programs.findById(program._id).lean())!.gymId).toBeNull();
		},
	);
	it.each([{ gymAddress: 'Corrected venue' }, { gymLocation: GymLocation.BUSAN }])(
		'new assignment wins vs physical edit %j: relocation aborts',
		async (patch) => {
			const program = await create();
			const { won, lost } = await race(
				() => gymEdit(patch),
				() => edit(program, { gymId: String(gym._id) }),
			);
			expect(won.gymId).toEqual(gym._id);
			expect(lost.error!.message).toContain('any Program references');
			expect((await gyms.findById(gym._id).lean())!.gymAddress).toBe('Seoul venue');
			expect((await gyms.findById(gym._id).lean())!.gymLocation).toBe(GymLocation.SEOUL);
		},
	);
	it('booking wins vs physical edit on existing reference: relocation rejects and snapshot stays coherent', async () => {
		const program = await linked();
		const { won, lost } = await race(
			() => gymEdit({ gymAddress: 'Forbidden relocation' }),
			() => book(program),
		);
		expect(lost.error!.message).toContain('any Program references');
		expect(won.venueSnapshot!.programAddress).toBe(' Seoul venue ');
	});
	it('existing reference blocks physical edit before pending booking, booking then succeeds', async () => {
		const program = await linked();
		const { lost } = await race(
			() => book(program),
			async () => {
				await expect(gymEdit({ gymLocation: GymLocation.BUSAN })).rejects.toThrow('any Program references');
			},
		);
		expect(lost.error).toBeNull();
		expect(lost.value!.venueSnapshot!.programLocation).toBe(ProgramLocation.SEOUL);
	});
	it.each(['unlink', 'hard-remove'])('reference removal %s serializes before physical edit', async (operation) => {
		let program = await linked();
		if (operation === 'hard-remove') program = await edit(program, { programStatus: ProgramStatus.DELETE });
		const { won, lost } = await race(
			() => gymEdit({ gymAddress: 'Now unreferenced' }),
			() => (operation === 'unlink' ? edit(program, { gymId: null }) : catalog.removeProgramByAdmin(program._id)),
		);
		expect(won.gymId ?? null).toEqual(operation === 'unlink' ? null : gym._id);
		expect(lost.error).toBeNull();
		expect(lost.value!.gymAddress).toBe('Now unreferenced');
	});
	it.each([GymStatus.PAUSED, GymStatus.DELETE])(
		'create commits before %s and then becomes private',
		async (gymStatus) => {
			const { won, lost } = await race(() => gymEdit({ gymStatus }), linked);
			expect(won.gymId).toEqual(gym._id);
			expect(lost.error).toBeNull();
			expect(await programs.countDocuments()).toBe(1);
			expect(total(await list())).toBe(0);
		},
	);
	it.each([GymStatus.PAUSED, GymStatus.DELETE])(
		'%s commits before create; receipt, Program and counter roll back',
		async (gymStatus) => {
			const { lost } = await race(linked, () => gymEdit({ gymStatus }));
			expect(lost.error!.message).toContain('ACTIVE Gym');
			expect(await programs.countDocuments()).toBe(0);
			expect(await connection.model('ProgramCreateRequest').countDocuments()).toBe(0);
			expect((await members.findById(trainer._id).lean())!.memberPrograms).toBe(0);
		},
	);
	it('create wins physical edit: newly created reference prevents relocation', async () => {
		const { lost } = await race(() => gymEdit({ gymAddress: 'Forbidden new venue' }), linked);
		expect(lost.error!.message).toContain('any Program references');
		expect((await gyms.findById(gym._id).lean())!.gymAddress).toBe('Seoul venue');
	});
	it('physical edit wins create: mismatching create is rolled back', async () => {
		const { lost } = await race(linked, () => gymEdit({ gymAddress: 'New venue' }));
		expect(lost.error!.message).toContain('must match');
		expect(await programs.countDocuments()).toBe(0);
	});
	it('booking wins Gym move: retried move observes protected reservation', async () => {
		const program = await linked(),
			otherGym = await secondGym();
		const { won, lost } = await race(
			() => edit(program, { gymId: String(otherGym._id) }),
			() => book(program),
			programs.collection,
		);
		expect(lost.error!.message).toContain('upcoming reservations');
		expect(won.venueSnapshot!.gymId).toEqual(gym._id);
		expect((await programs.findById(program._id).lean())!.gymId).toEqual(gym._id);
	});
	it('Gym move wins booking: retried booking snapshots new authoritative venue', async () => {
		const program = await linked(),
			otherGym = await secondGym();
		const { lost } = await race(
			() => book(program),
			() => edit(program, { gymId: String(otherGym._id) }),
			programs.collection,
		);
		expect(lost.error).toBeNull();
		expect(lost.value!.venueSnapshot!.gymId).toEqual(otherGym._id);
		expect(lost.value!.venueSnapshot!.gymName).toBe('Second Gym');
	});
	it('linked stale business update is rejected after contention instead of replayed', async () => {
		const program = await linked();
		const { lost } = await race(
			() => edit(program, { programPrice: 2000 }),
			() => edit(program, { programName: 'Winning edit' }),
			programs.collection,
		);
		expect(lost.error!.message).toContain('has changed');
		const stored = (await programs.findById(program._id).lean())!;
		expect(stored.programName).toBe('Winning edit');
		expect(stored.programPrice).toBe(1000);
		expect(stored.programRevision).toBe(1);
	});
	it.each(['booking-first', 'rename-first'])('snapshot vs rename serializes coherently: %s', async (order) => {
		const program = await linked();
		let record: Reservation;
		if (order === 'booking-first') {
			const result = await race(
				() => gymEdit({ gymName: 'New Gym name' }),
				() => book(program),
			);
			expect(result.lost.error).toBeNull();
			record = result.won;
			expect(record.venueSnapshot!.gymName).toBe('Original Gym');
		} else {
			const result = await race(
				() => book(program),
				() => gymEdit({ gymName: 'New Gym name' }),
			);
			expect(result.lost.error).toBeNull();
			record = result.lost.value!;
			expect(record.venueSnapshot!.gymName).toBe('New Gym name');
		}
		expect((await gyms.findById(gym._id).lean())!.gymName).toBe('New Gym name');
		expect((await reservations.findById(record._id).lean())!.venueSnapshot!.gymName).toBe(
			record.venueSnapshot!.gymName,
		);
	});
});
