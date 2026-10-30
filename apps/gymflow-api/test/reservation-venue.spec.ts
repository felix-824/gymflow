import 'reflect-metadata';
import { createConnection, Types } from 'mongoose';
import ReservationSchema from '../src/schemas/Reservation.model';
import { ProgramLocation } from '../src/libs/enums/program.enum';
import { Reservation } from '../src/libs/dto/reservation/reservation';
import { deriveReservationVenueSnapshot } from '../src/libs/reservation.create.validation';
import { assertReservationVenueSnapshot } from '../src/libs/reservation.validation';
import { dependency } from './helpers';

const program = { programLocation: ProgramLocation.SEOUL, programAddress: ' Venue A, Seoul ' };
const snapshot = () => deriveReservationVenueSnapshot(program);
const entry = () => ({
	memberId: new Types.ObjectId(),
	trainerId: new Types.ObjectId(),
	programId: new Types.ObjectId(),
	reservationDate: '2030-01-08',
	startTime: '09:00',
	endTime: '10:00',
});

describe('Immutable Reservation venue contract', () => {
	it('copies exact authoritative Program values into a fresh server-owned snapshot with null Gym fields', () => {
		const first = snapshot();
		expect(first).toEqual({ gymId: null, gymName: null, ...program });
		expect(first).not.toBe(snapshot());
		expect(
			deriveReservationVenueSnapshot(dependency({ ...program, gymId: new Types.ObjectId(), gymName: 'Injected Gym' })),
		).toEqual(first);
	});
	it.each([null, undefined])('allows legacy absence %s without inventing a venue', (value) => {
		expect(() => assertReservationVenueSnapshot(value)).not.toThrow();
	});
	it.each([
		{ programLocation: ProgramLocation.ONLINE },
		{ programLocation: 'UNKNOWN' },
		{ programLocation: null },
		{ programAddress: undefined },
		{ programAddress: null },
		{ programAddress: '' },
		{ programAddress: '  ab ' },
		{ programAddress: 'a'.repeat(101) },
		{ programAddress: 123 },
	])('rejects invalid authoritative physical venue %#', (patch) => {
		expect(() => deriveReservationVenueSnapshot(dependency({ ...program, ...patch }))).toThrow();
	});
	it.each([
		{ gymId: new Types.ObjectId() },
		{ gymName: 'Unpaired Gym' },
		{ gymId: 'bad', gymName: 'Invalid ID Gym' },
		{ gymId: new Types.ObjectId(), gymName: '' },
		{ gymId: new Types.ObjectId(), gymName: 'a'.repeat(101) },
	])('rejects malformed or unpaired future Gym snapshot %#', (patch) => {
		expect(() => assertReservationVenueSnapshot(dependency({ ...snapshot(), ...patch }))).toThrow();
	});
	it('already supports a future authoritative Gym ID/name without introducing a lookup', () => {
		expect(() =>
			assertReservationVenueSnapshot({ ...snapshot(), gymId: new Types.ObjectId(), gymName: 'Future venue' }),
		).not.toThrow();
	});
	it('validates optional legacy and embedded snapshots, without nested IDs or new indexes', async () => {
		const connection = createConnection();
		try {
			const model = connection.model<Reservation>('Reservation', ReservationSchema);
			const legacy = new model(entry());
			await legacy.validate();
			expect(legacy.venueSnapshot).toBeNull();
			const record = new model({ ...entry(), venueSnapshot: snapshot() });
			await record.validate();
			expect(record.toObject().venueSnapshot).toEqual(snapshot());
			for (const venueSnapshot of [
				{ ...snapshot(), programAddress: '' },
				{ ...snapshot(), programLocation: ProgramLocation.ONLINE },
				{ ...snapshot(), gymId: new Types.ObjectId() },
			])
				await expect(new model({ ...entry(), venueSnapshot }).validate()).rejects.toThrow();
			expect(ReservationSchema.indexes()).toHaveLength(3);
			expect(ReservationSchema.path('venueSnapshot').options.immutable).toBe(true);
		} finally {
			await connection.close();
		}
	});
	it('blocks replacement, nested mutation and retrofitting on hydrated existing documents', () => {
		const connection = createConnection();
		const model = connection.model<Reservation>('Reservation', ReservationSchema);
		const existing = model.hydrate({ ...entry(), venueSnapshot: snapshot() });
		existing.set('venueSnapshot', { ...snapshot(), programAddress: 'Changed venue' });
		existing.set('venueSnapshot.programAddress', 'Nested changed venue');
		expect(existing.toObject().venueSnapshot).toEqual(snapshot());
		const legacy = model.hydrate(entry());
		legacy.set('venueSnapshot', snapshot());
		expect(legacy.venueSnapshot).toBeNull();
	});
});
