/** Development fixture import only; never imported by application startup. */
import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { config as loadEnv } from 'dotenv';
import { ClientSession, Connection, createConnection, Model, mongo, Types } from 'mongoose';
import TrainerScheduleSchema from '../src/schemas/TrainerSchedule.model';
import ReservationSchema from '../src/schemas/Reservation.model';
import ReviewSchema from '../src/schemas/Review.model';
import { trainerScheduleWeekdays, TrainerScheduleDayOfWeek } from '../src/libs/enums/trainer-schedule.enum';
import { MemberStatus, MemberType } from '../src/libs/enums/member.enum';
import { ProgramStatus, ProgramType } from '../src/libs/enums/program.enum';
import { ReservationStatus as Status } from '../src/libs/enums/reservation.enum';
import { Program } from '../src/libs/dto/program/program';
import { Reservation } from '../src/libs/dto/reservation/reservation';
import { Gym } from '../src/libs/dto/gym/gym';
import { assertWeeklyTrainerSchedule } from '../src/libs/trainer-schedule.validation';
import {
	assertReservationInput,
	deriveReservationInterval,
	deriveReservationVenueSnapshot,
} from '../src/libs/reservation.create.validation';
import { assertTrainerReservationTransition } from '../src/libs/reservation-trainer.validation';
import { assertReviewInput } from '../src/libs/review.validation';
import {
	getAvailabilityWeekday,
	getSeoulDateTime,
	findAvailableSlots,
	intervalsOverlap,
} from '../src/libs/availability';
import { isReservationDate } from '../src/libs/reservation.validation';

// SHA-256 of canonical SRV host (or sorted seed hosts) + exact database; no credentials.
// A target change requires a reviewed source change. The CLI cannot override this pin.
export const developmentTarget = 'c9076d8ddcc298cb64813608fdcd4c984291c7530b05a191dc03e5dc13a7a3b7';
export const cohort = {
	user: { id: '98ef3618016466993c761379', nick: 'g4f_userqa' },
	gym: '6ae59271fa63c8fdc03e40fc',
	offerings: [
		{
			trainer: 'a7e0efe682739c2d32a78599',
			nick: 'g4f_haneul',
			program: '6ae59274fa63c8fdc03e413e',
			type: ProgramType.PT_1ON1,
		},
		{
			trainer: '35967ff0df3e30b94b067009',
			nick: 'g4f_jiwon',
			program: '6ae59274fa63c8fdc03e4148',
			type: ProgramType.GROUP_CLASS,
		},
	],
} as const;
const id = (value: string) => new Types.ObjectId(value);
const hash = (value: unknown) =>
	createHash('sha256')
		.update(mongo.BSON.EJSON.stringify(value, { relaxed: false }))
		.digest('hex');
export const bookingDemoId = (key: string) =>
	id(
		createHash('sha256')
			.update('gymflow-booking-demo-v1:' + key)
			.digest('hex')
			.slice(0, 24),
	);
function fail(message: string): never {
	throw new Error(message);
}
function targetOptions(
	options: mongo.MongoClientOptions & { hosts?: { toString(): string }[]; srvHost?: string; dbName?: string },
): string {
	return createHash('sha256')
		.update(
			JSON.stringify({
				hosts: options.srvHost
					? [options.srvHost.toLowerCase()]
					: (options.hosts ?? []).map((host) => host.toString().toLowerCase()).sort(),
				database: options.dbName,
			}),
		)
		.digest('hex');
}
export function targetFingerprint(uri: string): string {
	return targetOptions(new mongo.MongoClient(uri).options);
}
export function requireBookingTarget(env: NodeJS.ProcessEnv, approvedTarget = developmentTarget): string {
	try {
		if (
			env.NODE_ENV !== 'development' ||
			env.BOOKING_DEMO_CONFIRM !== 'development-only' ||
			!env.MONGO_DEV ||
			env.BOOKING_DEMO_TARGET !== approvedTarget
		)
			throw new Error();
		const options = new mongo.MongoClient(env.MONGO_DEV).options;
		if (options.dbName !== 'GymFlow_dev' || targetOptions(options) !== approvedTarget) throw new Error();
		if (env.MONGO_PROD && targetFingerprint(env.MONGO_PROD) === approvedTarget) throw new Error();
		return env.MONGO_DEV;
	} catch {
		return fail(
			'Booking demo refused: explicit development environment, approved target pin and isolated GymFlow_dev are required.',
		);
	}
}
export function assertBookingConnection(
	connection: Connection,
	env: NodeJS.ProcessEnv,
	approvedTarget = developmentTarget,
): void {
	requireBookingTarget(env, approvedTarget);
	if (
		connection.name !== 'GymFlow_dev' ||
		connection.db?.databaseName !== 'GymFlow_dev' ||
		targetOptions(connection.getClient().options) !== approvedTarget
	)
		fail('Connected booking demo target does not match the approved development pin.');
}
export interface DemoDates {
	windowStart: string;
	historyDate: string;
}
export function addDays(date: string, count: number): string {
	if (!isReservationDate(date)) fail('Explicit real calendar dates are required.');
	return new Date(Date.parse(date + 'T00:00:00Z') + count * 86400000).toISOString().slice(0, 10);
}
const instant = (date: string, time: string) => new Date(`${date}T${time}:00+09:00`);
type Row = mongo.Document & { _id: Types.ObjectId };
interface RecordPlan {
	collection: string;
	action: 'insert' | 'reuse';
	document: Row;
}
interface Source {
	collection: string;
	document: Row;
}
export interface DemoPlan {
	target: { database: string; fingerprint: string; environment: string };
	dates: DemoDates & { windowEnd: string; timezone: string };
	reusedSources: { collection: string; _id: Types.ObjectId; label: string; details: Record<string, unknown> }[];
	records: RecordPlan[];
	availability: {
		programId: Types.ObjectId;
		reservationDate: string;
		slots: { startTime: string; endTime: string }[];
	}[];
	proposedUpdates: { collection: string; _id: Types.ObjectId; change: string }[];
	inserts: number;
	skips: number;
	digest: string;
}
function equivalent(existing: Row, expected: Row): boolean {
	// Ignore only version metadata, which real booking services legitimately increment.
	const normalize = (row: Row) =>
		Object.fromEntries(
			Object.keys(row)
				.filter((key) => key !== '__v')
				.sort()
				.map((key) => [key, row[key]]),
		);
	return hash(normalize(existing)) === hash(normalize(expected));
}
export function assertDemoReview(review: Row, reservation: Row, user: Row, trainer: Row, program: Row): void {
	assertReviewInput({
		reservationId: String(review.reservationId),
		rating: review.rating as number,
		content: review.content as string,
	});
	if (
		reservation.reservationStatus !== Status.COMPLETED ||
		String(review.reservationId) !== String(reservation._id) ||
		user.memberStatus !== MemberStatus.ACTIVE ||
		![MemberType.USER, MemberType.TRAINER].includes(user.memberType as MemberType) ||
		String(reservation.memberId) !== String(user._id) ||
		String(review.memberId) !== String(user._id) ||
		String(reservation.trainerId) !== String(trainer._id) ||
		String(review.trainerId) !== String(trainer._id) ||
		String(program.memberId) !== String(trainer._id) ||
		String(reservation.programId) !== String(program._id) ||
		String(review.programId) !== String(program._id) ||
		new Date(review.createdAt as Date) < instant(reservation.reservationDate as string, reservation.endTime as string)
	)
		fail('Review requires its own valid completed reservation, matching parents and an eligible active author.');
}

async function buildPlan(
	connection: Connection,
	dates: DemoDates,
	approvedTarget: string,
	session?: ClientSession,
): Promise<{ plan: DemoPlan; sources: Source[] }> {
	const db = connection.db!;
	const names = new Set((await db.listCollections().toArray()).map((value) => value.name));
	for (const name of [
		'members',
		'gyms',
		'programs',
		'trainerGymAccesses',
		'trainerSchedules',
		'reservations',
		'reviews',
	])
		if (!names.has(name)) fail('Required existing collection is missing; no collection will be created.');
	for (const [name, key] of [
		['trainerSchedules', { memberId: 1, dayOfWeek: 1 }],
		['reviews', { reservationId: 1 }],
	] as const) {
		const indexes = (await db.collection(name).listIndexes().toArray()) as mongo.IndexDescriptionInfo[];
		if (!indexes.some((index) => index.unique && hash(index.key) === hash(key)))
			fail('Required booking uniqueness index is missing; no index will be created.');
	}
	const now = getSeoulDateTime(new Date());
	if (
		!isReservationDate(dates.windowStart) ||
		!isReservationDate(dates.historyDate) ||
		dates.historyDate >= now.reservationDate ||
		dates.historyDate >= dates.windowStart
	)
		fail('Use an explicit future demo window and an already-ended historical date.');
	const createdAt = instant(addDays(dates.historyDate, -1), '08:00');
	const sources: Source[] = [];
	const source = async (collection: string, match: mongo.Filter<Row>): Promise<Row> => {
		const value = await db.collection<Row>(collection).findOne(match, { session });
		if (!value || !(value.createdAt instanceof Date) || value.createdAt > createdAt)
			fail('Cohort identity, eligibility or historical parent chronology changed.');
		sources.push({ collection, document: value });
		return value;
	};
	const user = await source('members', {
		_id: id(cohort.user.id),
		memberNick: cohort.user.nick,
		memberType: MemberType.USER,
		memberStatus: MemberStatus.ACTIVE,
	});
	const gym = await source('gyms', { _id: id(cohort.gym), gymStatus: 'ACTIVE' });
	const offerings: { trainer: Row; program: Row }[] = [];
	for (const expected of cohort.offerings) {
		const trainer = await source('members', {
			_id: id(expected.trainer),
			memberNick: expected.nick,
			memberType: MemberType.TRAINER,
			memberStatus: MemberStatus.ACTIVE,
		});
		const program = await source('programs', {
			_id: id(expected.program),
			memberId: trainer._id,
			gymId: gym._id,
			programType: expected.type,
			programStatus: ProgramStatus.ACTIVE,
		});
		if (program.programLocation !== gym.gymLocation || program.programAddress !== gym.gymAddress)
			fail('Program venue does not match the ACTIVE Gym.');
		await source('trainerGymAccesses', { trainerId: trainer._id, gymId: gym._id, status: 'APPROVED' });
		offerings.push({ trainer, program });
	}
	sources.sort((a, b) => (a.collection + String(a.document._id)).localeCompare(b.collection + String(b.document._id)));
	const schedules: Row[] = offerings.flatMap(({ trainer }) =>
		trainerScheduleWeekdays.map((dayOfWeek) => ({
			_id: bookingDemoId('schedule:' + String(trainer._id) + ':' + dayOfWeek),
			memberId: trainer._id,
			dayOfWeek,
			isAvailable: dayOfWeek !== TrainerScheduleDayOfWeek.SUN,
			...(dayOfWeek === TrainerScheduleDayOfWeek.SUN ? {} : { startTime: '09:00', endTime: '14:00' }),
			createdAt,
			updatedAt: createdAt,
			__v: 0,
		})),
	);
	for (const { trainer } of offerings) {
		const days = schedules.filter((day) => String(day.memberId) === String(trainer._id));
		assertWeeklyTrainerSchedule({ days: days as unknown as Parameters<typeof assertWeeklyTrainerSchedule>[0]['days'] });
		for (const day of days) {
			const hours = (
				gym.openingHours as { dayOfWeek: string; isClosed: boolean; openTime: string; closeTime: string }[]
			).find((h) => h.dayOfWeek === day.dayOfWeek);
			if (
				!hours ||
				(day.isAvailable && (hours.isClosed || day.startTime < hours.openTime || day.endTime > hours.closeTime))
			)
				fail('Demo schedule must respect the existing Gym opening hours.');
		}
	}
	const reservations: Row[] = [];
	const definitions = [
		{ key: 'pending', offering: 1, date: dates.windowStart, start: '09:00', status: Status.PENDING },
		{ key: 'confirmed', offering: 0, date: dates.windowStart, start: '10:40', status: Status.CONFIRMED },
		{ key: 'completed-reviewed', offering: 1, date: dates.historyDate, start: '09:00', status: Status.COMPLETED },
		{ key: 'completed-eligible', offering: 0, date: dates.historyDate, start: '10:40', status: Status.COMPLETED },
	];
	for (const definition of definitions) {
		const { program, trainer } = offerings[definition.offering];
		const schedule = schedules.find(
			(day) =>
				String(day.memberId) === String(trainer._id) && day.dayOfWeek === getAvailabilityWeekday(definition.date),
		)!;
		const input = { programId: String(program._id), reservationDate: definition.date, startTime: definition.start };
		assertReservationInput(input);
		// Historical import: validate booking at its explicit creation instant, then every legal transition.
		// The application clock, live service rules and persisted source records are never rewritten.
		const interval = deriveReservationInterval(
			input,
			program as unknown as Program,
			schedule as unknown as Parameters<typeof deriveReservationInterval>[2],
			getSeoulDateTime(createdAt),
		);
		const pending = { reservationDate: definition.date, ...interval, reservationStatus: Status.PENDING };
		let updatedAt = createdAt;
		if (definition.status !== Status.PENDING) {
			updatedAt = new Date(createdAt.getTime() + 60000);
			assertTrainerReservationTransition(pending, Status.CONFIRMED, getSeoulDateTime(updatedAt));
		}
		if (definition.status === Status.COMPLETED) {
			updatedAt = instant(definition.date, '14:30');
			assertTrainerReservationTransition(
				{ ...pending, reservationStatus: Status.CONFIRMED },
				Status.COMPLETED,
				getSeoulDateTime(updatedAt),
			);
		}
		reservations.push({
			_id: bookingDemoId('reservation:' + dates.windowStart + ':' + dates.historyDate + ':' + definition.key),
			memberId: user._id,
			trainerId: trainer._id,
			programId: program._id,
			...pending,
			reservationStatus: definition.status,
			specialRequest: 'Fictional development booking example; not a real appointment.',
			venueSnapshot: deriveReservationVenueSnapshot(program as unknown as Program, gym as unknown as Gym),
			createdAt,
			updatedAt,
			__v: 0,
		});
	}
	const reviewed = reservations[2];
	const review: Row = {
		_id: bookingDemoId('review:' + dates.windowStart + ':' + dates.historyDate),
		reservationId: reviewed._id,
		memberId: user._id,
		trainerId: reviewed.trainerId,
		programId: reviewed.programId,
		rating: 5,
		content: 'Development example: clear Pilates guidance and thoughtful movement progressions.',
		createdAt: instant(dates.historyDate, '15:00'),
		updatedAt: instant(dates.historyDate, '15:00'),
		__v: 0,
	};
	assertDemoReview(review, reviewed, user, offerings[1].trainer, offerings[1].program);
	const models = [
		{ collection: 'trainerSchedules', schema: TrainerScheduleSchema, rows: schedules },
		{ collection: 'reservations', schema: ReservationSchema, rows: reservations },
		{ collection: 'reviews', schema: ReviewSchema, rows: [review] },
	];
	const records: RecordPlan[] = [];
	for (const { collection, schema, rows } of models) {
		const modelName = 'BookingDemo_' + collection;
		const model = (connection.models[modelName] as Model<Row> | undefined) ?? connection.model<Row>(modelName, schema);
		for (const row of rows) {
			const document = new model(row);
			await document.validate(); // Real schema hooks; no save/init/index creation in preview.
			const expected = document.toObject() as Row;
			const naturalKey =
				collection === 'trainerSchedules'
					? { memberId: row.memberId as Types.ObjectId, dayOfWeek: row.dayOfWeek as string }
					: collection === 'reviews'
						? { reservationId: row.reservationId as Types.ObjectId }
						: {
								memberId: row.memberId as Types.ObjectId,
								trainerId: row.trainerId as Types.ObjectId,
								programId: row.programId as Types.ObjectId,
								reservationDate: row.reservationDate as string,
								startTime: row.startTime as string,
							};
			const matches = await db
				.collection<Row>(collection)
				.find({ $or: [{ _id: row._id }, naturalKey] }, { session })
				.limit(3)
				.toArray();
			if (matches.length > 1 || (matches.length === 1 && !equivalent(matches[0], expected)))
				fail('Demo identity collision or edited record; no existing record will be overwritten.');
			records.push({ collection, document: expected, action: matches.length ? 'reuse' : 'insert' });
			if (matches.length && collection === 'trainerSchedules') sources.push({ collection, document: matches[0] });
		}
	}
	const existing = await db
		.collection<Row>('reservations')
		.find({ $or: [{ trainerId: { $in: offerings.map((o) => o.trainer._id) } }, { memberId: user._id }] }, { session })
		.toArray();
	const pendingInserts = records
		.filter((r) => r.collection === 'reservations' && r.action === 'insert')
		.map((r) => r.document);
	const occupied = [...existing];
	for (const row of pendingInserts) {
		const { program } = offerings.find((o) => String(o.program._id) === String(row.programId))!;
		const overlaps = occupied.filter(
			(other) =>
				other.reservationDate === row.reservationDate &&
				other.reservationStatus !== Status.CANCELLED &&
				intervalsOverlap(other as unknown as Reservation, row as unknown as Reservation),
		);
		if (overlaps.some((other) => String(other.memberId) === String(user._id)))
			fail('Demo reservation overlaps an existing USER booking.');
		const trainerOverlaps = overlaps.filter((other) => String(other.trainerId) === String(row.trainerId));
		if (
			trainerOverlaps.some(
				(other) =>
					program.programType === ProgramType.PT_1ON1 ||
					String(other.programId) !== String(row.programId) ||
					other.startTime !== row.startTime ||
					other.endTime !== row.endTime,
			) ||
			trainerOverlaps.length >= program.programCapacity
		)
			fail('Demo reservation conflicts with trainer capacity or session alignment.');
		occupied.push(row);
	}
	const availability: DemoPlan['availability'] = [];
	for (const { trainer, program } of offerings)
		for (let offset = 0; offset < 7; offset++) {
			const date = addDays(dates.windowStart, offset);
			const schedule = schedules.find(
				(day) => String(day.memberId) === String(trainer._id) && day.dayOfWeek === getAvailabilityWeekday(date),
			)!;
			const relevant = occupied.filter((row) => String(row.trainerId) === String(trainer._id));
			const slots = findAvailableSlots(
				program as unknown as Program,
				schedule as unknown as Parameters<typeof findAvailableSlots>[1],
				date,
				relevant as unknown as Reservation[],
				now,
			);
			if (schedule.isAvailable && !slots.length) fail('Demo must leave future availability for each open day.');
			availability.push({ programId: program._id, reservationDate: date, slots });
		}
	const inserts = records.filter((record) => record.action === 'insert').length;
	if (inserts && dates.windowStart <= now.reservationDate)
		fail('Stale demo window: preview a new future window before inserting.');
	const plan: DemoPlan = {
		target: { database: 'GymFlow_dev', fingerprint: approvedTarget, environment: 'development' },
		dates: { ...dates, windowEnd: addDays(dates.windowStart, 6), timezone: 'Asia/Seoul' },
		reusedSources: sources.map(({ collection, document }) => ({
			collection,
			_id: document._id,
			label: String(
				document.memberNick ?? document.programName ?? document.gymName ?? document.status ?? document.dayOfWeek,
			),
			details: Object.fromEntries(
				[
					'memberFullName',
					'memberType',
					'memberStatus',
					'memberId',
					'trainerId',
					'gymId',
					'programType',
					'programStatus',
					'programDuration',
					'programCapacity',
					'programLocation',
					'programAddress',
					'gymStatus',
					'gymLocation',
					'gymAddress',
					'openingHours',
					'status',
					'reviewedAt',
					'createdAt',
					'dayOfWeek',
					'startTime',
					'endTime',
					'isAvailable',
				]
					.filter((key) => document[key] !== undefined)
					.map((key) => [key, document[key]]),
			),
		})),
		records,
		availability,
		proposedUpdates: inserts
			? sources.map(({ collection, document }) => ({
					collection,
					_id: document._id,
					change: '__v +1 only; transaction concurrency fence; no profile/catalog/timestamp changes',
				}))
			: [],
		inserts,
		skips: records.length - inserts,
		digest: '',
	};
	plan.digest = hash({ ...plan, digest: undefined });
	return { plan, sources };
}

/** Hash documents AND collection/index metadata; credentials remain inside the digest. */
export async function databaseFingerprint(connection: Connection): Promise<string> {
	const digest = createHash('sha256');
	const collections = (await connection.db!.listCollections().toArray()).sort((a, b) => a.name.localeCompare(b.name));
	for (const metadata of collections) {
		digest.update(mongo.BSON.serialize(metadata));
		const collection = connection.db!.collection(metadata.name);
		digest.update(mongo.BSON.serialize({ indexes: await collection.listIndexes().toArray() }));
		let count = 0;
		for await (const row of collection.find({}).sort({ _id: 1 })) {
			if (++count > 20000) fail('Database exceeds the bounded demo inspection size.');
			digest.update(mongo.BSON.serialize(row));
		}
	}
	return digest.digest('hex');
}

/** approvedTarget injection is for owned disposable tests; the executable always uses the source pin. */
export async function prepareBookingDemo(
	connection: Connection,
	env: NodeJS.ProcessEnv,
	dates: DemoDates,
	approval?: string,
	approvedTarget = developmentTarget,
) {
	assertBookingConnection(connection, env, approvedTarget);
	const before = approval ? null : await databaseFingerprint(connection);
	const initial = await buildPlan(connection, dates, approvedTarget);
	if (!approval) {
		const after = await databaseFingerprint(connection);
		if (before !== after) fail('Database changed during preview; no stable zero-change proof is available.');
		return { applied: false, ...initial.plan, preservation: { before, after, unchanged: true } };
	}
	if (approval !== initial.plan.digest) fail('Apply requires the exact current preview plan digest.');
	const session = await connection.startSession();
	try {
		await session.withTransaction(
			async () => {
				const { plan, sources } = await buildPlan(connection, dates, approvedTarget, session);
				if (plan.digest !== approval) fail('Preview changed; obtain approval for a fresh preview.');
				if (!plan.inserts) return;
				// Match production contention documents in deterministic order; only related versions change.
				for (const { collection, document } of sources.sort((a, b) =>
					(a.collection + String(a.document._id)).localeCompare(b.collection + String(b.document._id)),
				)) {
					const result = await connection
						.db!.collection(collection)
						.updateOne(
							{ _id: document._id, __v: document.__v ?? { $exists: false } },
							{ $inc: { __v: 1 } },
							{ session },
						);
					if (result.matchedCount !== 1) fail('Related source changed concurrently; transaction aborted.');
				}
				for (const record of plan.records.filter((record) => record.action === 'insert'))
					await connection.db!.collection(record.collection).insertOne(record.document, { session });
			},
			{ readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
		);
	} finally {
		await session.endSession();
	}
	return { applied: true, ...initial.plan };
}

async function main(): Promise<void> {
	const args = process.argv.slice(2);
	const read = (flag: string) => {
		const index = args.indexOf(flag);
		return index < 0 ? undefined : args[index + 1];
	};
	const known = new Set(['--window-start', '--history-date', '--apply', '--approve-plan']);
	for (let index = 0; index < args.length; index++) {
		if (!known.has(args[index])) fail('Unknown booking-demo argument.');
		if (args[index] !== '--apply') {
			if (!args[index + 1] || args[index + 1].startsWith('--')) fail('Missing argument value.');
			index++;
		}
	}
	const apply = args.includes('--apply');
	const approval = read('--approve-plan');
	if (apply !== !!approval) fail('Apply requires --apply and --approve-plan together.');
	loadEnv(); // Importing this module in tests does not load .env or connect.
	const uri = requireBookingTarget(process.env);
	const connection = await createConnection(uri, {
		autoCreate: false,
		autoIndex: false,
		monitorCommands: true,
		serverSelectionTimeoutMS: 15000,
	}).asPromise();
	const writes: string[] = [];
	const commands = new Set<string>();
	connection.getClient().on('commandStarted', (event: mongo.CommandStartedEvent) => {
		commands.add(event.commandName);
		if (
			[
				'insert',
				'update',
				'delete',
				'findAndModify',
				'create',
				'createIndexes',
				'drop',
				'dropDatabase',
				'dropIndexes',
				'renameCollection',
				'collMod',
				'bulkWrite',
			].includes(event.commandName)
		)
			writes.push(event.commandName);
	});
	try {
		const result = await prepareBookingDemo(
			connection,
			process.env,
			{ windowStart: read('--window-start') ?? '', historyDate: read('--history-date') ?? '' },
			approval,
		);
		if (!apply && writes.length) fail('Unexpected mutation command during preview.');
		console.log(
			JSON.stringify(
				{ ...result, commandAudit: { commands: [...commands].sort(), mutationCommands: writes.length } },
				null,
				2,
			),
		);
	} finally {
		await connection.close();
	}
}
if (require.main === module)
	void main().catch(() => {
		console.error(
			'Booking demo refused or failed. No credentials emitted; inspect guards, dates, eligibility, collisions and the approved preview.',
		);
		process.exitCode = 1;
	});
