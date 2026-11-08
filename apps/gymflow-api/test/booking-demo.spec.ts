import 'reflect-metadata';
import { Connection, createConnection, mongo, Types } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { resolve } from 'node:path';
import {
	prepareBookingDemo,
	requireBookingTarget,
	targetFingerprint,
	bookingDemoId,
	cohort,
	databaseFingerprint,
	addDays,
	assertDemoReview,
	assertBookingConnection,
} from '../dev/booking-demo';
import MemberSchema from '../src/schemas/Member.model';
import ProgramSchema from '../src/schemas/Program.model';
import GymSchema from '../src/schemas/Gym.model';
import AccessSchema from '../src/schemas/TrainerGymAccess.model';
import ScheduleSchema from '../src/schemas/TrainerSchedule.model';
import ReservationSchema from '../src/schemas/Reservation.model';
import ReviewSchema from '../src/schemas/Review.model';
import { Member } from '../src/libs/dto/member/member';
import { Program } from '../src/libs/dto/program/program';
import { Reservation } from '../src/libs/dto/reservation/reservation';
import { Review } from '../src/libs/dto/review/review';
import { TrainerSchedule } from '../src/libs/dto/trainer-schedule/trainer-schedule';
import { TrainerGymAccess } from '../src/libs/dto/trainer-gym-access/trainer-gym-access';
import { trainerScheduleWeekdays, TrainerScheduleDayOfWeek } from '../src/libs/enums/trainer-schedule.enum';
import { ReservationStatus } from '../src/libs/enums/reservation.enum';
import { ReservationPeriod } from '../src/libs/enums/reservation-query.enum';
import { getSeoulDateTime } from '../src/libs/availability';
import { AvailabilityService } from '../src/components/availability/availability.service';
import { TrainerScheduleService } from '../src/components/trainer-schedule/trainer-schedule.service';
import { ProgramService } from '../src/components/program/program.service';
import { GymService } from '../src/components/gym/gym.service';
import { TrainerGymAccessGuardService } from '../src/components/trainer-gym-access/trainer-gym-access-guard.service';
import { ReservationService } from '../src/components/reservation/reservation.service';
import { ReservationTrainerService } from '../src/components/reservation/reservation-trainer.service';
import { ReservationUserService } from '../src/components/reservation/reservation-user.service';
import { ReviewService } from '../src/components/review/review.service';
import { dependency } from './helpers';

const oid = (value: string) => new Types.ObjectId(value);

describe('booking demo target verification', () => {
	const uri = 'mongodb://127.0.0.1:27019/GymFlow_dev';
	const pin = targetFingerprint(uri);
	const env = {
		NODE_ENV: 'development',
		MONGO_DEV: uri,
		BOOKING_DEMO_CONFIRM: 'development-only',
		BOOKING_DEMO_TARGET: pin,
	};
	test.each(['production', ' Production ', 'test', '', undefined])(
		'refuses non-development NODE_ENV %s',
		(NODE_ENV) => {
			expect(() => requireBookingTarget({ ...env, NODE_ENV }, pin)).toThrow();
		},
	);
	test('database name alone, missing acknowledgement and wrong pin are insufficient', () => {
		expect(() => requireBookingTarget({ NODE_ENV: 'development', MONGO_DEV: uri }, pin)).toThrow();
		expect(() => requireBookingTarget({ ...env, BOOKING_DEMO_CONFIRM: '' }, pin)).toThrow();
		expect(() => requireBookingTarget({ ...env, BOOKING_DEMO_TARGET: 'wrong' }, pin)).toThrow();
		expect(() => requireBookingTarget(env)).toThrow(); // CLI source pin cannot target this disposable server.
	});
	test.each([
		'mongodb://other:27019/GymFlow_dev',
		'mongodb://127.0.0.1:27019/GymFlow',
		'mongodb://127.0.0.1:27020/GymFlow_dev',
		'malformed',
	])('rejects different target %s', (MONGO_DEV) => {
		expect(() => requireBookingTarget({ ...env, MONGO_DEV }, pin)).toThrow();
	});
	test('rejects development/production alias even with different credentials', () => {
		expect(() =>
			requireBookingTarget({ ...env, MONGO_PROD: 'mongodb://name:secret@127.0.0.1:27019/GymFlow_dev' }, pin),
		).toThrow();
		expect(requireBookingTarget(env, pin)).toBe(uri);
	});
	test('deterministic namespaced identities and explicit calendar dates', () => {
		expect(bookingDemoId('pending').equals(bookingDemoId('pending'))).toBe(true);
		expect(bookingDemoId('pending').equals(bookingDemoId('confirmed'))).toBe(false);
		expect(() => addDays('2026-02-30', 1)).toThrow();
	});
});

// Owns the replica set. No .env, application bootstrap, configured application URI or external database.
describe('booking demo disposable persistence and real domain services', () => {
	let repl: MongoMemoryReplSet;
	let connection: Connection;
	let env: NodeJS.ProcessEnv;
	let pin: string;
	const today = getSeoulDateTime(new Date()).reservationDate;
	let windowStart = addDays(today, 2);
	while (new Date(windowStart + 'T00:00:00Z').getUTCDay() !== 1) windowStart = addDays(windowStart, 1);
	let historyDate = addDays(today, -3);
	while (new Date(historyDate + 'T00:00:00Z').getUTCDay() === 0) historyDate = addDays(historyDate, -1);
	const dates = { windowStart, historyDate };
	const createdAt = new Date('2020-01-01T00:00:00Z');
	const preview = () => prepareBookingDemo(connection, env, dates, undefined, pin);
	const apply = async () => {
		const plan = await preview();
		return prepareBookingDemo(connection, env, dates, plan.digest, pin);
	};
	const col = (name: string) => connection.db!.collection(name);
	const memberModels = () => connection.model<Member>('Member', MemberSchema);
	const programModels = () => connection.model<Program>('Program', ProgramSchema);
	const reservationModels = () => connection.model<Reservation>('Reservation', ReservationSchema);
	const reviewModels = () => connection.model<Review>('Review', ReviewSchema);
	beforeAll(async () => {
		repl = await MongoMemoryReplSet.create({
			binary: { version: '8.2.6', downloadDir: resolve('.tmp/mongodb-binaries') },
			replSet: { count: 1, ip: '127.0.0.1' },
		});
		const uri = repl.getUri('GymFlow_dev');
		pin = targetFingerprint(uri);
		env = {
			NODE_ENV: 'development',
			MONGO_DEV: uri,
			BOOKING_DEMO_CONFIRM: 'development-only',
			BOOKING_DEMO_TARGET: pin,
		};
		connection = await createConnection(uri, {
			autoCreate: false,
			autoIndex: false,
			monitorCommands: true,
		}).asPromise();
	}, 120000);
	beforeEach(async () => {
		await connection.db!.dropDatabase();
		for (const name of [
			'members',
			'programs',
			'gyms',
			'trainerGymAccesses',
			'trainerSchedules',
			'reservations',
			'reviews',
			'unrelated',
		])
			await connection.db!.createCollection(name);
		await col('trainerSchedules').createIndex({ memberId: 1, dayOfWeek: 1 }, { unique: true });
		await col('reviews').createIndex({ reservationId: 1 }, { unique: true });
		await col('members').insertMany([
			{
				_id: oid(cohort.user.id),
				memberNick: cohort.user.nick,
				memberFullName: 'Existing QA USER',
				memberType: 'USER',
				memberStatus: 'ACTIVE',
				createdAt,
				__v: 3,
			},
			...cohort.offerings.map((o) => ({
				_id: oid(o.trainer),
				memberNick: o.nick,
				memberType: 'TRAINER',
				memberStatus: 'ACTIVE',
				createdAt,
				__v: 2,
			})),
			{ memberNick: 'unrelated', memberType: 'USER', memberStatus: 'ACTIVE', createdAt, __v: 7 },
		]);
		await col('gyms').insertOne({
			_id: oid(cohort.gym),
			gymName: 'Existing development venue',
			gymStatus: 'ACTIVE',
			gymLocation: 'SEOUL',
			gymAddress: '24 Seongsu-ro, Seoul',
			createdAt,
			__v: 1,
			openingHours: trainerScheduleWeekdays.map((dayOfWeek) => ({
				dayOfWeek,
				isClosed: dayOfWeek === TrainerScheduleDayOfWeek.SUN,
				openTime: dayOfWeek === TrainerScheduleDayOfWeek.SUN ? null : '08:00',
				closeTime: dayOfWeek === TrainerScheduleDayOfWeek.SUN ? null : '20:00',
			})),
		});
		await col('programs').insertMany(
			cohort.offerings.map((o, index) => ({
				_id: oid(o.program),
				memberId: oid(o.trainer),
				gymId: oid(cohort.gym),
				programName: 'Existing offline program ' + index,
				programStatus: 'ACTIVE',
				programType: o.type,
				programLocation: 'SEOUL',
				programAddress: '24 Seongsu-ro, Seoul',
				programDuration: 50,
				programCapacity: index ? 6 : 1,
				createdAt,
				__v: 4,
			})),
		);
		await col('trainerGymAccesses').insertMany(
			cohort.offerings.map((o) => ({
				trainerId: oid(o.trainer),
				gymId: oid(cohort.gym),
				status: 'APPROVED',
				createdAt,
				__v: 0,
			})),
		);
		await col('unrelated').insertOne({ payload: 'preserve every byte', nested: { yes: true } });
	});
	afterAll(async () => {
		await connection?.close();
		await repl?.stop();
	});

	test('preview produces zero mutation commands and identical documents/index metadata', async () => {
		const commands: string[] = [];
		const listen = (event: mongo.CommandStartedEvent) => commands.push(event.commandName);
		connection.getClient().on('commandStarted', listen);
		try {
			const before = await databaseFingerprint(connection);
			const result = await preview();
			expect(result).toMatchObject({
				applied: false,
				inserts: 19,
				skips: 0,
				preservation: { before, after: before, unchanged: true },
			});
			expect(result.proposedUpdates).toHaveLength(8);
			expect(
				commands.every((name) =>
					['find', 'aggregate', 'listCollections', 'listIndexes', 'getMore', 'killCursors', 'endSessions'].includes(
						name,
					),
				),
			).toBe(true);
		} finally {
			connection.getClient().off('commandStarted', listen);
		}
	});
	test('actual connected mismatch is rejected before inspection or writes', () => {
		expect(() =>
			assertBookingConnection(connection, { ...env, MONGO_DEV: 'mongodb://other/GymFlow_dev' }, pin),
		).toThrow();
	});
	test('rejects actual connected database mismatch even with a verified configured target', async () => {
		const other = await createConnection(repl.getUri('WrongDatabase'), {
			autoCreate: false,
			autoIndex: false,
		}).asPromise();
		try {
			expect(() => assertBookingConnection(other, env, pin)).toThrow('Connected');
		} finally {
			await other.close();
		}
	});
	test.each(['collection', 'schedule-index', 'review-index'])(
		'refuses missing required %s without creating or repairing anything',
		async (missing) => {
			if (missing === 'collection') await col('reservations').drop();
			if (missing === 'schedule-index') await col('trainerSchedules').dropIndex('memberId_1_dayOfWeek_1');
			if (missing === 'review-index') await col('reviews').dropIndex('reservationId_1');
			const before = await databaseFingerprint(connection);
			await expect(preview()).rejects.toThrow('missing');
			expect(await databaseFingerprint(connection)).toBe(before);
		},
	);

	test('creates only fourteen valid weekly schedules, four reservations and one review', async () => {
		const result = await apply();
		expect(result.applied).toBe(true);
		expect(await col('trainerSchedules').countDocuments()).toBe(14);
		expect(await col('reservations').countDocuments()).toBe(4);
		expect(await col('reviews').countDocuments()).toBe(1);
		expect(await col('members').countDocuments()).toBe(4);
		for (const o of cohort.offerings)
			expect(await col('trainerSchedules').countDocuments({ memberId: oid(o.trainer), isAvailable: true })).toBe(6);
		const states = await col('reservations').distinct('reservationStatus');
		expect(states.sort()).toEqual(['COMPLETED', 'CONFIRMED', 'PENDING']);
	});
	test('repeat execution reuses exact identities without even version or timestamp updates', async () => {
		await apply();
		const before = await databaseFingerprint(connection);
		const again = await apply();
		expect(again).toMatchObject({ applied: true, inserts: 0, skips: 19, proposedUpdates: [] });
		expect(await databaseFingerprint(connection)).toBe(before);
	});
	test.each(['id', 'natural-key', 'edited'])('refuses %s collisions without partial writes', async (kind) => {
		const plan = await preview();
		const record = plan.records[0];
		const collision =
			kind === 'id'
				? { _id: record.document._id, memberId: new Types.ObjectId(), dayOfWeek: 'MON' }
				: { ...record.document, ...(kind === 'natural-key' ? { _id: new Types.ObjectId() } : {}), startTime: '07:00' };
		await col(record.collection).insertOne(collision);
		const before = await databaseFingerprint(connection);
		await expect(prepareBookingDemo(connection, env, dates, plan.digest, pin)).rejects.toThrow('collision');
		expect(await databaseFingerprint(connection)).toBe(before);
	});
	test('wrong or stale plan approval cannot apply anything', async () => {
		const plan = await preview();
		await expect(prepareBookingDemo(connection, env, dates, 'wrong', pin)).rejects.toThrow('digest');
		await col('programs').updateOne(
			{ _id: oid(cohort.offerings[0].program) },
			{ $set: { programName: 'Changed offering' } },
		);
		await expect(prepareBookingDemo(connection, env, dates, plan.digest, pin)).rejects.toThrow('digest');
		expect(await col('trainerSchedules').countDocuments()).toBe(0);
	});
	test.each([
		'blocked-user',
		'wrong-owner',
		'revoked-access',
		'paused-gym',
		'invalid-duration',
		'closed-hours',
		'historical-parent',
	])('rejects invalid source relationship: %s', async (change) => {
		if (change === 'blocked-user')
			await col('members').updateOne({ _id: oid(cohort.user.id) }, { $set: { memberStatus: 'BLOCK' } });
		if (change === 'wrong-owner')
			await col('programs').updateOne(
				{ _id: oid(cohort.offerings[0].program) },
				{ $set: { memberId: new Types.ObjectId() } },
			);
		if (change === 'revoked-access') await col('trainerGymAccesses').updateOne({}, { $set: { status: 'REVOKED' } });
		if (change === 'paused-gym') await col('gyms').updateOne({}, { $set: { gymStatus: 'PAUSED' } });
		if (change === 'invalid-duration') await col('programs').updateOne({}, { $set: { programDuration: 0 } });
		if (change === 'closed-hours') await col('gyms').updateOne({}, { $set: { 'openingHours.0.isClosed': true } });
		if (change === 'historical-parent')
			await col('members').updateOne({ _id: oid(cohort.user.id) }, { $set: { createdAt: new Date() } });
		const before = await databaseFingerprint(connection);
		await expect(preview()).rejects.toThrow();
		expect(await databaseFingerprint(connection)).toBe(before);
	});
	test('rejects stale future window, future history and a closed historical date', async () => {
		await expect(
			prepareBookingDemo(connection, env, { ...dates, historyDate: addDays(today, 1) }, undefined, pin),
		).rejects.toThrow();
		await expect(
			prepareBookingDemo(connection, env, { ...dates, windowStart: today }, undefined, pin),
		).rejects.toThrow();
		await expect(
			prepareBookingDemo(connection, env, { ...dates, historyDate: addDays(windowStart, -8) }, undefined, pin),
		).rejects.toThrow(); // Sunday.
	});
	test('existing overlapping reservations are preserved and block the import', async () => {
		const plan = await preview();
		const row = plan.records.find((r) => r.collection === 'reservations')!.document;
		await col('reservations').insertOne({ ...row, _id: new Types.ObjectId(), startTime: '09:10', endTime: '10:00' });
		const before = await databaseFingerprint(connection);
		await expect(preview()).rejects.toThrow('overlaps');
		expect(await databaseFingerprint(connection)).toBe(before);
	});
	test('transaction rolls back all inserts and related version fences on a late failure', async () => {
		const plan = await preview();
		await connection.db!.command({
			collMod: 'reviews',
			validator: { rating: { $eq: 1 } },
			validationLevel: 'strict',
			validationAction: 'error',
		});
		const before = await databaseFingerprint(connection);
		await expect(prepareBookingDemo(connection, env, dates, plan.digest, pin)).rejects.toThrow();
		expect(await databaseFingerprint(connection)).toBe(before);
	});
	test('unrelated records and all related business fields remain unchanged', async () => {
		const collections = ['members', 'programs', 'gyms', 'trainerGymAccesses', 'unrelated'];
		const snapshot = async () =>
			mongo.BSON.EJSON.stringify(
				await Promise.all(
					collections.map((name) =>
						col(name)
							.find({}, { projection: { __v: 0 } })
							.sort({ _id: 1 })
							.toArray(),
					),
				),
			);
		const before = await snapshot();
		await apply();
		expect(await snapshot()).toBe(before);
	});
	test('actual availability, live booking, trainer management, My Bookings and review services accept the fixtures', async () => {
		await apply();
		const members = memberModels(),
			programs = programModels(),
			reservations = reservationModels(),
			reviews = reviewModels();
		const schedules = connection.model<TrainerSchedule>('TrainerSchedule', ScheduleSchema);
		const access = connection.model<TrainerGymAccess>('TrainerGymAccess', AccessSchema);
		const gyms = connection.model('Gym', GymSchema);
		const gym = new GymService(dependency(gyms), members, programs, new TrainerGymAccessGuardService(access));
		// Only anonymous getProgram is exercised; unused engagement dependencies intentionally absent.
		const catalog = new ProgramService(
			programs,
			dependency(null),
			dependency(null),
			dependency(null),
			dependency(null),
			reservations,
			reviews,
			dependency(null),
			members,
			gym,
		);
		const availability = new AvailabilityService(reservations, catalog, new TrainerScheduleService(schedules));
		for (const offering of cohort.offerings) {
			const slots = await availability.getProgramAvailability({
				programId: offering.program,
				reservationDate: windowStart,
			});
			expect(slots.length).toBeGreaterThanOrEqual(5);
			const service = new ReservationService(reservations, members, programs, schedules, gym);
			const slot = slots.find((s) => s.startTime === '12:20')!;
			const booked = await service.createReservation(oid(cohort.user.id), {
				programId: offering.program,
				reservationDate: windowStart,
				startTime: slot.startTime,
			});
			expect(booked.venueSnapshot?.gymId?.toString()).toBe(cohort.gym);
			const management = new ReservationTrainerService(reservations, members, programs);
			await management.updateTrainerReservation(oid(offering.trainer), {
				_id: String(booked._id),
				reservationStatus: ReservationStatus.CONFIRMED,
			});
			await expect(
				management.updateTrainerReservation(oid(offering.trainer), {
					_id: String(booked._id),
					reservationStatus: ReservationStatus.COMPLETED,
				}),
			).rejects.toThrow('transition');
			await management.updateTrainerReservation(oid(offering.trainer), {
				_id: String(booked._id),
				reservationStatus: ReservationStatus.CANCELLED,
			});
		}
		const bookings = new ReservationUserService(reservations, members);
		const history = await bookings.getMyReservations(oid(cohort.user.id), {
			page: 1,
			limit: 100,
			search: { period: ReservationPeriod.HISTORY },
		});
		expect(history.list.filter((r) => r.reservationStatus === ReservationStatus.COMPLETED)).toHaveLength(2);
		const eligible = history.list.find((r) => r.reservationStatus === ReservationStatus.COMPLETED && !r.reviewId)!;
		expect(eligible).toBeDefined();
		const reviewService = new ReviewService(reviews, reservations, members, programs);
		const input = { reservationId: String(eligible._id), rating: 4, content: 'A legitimate disposable test review.' };
		const review = await reviewService.createReview(oid(cohort.user.id), input);
		expect(String(review.reservationId)).toBe(String(eligible._id));
		await expect(reviewService.createReview(oid(cohort.user.id), input)).rejects.toThrow('already has a review');
		const pending = await reservations.findOne({ reservationStatus: ReservationStatus.PENDING }).lean();
		await expect(
			reviewService.createReview(oid(cohort.user.id), { ...input, reservationId: String(pending!._id) }),
		).rejects.toThrow('Only completed');
		const reviewed = await reviews.findOne({ _id: bookingDemoId('review:' + windowStart + ':' + historyDate) }).lean();
		await expect(
			reviewService.createReview(oid(cohort.user.id), { ...input, reservationId: String(reviewed!.reservationId) }),
		).rejects.toThrow('already has a review');
	});
	test('review validation rejects non-completed, mismatched author and invalid chronology', async () => {
		const plan = await preview();
		const review = plan.records.find((r) => r.collection === 'reviews')!.document;
		const reservation = plan.records.find((r) => String(r.document._id) === String(review.reservationId))!.document;
		const user = (await col('members').findOne({ _id: oid(cohort.user.id) }))!;
		const trainer = (await col('members').findOne({ _id: oid(cohort.offerings[1].trainer) }))!;
		const program = (await col('programs').findOne({ _id: oid(cohort.offerings[1].program) }))!;
		expect(() =>
			assertDemoReview(review, { ...reservation, reservationStatus: 'CONFIRMED' }, user, trainer, program),
		).toThrow();
		expect(() =>
			assertDemoReview({ ...review, memberId: new Types.ObjectId() }, reservation, user, trainer, program),
		).toThrow();
		expect(() =>
			assertDemoReview({ ...review, createdAt: new Date('2000-01-01') }, reservation, user, trainer, program),
		).toThrow();
	});
});
