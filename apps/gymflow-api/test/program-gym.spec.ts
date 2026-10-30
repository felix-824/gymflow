import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { model, Types } from 'mongoose';
import { ProgramInput, ProgramsInquiry } from '../src/libs/dto/program/program.input';
import { ProgramUpdate } from '../src/libs/dto/program/program.update';
import { TrainersInquiry } from '../src/libs/dto/member/member.input';
import { ProgramCategory, ProgramLocation, ProgramType } from '../src/libs/enums/program.enum';
import { assertProgram } from '../src/libs/program.validation';
import { deriveReservationVenueSnapshot } from '../src/libs/reservation.create.validation';
import ProgramSchema from '../src/schemas/Program.model';

const valid = {
	programType: ProgramType.PT_1ON1,
	programCategory: ProgramCategory.YOGA,
	programLocation: ProgramLocation.SEOUL,
	programName: 'Gym program',
	programAddress: 'Seoul venue',
	programPrice: 0,
	programDuration: 60,
	programCapacity: 1,
	programImages: ['fixture.jpg'],
};
const gymId = new Types.ObjectId();
const ProgramModel = model('ProgramGymUnit', ProgramSchema);

describe('Optional Program Gym contract', () => {
	it.each([undefined, null, gymId, gymId.toString()])('accepts optional physical Gym reference %s', (id) => {
		expect(() => assertProgram({ ...valid, gymId: id })).not.toThrow();
	});
	it.each(['', 'bad', ' '.repeat(24), 'z'.repeat(24)])('rejects malformed Gym reference %j', (id) => {
		expect(() => assertProgram({ ...valid, gymId: id })).toThrow();
		const input = plainToInstance(ProgramInput, {
			...valid,
			createRequestId: '10000000-0000-4000-8000-000000000001',
			gymId: id,
		});
		expect(validateSync(input).some((error) => error.property === 'gymId')).toBe(true);
	});
	it.each([undefined, null])('accepts ONLINE without Gym %s', (id) => {
		expect(() =>
			assertProgram({ ...valid, programType: ProgramType.ONLINE, programLocation: ProgramLocation.ONLINE, gymId: id }),
		).not.toThrow();
	});
	it('rejects ONLINE Gym even when location fields otherwise match', () => {
		expect(() =>
			assertProgram({ ...valid, programType: ProgramType.ONLINE, programLocation: ProgramLocation.ONLINE, gymId }),
		).toThrow('cannot have a Gym');
	});
	it.each([undefined, null, gymId.toString()])('inherits nullable Gym edit validation %s', (id) => {
		expect(
			validateSync(plainToInstance(ProgramUpdate, { _id: gymId.toString(), expectedRevision: 0, gymId: id })),
		).toEqual([]);
	});
	it.each(['', 'invalid'])('validates Gym filters on Program and Trainer inquiry %j', (id) => {
		for (const dto of [
			plainToInstance(ProgramsInquiry, { page: 1, limit: 10, search: { gymId: id } }),
			plainToInstance(TrainersInquiry, { page: 1, limit: 10, search: { gymId: id } }),
		]) {
			expect(
				validateSync(dto).some(
					(error) => error.property === 'search' && error.children?.some((child) => child.property === 'gymId'),
				),
			).toBe(true);
		}
	});
	it('casts linked IDs and leaves independent defaults nullable', async () => {
		const doc = new ProgramModel({ ...valid, memberId: new Types.ObjectId(), gymId: gymId.toString() });
		await doc.validate();
		expect(doc.gymId).toEqual(gymId);
		expect(new ProgramModel(valid).gymId).toBeNull();
		expect(ProgramSchema.path('gymId').options.ref).toBe('Gym');
		expect(ProgramSchema.indexes()).toContainEqual([{ gymId: 1, programStatus: 1, memberId: 1 }, { background: true }]);
	});
	it('derives snapshot Gym identity only from explicit authoritative venue', () => {
		expect(deriveReservationVenueSnapshot(valid, { _id: gymId, gymName: 'Booking-time Gym' })).toEqual({
			gymId,
			gymName: 'Booking-time Gym',
			programLocation: valid.programLocation,
			programAddress: valid.programAddress,
		});
		expect(deriveReservationVenueSnapshot({ ...valid })).toEqual({
			gymId: null,
			gymName: null,
			programLocation: valid.programLocation,
			programAddress: valid.programAddress,
		});
	});
});
