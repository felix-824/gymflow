import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { model } from 'mongoose';
import GymSchema from '../src/schemas/Gym.model';
import { GymInput, GymsInquiry, AllGymsInquiry } from '../src/libs/dto/gym/gym.input';
import { GymUpdate } from '../src/libs/dto/gym/gym.update';
import { GymAmenity, GymLocation, GymStatus } from '../src/libs/enums/gym.enum';
import { ProgramLocation } from '../src/libs/enums/program.enum';
import { trainerScheduleWeekdays } from '../src/libs/enums/trainer-schedule.enum';
import { assertGymKeys, assertGymsInquiry, gymEditableFields, normalizeGym } from '../src/libs/gym.validation';
import { dependency } from './helpers';

const GymModel = model('GymUnitFixture', GymSchema);
const image = 'uploads/gym/10000000-0000-4000-8000-000000000001.png';
const input: GymInput = {
	gymName: ' Test Gym ',
	gymLocation: GymLocation.SEOUL,
	gymAddress: ' Test address ',
	gymImages: [image],
};
const week = () =>
	trainerScheduleWeekdays.map((dayOfWeek) => ({ dayOfWeek, isClosed: false, openTime: '09:00', closeTime: '21:00' }));

describe('Gym schema, DTO and authoritative validation', () => {
	it('normalizes strings, defaults optionals, and creates PAUSED with business revision zero', async () => {
		const gym = new GymModel({
			...input,
			gymDesc: ' Description ',
			gymPhone: ' +82 (2) 1234-5678 ',
			openingHours: week().reverse(),
		});
		await gym.validate();
		expect(gym.gymName).toBe('Test Gym');
		expect(gym.gymAddress).toBe('Test address');
		expect(gym.gymDesc).toBe('Description');
		expect(gym.gymPhone).toBe('+82 (2) 1234-5678');
		expect(gym.gymStatus).toBe(GymStatus.PAUSED);
		expect(gym.gymRevision).toBe(0);
		expect(gym.deletedAt).toBeNull();
		expect(gym.amenities).toEqual([]);
		expect(gym.openingHours!.map((day) => day.dayOfWeek)).toEqual(trainerScheduleWeekdays);
		expect(gym.openingHours![0].toObject()).not.toHaveProperty('_id');
		expect(new GymModel(input).openingHours).toBeNull();
	});
	it.each(['gymName', 'gymLocation', 'gymAddress', 'gymImages'] as const)('requires %s', async (field) => {
		const invalid = { ...input, [field]: undefined };
		expect(() => normalizeGym(invalid)).toThrow();
		await expect(new GymModel(invalid).validate()).rejects.toThrow();
	});
	it.each([
		{ gymName: '  ab  ' },
		{ gymName: 'x'.repeat(101) },
		{ gymName: null },
		{ gymAddress: 'ab' },
		{ gymAddress: 'x'.repeat(101) },
		{ gymAddress: null },
		{ gymDesc: '' },
		{ gymDesc: 'abcd' },
		{ gymDesc: 'x'.repeat(2001) },
		{ gymLocation: 'ONLINE' },
		{ gymLocation: null },
		{ gymImages: [] },
		{ gymImages: null },
		{ gymImages: [image, image] },
		{ gymImages: Array.from({ length: 6 }, (_, index) => image.replace(/1\.png$/, index + '.png')) },
		{ gymImages: ['https://external.test/a.png'] },
		{ gymImages: ['uploads/program/a.png'] },
		{ gymImages: ['uploads/gym/../member/a.png'] },
		{ gymImages: [image.replace('.png', '.svg')] },
		{ gymImages: [image + '?query'] },
		{ gymImages: [image.replace('uploads/', '/uploads/')] },
		{ amenities: [GymAmenity.WIFI, GymAmenity.WIFI] },
		{ amenities: ['UNKNOWN'] },
		{ amenities: null },
		{ amenities: Array(7).fill(GymAmenity.WIFI) },
		{ gymPhone: '123456' },
		{ gymPhone: '1234567890123456' },
		{ gymPhone: '12+3456789' },
		{ gymPhone: 'phone number' },
		{ gymPhone: '+'.repeat(26) },
		{ gymPhone: '' },
	])('rejects invalid catalog fields %# at service and schema boundaries', async (patch) => {
		const invalid = dependency<GymInput>({ ...input, ...patch });
		expect(() => normalizeGym(invalid)).toThrow();
		await expect(new GymModel(invalid).validate()).rejects.toThrow();
	});
	it.each(['021234567', '+82 (2) 1234-5678', '123456789012345'])('accepts phone %s', (gymPhone) => {
		expect(normalizeGym({ ...input, gymPhone }).gymPhone).toBe(gymPhone);
	});
	it('accepts trimmed maximum lengths and all six amenities', () => {
		const normalized = normalizeGym({
			...input,
			gymName: ' ' + 'x'.repeat(100) + ' ',
			gymAddress: 'x'.repeat(100),
			gymDesc: 'x'.repeat(2000),
			amenities: Object.values(GymAmenity),
		});
		expect(normalized.gymName).toHaveLength(100);
		expect(normalized.amenities).toHaveLength(6);
	});
	it('normalizes closed days to null and distinguishes unknown hours from a closed week', () => {
		const openingHours = trainerScheduleWeekdays.map((dayOfWeek) => ({ dayOfWeek, isClosed: true }));
		expect(normalizeGym({ ...input, openingHours }).openingHours![0]).toMatchObject({
			isClosed: true,
			openTime: null,
			closeTime: null,
		});
		expect(normalizeGym(input).openingHours).toBeNull();
	});
	it.each([
		() => week().slice(1),
		() => [...week(), week()[0]],
		() => week().map((day) => ({ ...day, dayOfWeek: trainerScheduleWeekdays[0] })),
		() => [{ ...week()[0], dayOfWeek: 'UNKNOWN' }, ...week().slice(1)],
		() => [{ ...week()[0], isClosed: 'false' }, ...week().slice(1)],
		() => [{ ...week()[0], isClosed: true }, ...week().slice(1)],
		() => [{ ...week()[0], openTime: null }, ...week().slice(1)],
		() => [{ ...week()[0], closeTime: undefined }, ...week().slice(1)],
		() => [{ ...week()[0], openTime: '9:00' }, ...week().slice(1)],
		() => [{ ...week()[0], openTime: ' 09:00' }, ...week().slice(1)],
		() => [{ ...week()[0], closeTime: '24:00' }, ...week().slice(1)],
		() => [{ ...week()[0], closeTime: '09:00' }, ...week().slice(1)],
		() => [{ ...week()[0], openTime: '22:00', closeTime: '06:00' }, ...week().slice(1)],
		() => [null, ...week().slice(1)],
	])('rejects invalid weekly hours %#', (make) => {
		expect(() => normalizeGym(dependency({ ...input, openingHours: make() }))).toThrow();
	});
	it('keeps physical location values aligned with existing Program locations', () => {
		expect(Object.values(GymLocation)).toEqual(
			Object.values(ProgramLocation).filter((location) => location !== ProgramLocation.ONLINE),
		);
	});
	it('declares only the approved nonunique performance index', () => {
		expect(GymSchema.indexes()).toHaveLength(1);
		expect(GymSchema.indexes()[0][0]).toEqual({ gymStatus: 1, createdAt: -1, _id: -1 });
		expect(GymSchema.indexes()[0][1].unique).toBeUndefined();
	});
	it.each(['gymStatus', 'gymRevision', 'deletedAt', 'createdAt', 'updatedAt', '__v'])(
		'rejects client-owned create field %s',
		(field) => {
			expect(() => assertGymKeys({ ...input, [field]: 'injected' }, gymEditableFields)).toThrow();
		},
	);
	it('validates transformed DTOs and requires update revision', () => {
		expect(validateSync(plainToInstance(GymInput, { ...input, openingHours: week() }))).toEqual([]);
		for (const expectedRevision of [undefined, null, -1, 0.5, 2147483647]) {
			expect(
				validateSync(plainToInstance(GymUpdate, { _id: '100000000000000000000001', expectedRevision })).length,
			).toBeGreaterThan(0);
		}
		expect(validateSync(plainToInstance(GymUpdate, { _id: '100000000000000000000001', expectedRevision: 0 }))).toEqual(
			[],
		);
	});
	for (const Inquiry of [GymsInquiry, AllGymsInquiry]) {
		it.each([
			{ page: 0 },
			{ page: 1.5 },
			{ limit: 0 },
			{ limit: 101 },
			{ limit: 0.5 },
			{ sort: 'gymName' },
			{ direction: 'bad' },
			{ search: null },
			{ search: [] },
			{ search: { text: 'x'.repeat(101) } },
			{ search: { text: 123 } },
			{ search: { locationList: ['SEOUL', 'SEOUL'] } },
			{ search: { locationList: ['ONLINE'] } },
			{ search: { amenities: ['WIFI', 'WIFI'] } },
			{ search: { amenities: ['UNKNOWN'] } },
		])(`${Inquiry.name} rejects invalid nested query %#`, (patch) => {
			const value = plainToInstance(Inquiry, { page: 1, limit: 10, search: {}, ...patch });
			expect(validateSync(value).length).toBeGreaterThan(0);
			expect(() => assertGymsInquiry(value, Inquiry === AllGymsInquiry)).toThrow();
		});
	}
	it('accepts empty filters, bounded lists and admin status but rejects public status injection', () => {
		for (const search of [
			{},
			{ text: '', locationList: [], amenities: [] },
			{ text: '.*', locationList: Object.values(GymLocation), amenities: Object.values(GymAmenity) },
		])
			expect(() => assertGymsInquiry({ page: 1, limit: 100, search })).not.toThrow();
		expect(() =>
			assertGymsInquiry(dependency({ page: 1, limit: 10, search: { gymStatus: GymStatus.PAUSED } })),
		).toThrow();
		expect(() =>
			assertGymsInquiry({ page: 1, limit: 10, search: { gymStatus: GymStatus.PAUSED } }, true),
		).not.toThrow();
		expect(() => assertGymsInquiry({ page: Number.MAX_SAFE_INTEGER, limit: 10, search: {} })).toThrow();
	});
});
