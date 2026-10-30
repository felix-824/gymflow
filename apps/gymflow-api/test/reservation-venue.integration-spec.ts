import { fixtureAccessToken } from './auth-session.fixture';
import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { GraphQLModule, GraphQLSchemaHost } from '@nestjs/graphql';
import { ApolloDriver } from '@nestjs/apollo';
import { MongooseModule, getConnectionToken } from '@nestjs/mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection, Model, Types } from 'mongoose';
import { GraphQLInputObjectType, GraphQLObjectType } from 'graphql';
import request from 'supertest';
import { Server } from 'node:http';
import { resolve } from 'node:path';
import { ComponentsModule } from '../src/components/components.module';
import { ReservationService } from '../src/components/reservation/reservation.service';
import { ProgramService } from '../src/components/program/program.service';
import { Reservation, ReservationVenueSnapshot } from '../src/libs/dto/reservation/reservation';
import { MyReservations } from '../src/libs/dto/reservation/my-reservations';
import { TrainerReservations } from '../src/libs/dto/reservation/trainer-reservations';
import { Program } from '../src/libs/dto/program/program';
import { TrainerSchedule } from '../src/libs/dto/trainer-schedule/trainer-schedule';
import { Member } from '../src/libs/dto/member/member';
import { MemberType } from '../src/libs/enums/member.enum';
import { ProgramType, ProgramCategory, ProgramLocation } from '../src/libs/enums/program.enum';
import { ReservationStatus } from '../src/libs/enums/reservation.enum';
import { TrainerScheduleDayOfWeek } from '../src/libs/enums/trainer-schedule.enum';
import { GraphQLAuthContext } from '../src/libs/types/auth-context';
import { dependency } from './helpers';
import * as availability from '../src/libs/availability';

interface Result {
	data?: {
		createReservation?: Reservation;
		cancelReservation?: Reservation;
		updateTrainerReservation?: Reservation;
		getMyReservations?: MyReservations;
		getTrainerReservations?: TrainerReservations;
		createReview?: { _id: string };
	};
	errors?: { message: string }[];
}
const date = '2030-01-08';
const addressA = ' Venue A, Seoul ';
const venueFields = 'venueSnapshot{gymId gymName programLocation programAddress}';
const create =
	'mutation($input:ReservationInput!){createReservation(input:$input){_id programId reservationStatus ' +
	venueFields +
	'}}';
const cancel =
	'mutation($reservationId:String!){cancelReservation(reservationId:$reservationId){_id reservationStatus ' +
	venueFields +
	'}}';
const transition =
	'mutation($input:TrainerReservationUpdate!){updateTrainerReservation(input:$input){_id reservationStatus ' +
	venueFields +
	'}}';
const my =
	'query($input:ReservationsInquiry!){getMyReservations(input:$input){list{_id ' +
	venueFields +
	' programData{programLocation programAddress}} metaCounter{total}}}';
const trainerList =
	'query($input:TrainerReservationsInquiry!){getTrainerReservations(input:$input){list{_id ' +
	venueFields +
	'} metaCounter{total}}}';
const inquiry = { page: 1, limit: 100, search: {} };
const venueA = { gymId: null, gymName: null, programLocation: ProgramLocation.SEOUL, programAddress: addressA };
function barrier() {
	let release!: () => void;
	const promise = new Promise<void>((resolve) => {
		release = resolve;
	});
	return { promise, release };
}

// All writes use an owned loopback replica set; no application URI, AppModule, DatabaseModule or live data.
describe('Reservation booking-time venue snapshots through GraphQL and MongoDB', () => {
	let app: INestApplication, mongo: MongoMemoryReplSet, connection: Connection;
	let reservations: Model<Reservation>, programs: Model<Program>, members: Model<Member>;
	let booking: ReservationService, catalog: ProgramService;
	let user: Member, otherUser: Member, trainer: Member, program: Program;
	beforeAll(async () => {
		mongo = await MongoMemoryReplSet.create({
			binary: { version: '8.2.6', downloadDir: resolve('.tmp/mongodb-binaries') },
			replSet: { count: 1, ip: '127.0.0.1', storageEngine: 'wiredTiger', dbName: 'reservation_venue_owned' },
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
		reservations = connection.model<Reservation>('Reservation');
		programs = connection.model<Program>('Program');
		members = connection.model<Member>('Member');
		booking = module.get(ReservationService);
		catalog = module.get(ProgramService);
	});
	afterAll(async () => {
		await app?.close();
		await mongo?.stop();
	});
	beforeEach(async () => {
		jest.spyOn(availability, 'getSeoulDateTime').mockReturnValue({ reservationDate: '2030-01-07', time: '08:00' });
		await Promise.all(Object.values(connection.models).map((model) => model.deleteMany({}).exec()));
		[user, otherUser, trainer] = await members.create(
			[MemberType.USER, MemberType.USER, MemberType.TRAINER].map((memberType, index) => ({
				memberType,
				memberNick: 'venue-actor-' + index,
				memberPhone: 'venue-phone-' + index,
				memberPassword: 'fixture-only',
			})),
		);
		program = await programs.create({
			memberId: trainer._id,
			programType: ProgramType.PT_1ON1,
			programCategory: ProgramCategory.YOGA,
			programLocation: ProgramLocation.SEOUL,
			programAddress: addressA,
			programName: 'Venue snapshot program',
			programPrice: 0,
			programDuration: 60,
			programCapacity: 1,
			programImages: ['fixture.jpg'],
		});
		await connection.model<TrainerSchedule>('TrainerSchedule').create({
			memberId: trainer._id,
			dayOfWeek: TrainerScheduleDayOfWeek.TUE,
			isAvailable: true,
			startTime: '09:00',
			endTime: '18:00',
		});
	});
	afterEach(() => jest.restoreAllMocks());
	async function gql(query: string, variables: Record<string, unknown>, actor = user): Promise<Result> {
		return (
			await request(app.getHttpServer() as Server)
				.post('/graphql')
				.set('Apollo-Require-Preflight', 'true')
				.set('Authorization', 'Bearer ' + (await fixtureAccessToken(actor, app)))
				.send({ query, variables })
		).body as Result;
	}
	const input = (extra: object = {}) => ({
		programId: String(program._id),
		reservationDate: date,
		startTime: '09:00',
		...extra,
	});
	async function book(extra: object = {}, actor = user): Promise<Reservation> {
		const result = await gql(create, { input: input(extra) }, actor);
		expect(result.errors).toBeUndefined();
		return result.data!.createReservation!;
	}
	async function stored(id: Types.ObjectId | string): Promise<ReservationVenueSnapshot | null | undefined> {
		const record = (await reservations.collection.findOne({
			_id: new Types.ObjectId(String(id)),
		})) as Reservation | null;
		return record?.venueSnapshot;
	}
	async function status(record: Reservation, reservationStatus: ReservationStatus): Promise<Reservation> {
		const result = await gql(transition, { input: { _id: String(record._id), reservationStatus } }, trainer);
		expect(result.errors).toBeUndefined();
		return result.data!.updateTrainerReservation!;
	}
	async function moveProgram() {
		return catalog.updateProgram(trainer._id, {
			_id: program._id,
			expectedRevision: 0,
			programLocation: ProgramLocation.BUSAN,
			programAddress: 'Venue B, Busan',
		});
	}
	it.each([ProgramType.PT_1ON1, ProgramType.GROUP_CLASS])(
		'creates %s snapshots from authoritative Program values',
		async (programType) => {
			if (programType === ProgramType.GROUP_CLASS)
				await programs.updateOne({ _id: program._id }, { programType, programCapacity: 2 });
			const record = await book();
			expect(record.venueSnapshot).toEqual(venueA);
			expect(await stored(record._id)).toEqual(venueA);
			if (programType === ProgramType.GROUP_CLASS)
				expect(await stored((await book({}, otherUser))._id)).toEqual(venueA);
			expect((await gql(my, { input: inquiry })).data!.getMyReservations!.list[0].venueSnapshot).toEqual(venueA);
			expect(
				(await gql(trainerList, { input: inquiry }, trainer)).data!.getTrainerReservations!.list[0].venueSnapshot,
			).toEqual(venueA);
		},
	);
	it('captures each separate booking without adding a recurring/multi-booking endpoint', async () => {
		const first = await book();
		const second = await book({ reservationDate: '2030-01-15' });
		expect(String(first._id)).not.toBe(String(second._id));
		expect(await stored(first._id)).toEqual(venueA);
		expect(await stored(second._id)).toEqual(venueA);
	});
	it('rejects client snapshot input and ignores injected fields at the direct service boundary', async () => {
		expect(
			(await gql(create, { input: input({ venueSnapshot: { ...venueA, programAddress: 'Injected venue' } }) })).errors,
		).toBeDefined();
		expect(await reservations.countDocuments()).toBe(0);
		const record = await booking.createReservation(
			user._id,
			dependency(input({ venueSnapshot: { ...venueA, gymName: 'Injected Gym' }, programAddress: 'Injected venue' })),
		);
		expect(record.venueSnapshot?.programAddress).toBe(addressA);
		expect(await stored(record._id)).toEqual(venueA);
	});
	it('rejects malformed authoritative venue atomically instead of creating a missing/invalid snapshot', async () => {
		await programs.collection.updateOne({ _id: program._id }, { $unset: { programAddress: '' } });
		expect((await gql(create, { input: input() })).errors).toBeDefined();
		expect(await reservations.countDocuments()).toBe(0);
		expect((await programs.findById(program._id).lean())!.__v).toBe(0);
	});
	it('preserves snapshots on customer cancellation', async () => {
		const record = await book();
		const result = await gql(cancel, { reservationId: String(record._id) });
		expect(result.errors).toBeUndefined();
		expect(result.data!.cancelReservation!.venueSnapshot).toEqual(venueA);
		expect(await stored(record._id)).toEqual(venueA);
	});
	it.each([ReservationStatus.CANCELLED, ReservationStatus.COMPLETED, ReservationStatus.NO_SHOW])(
		'preserves snapshots through trainer confirmation and %s',
		async (target) => {
			const record = await book();
			expect((await status(record, ReservationStatus.CONFIRMED)).venueSnapshot).toEqual(venueA);
			if (target !== ReservationStatus.CANCELLED)
				jest.spyOn(availability, 'getSeoulDateTime').mockReturnValue({ reservationDate: date, time: '10:00' });
			expect((await status(record, target)).venueSnapshot).toEqual(venueA);
			expect(await stored(record._id)).toEqual(venueA);
		},
	);
	it('keeps venue A after an allowed Program move to venue B and review creation', async () => {
		const record = await book();
		await status(record, ReservationStatus.CONFIRMED);
		jest.spyOn(availability, 'getSeoulDateTime').mockReturnValue({ reservationDate: date, time: '10:00' });
		await status(record, ReservationStatus.COMPLETED);
		await moveProgram();
		const before = JSON.stringify(await stored(record._id));
		const result = await gql('mutation($input:ReviewInput!){createReview(input:$input){_id}}', {
			input: { reservationId: String(record._id), rating: 5, content: 'Useful session' },
		});
		expect(result.errors).toBeUndefined();
		expect(JSON.stringify(await stored(record._id))).toBe(before);
		const history = (await gql(my, { input: inquiry })).data!.getMyReservations!.list[0];
		expect(history.venueSnapshot).toEqual(venueA);
		expect(history.programData).toMatchObject({
			programLocation: ProgramLocation.BUSAN,
			programAddress: 'Venue B, Busan',
		});
	});
	it('preserves promoted TRAINER customer snapshot history and cancellation', async () => {
		const record = await book();
		await members.updateOne({ _id: user._id }, { memberType: MemberType.TRAINER });
		expect((await gql(my, { input: inquiry })).data!.getMyReservations!.list[0].venueSnapshot).toEqual(venueA);
		expect((await gql(cancel, { reservationId: String(record._id) })).data!.cancelReservation!.venueSnapshot).toEqual(
			venueA,
		);
		expect((await gql(create, { input: input({ startTime: '10:00' }) })).errors).toBeDefined();
	});
	it('returns null for genuinely absent legacy snapshots without dynamic or persisted backfill', async () => {
		const id = new Types.ObjectId();
		await reservations.collection.insertOne({
			_id: id,
			memberId: user._id,
			trainerId: trainer._id,
			programId: program._id,
			reservationDate: date,
			startTime: '09:00',
			endTime: '10:00',
			reservationStatus: ReservationStatus.COMPLETED,
			createdAt: new Date(),
			updatedAt: new Date(),
		});
		await moveProgram();
		const legacy = (await gql(my, { input: inquiry })).data!.getMyReservations!.list[0];
		expect(legacy.venueSnapshot).toBeNull();
		expect(legacy.programData!.programAddress).toBe('Venue B, Busan');
		expect(
			(await gql(trainerList, { input: inquiry }, trainer)).data!.getTrainerReservations!.list[0].venueSnapshot,
		).toBeNull();
		expect(await stored(id)).toBeUndefined();
		await (await reservations.findById(id))!.validate();
	});
	it('preserves null legacy output through cancellation', async () => {
		const record = await reservations.create({
			memberId: user._id,
			trainerId: trainer._id,
			programId: program._id,
			reservationDate: date,
			startTime: '09:00',
			endTime: '10:00',
		});
		expect(
			(await gql(cancel, { reservationId: String(record._id) })).data!.cancelReservation!.venueSnapshot,
		).toBeNull();
	});
	it('blocks parent replacement, nested edits and unsets through normal Mongoose writes and document saves', async () => {
		const record = await book();
		await reservations.updateOne(
			{ _id: record._id },
			{
				$set: {
					venueSnapshot: { ...venueA, programAddress: 'Injected replacement' },
					specialRequest: 'Allowed request edit',
				},
			},
		);
		await reservations.updateMany(
			{ _id: record._id },
			{ $set: { 'venueSnapshot.programAddress': 'Injected nested value', 'venueSnapshot.gymName': 'Injected Gym' } },
		);
		await reservations.findOneAndUpdate({ _id: record._id }, { $unset: { venueSnapshot: '' } });
		await reservations.findOneAndUpdate({ _id: record._id }, { $unset: { 'venueSnapshot.programAddress': '' } });
		const document = (await reservations.findById(record._id))!;
		document.set('venueSnapshot.programAddress', 'Changed through save');
		document.specialRequest = 'Another allowed request edit';
		await document.save();
		expect(await stored(record._id)).toEqual(venueA);
	});
	it('adds nullable output to every Reservation view without adding snapshot input', () => {
		const schema = app.get(GraphQLSchemaHost).schema;
		for (const name of ['Reservation', 'MyReservation', 'TrainerReservation'])
			expect(String((schema.getType(name) as GraphQLObjectType).getFields().venueSnapshot.type)).toBe(
				'ReservationVenueSnapshot',
			);
		const fields = (schema.getType('ReservationVenueSnapshot') as GraphQLObjectType).getFields();
		expect(Object.keys(fields)).toEqual(['gymId', 'gymName', 'programLocation', 'programAddress']);
		expect(String(fields.programLocation.type)).toBe('ProgramLocation!');
		for (const name of ['ReservationInput', 'TrainerReservationUpdate'])
			expect((schema.getType(name) as GraphQLInputObjectType).getFields().venueSnapshot).toBeUndefined();
		expect(String((schema.getType('ProgramInput') as GraphQLInputObjectType).getFields().gymId.type)).toBe('String');
	});
	it.each(['booking-first', 'edit-first'])(
		'keeps snapshot coherent when venue edit races booking: %s',
		async (order) => {
			const entered = barrier(),
				resume = barrier();
			let held = false;
			const original = programs.collection.findOneAndUpdate.bind(
				programs.collection,
			) as typeof programs.collection.findOneAndUpdate;
			jest
				.spyOn(programs.collection, 'findOneAndUpdate')
				.mockImplementation(async (...args: Parameters<typeof original>) => {
					const update = args[1] as { $inc?: { programRevision?: number } };
					const isEdit = update.$inc?.programRevision === 1;
					if (!held && (order === 'booking-first' ? isEdit : !isEdit)) {
						held = true;
						entered.release();
						await resume.promise;
					}
					return original(...args);
				});
			if (order === 'booking-first') {
				const editing = moveProgram().then(
					() => null,
					(error: unknown) => error as Error,
				);
				await entered.promise;
				let record: Reservation;
				try {
					record = await book();
				} finally {
					resume.release();
				}
				expect((await editing)?.message).toContain('Program is busy');
				expect(await stored(record._id)).toEqual(venueA);
				expect((await programs.findById(program._id).lean())!.programAddress).toBe(addressA);
			} else {
				const pending = book();
				await entered.promise;
				try {
					await moveProgram();
				} finally {
					resume.release();
				}
				const record = await pending;
				expect(await stored(record._id)).toEqual({
					...venueA,
					programLocation: ProgramLocation.BUSAN,
					programAddress: 'Venue B, Busan',
				});
			}
			expect(await reservations.countDocuments()).toBe(1);
		},
	);
});
