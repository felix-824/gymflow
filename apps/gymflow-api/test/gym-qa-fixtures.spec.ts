import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { Connection, model, Types } from 'mongoose';
import {
	fixtureIdentity,
	fixtureRequestId,
	fixtureMarker,
	gymPlan,
	openingHours,
	programPlan,
	prepareFixtures,
	keepOwned,
	requireDevelopmentTarget,
} from '../dev/gym-qa-fixtures';
import GymSchema from '../src/schemas/Gym.model';
import MemberSchema from '../src/schemas/Member.model';
import { normalizeGym } from '../src/libs/gym.validation';
import { assertProgram } from '../src/libs/program.validation';
import { GymAmenity, GymLocation, GymStatus } from '../src/libs/enums/gym.enum';
import { ProgramType } from '../src/libs/enums/program.enum';
import { ProgramInput } from '../src/libs/dto/program/program.input';
import { GymInput } from '../src/libs/dto/gym/gym.input';

const dev = 'mongodb://127.0.0.1:1/GymFlow_dev';
const prod = 'mongodb://127.0.0.1:1/GymFlow';
const images = {
	gym: [0, 1, 2, 3, 4].map((index) => `uploads/gym/00000000-0000-4000-8000-${String(index).padStart(12, '0')}.webp`),
	program: ['uploads/program/strength.webp', 'uploads/program/pilates.webp'],
};
const venueMap = () =>
	new Map(gymPlan(images.gym).map((gym) => [gym.key, { id: fixtureIdentity(gym.key), input: gym.input }]));

describe('Development-only Gym QA fixture safety (no database connection)', () => {
	it('contains no destructive database reset or automatic application initialization', () => {
		const source = readFileSync(path.resolve(__dirname, '../dev/gym-qa-fixtures.ts'), 'utf8');
		expect(source).not.toMatch(/\.(dropDatabase|dropCollection|deleteMany|deleteOne|remove)\s*\(/);
		expect(source).not.toContain('createApplicationContext');
		expect(source).not.toMatch(/app\.init\s*\(/);
	});
	it('accepts only the isolated development target', () => {
		expect(requireDevelopmentTarget({ NODE_ENV: 'development', MONGO_DEV: dev, MONGO_PROD: prod })).toBe(dev);
	});
	it('accepts unset NODE_ENV using the existing development convention', () => {
		expect(requireDevelopmentTarget({ MONGO_DEV: dev, MONGO_PROD: prod })).toBe(dev);
	});
	it('refuses production mode even when the URI has a development name', () => {
		expect(() => requireDevelopmentTarget({ NODE_ENV: 'production', MONGO_DEV: dev })).toThrow('GymFlow_dev');
	});
	it.each(['GymFlow', 'test', 'another_dev'])('refuses unexpected database %s', (database) => {
		expect(() => requireDevelopmentTarget({ MONGO_DEV: `mongodb://127.0.0.1:1/${database}` })).toThrow('GymFlow_dev');
	});
	it('refuses a collision even when connection strings differ', () => {
		expect(() => requireDevelopmentTarget({ MONGO_DEV: dev, MONGO_PROD: 'mongodb://localhost:2/GymFlow_dev' })).toThrow(
			'isolated',
		);
	});
	it('sanitizes malformed URI diagnostics', () => {
		const secret = 'private-password-not-for-output';
		try {
			requireDevelopmentTarget({ MONGO_DEV: secret });
			throw new Error('Unexpected acceptance');
		} catch (error) {
			expect((error as Error).message).toBe(
				'QA fixtures require a non-production GymFlow_dev target isolated from production.',
			);
			expect((error as Error).message).not.toContain(secret);
		}
	});
	it('refuses missing configuration', () => expect(() => requireDevelopmentTarget({})).toThrow('GymFlow_dev'));
	it('does not open a connection while validating targets', () => {
		const connect = jest.spyOn(Connection.prototype, 'openUri');
		requireDevelopmentTarget({ MONGO_DEV: dev, MONGO_PROD: prod });
		expect(connect).not.toHaveBeenCalled();
		connect.mockRestore();
	});
	it('produces stable namespaced identities and valid v4 create request IDs', () => {
		expect(fixtureIdentity('member:1')).toMatch(/^[a-f\d]{24}$/);
		expect(fixtureIdentity('member:1')).toBe(fixtureIdentity('member:1'));
		expect(fixtureIdentity('member:1')).not.toBe(fixtureIdentity('member:2'));
		expect(fixtureRequestId('strength')).toMatch(/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-8[a-f\d]{3}-[a-f\d]{12}$/);
	});
	it('validates seven Gyms against the real disconnected schema', async () => {
		const Gym = model('G4FDisconnectedGym', GymSchema);
		for (const fixture of gymPlan(images.gym)) {
			expect(Object.values(GymLocation)).toContain(fixture.input.gymLocation);
			expect(fixture.input.amenities?.every((amenity) => Object.values(GymAmenity).includes(amenity))).toBe(true);
			await new Gym({ ...fixture.input, gymStatus: fixture.status }).validate();
		}
	});
	it('provides exactly six ACTIVE Gyms and one PAUSED Gym', () => {
		const plan = gymPlan(images.gym);
		expect(plan.filter((gym) => gym.status === GymStatus.ACTIVE)).toHaveLength(6);
		expect(plan.filter((gym) => gym.status === GymStatus.PAUSED)).toHaveLength(1);
	});
	it('provides exact MON-SUN opening hours with a truly closed Sunday', () => {
		const hours = openingHours();
		expect(hours.map((day) => day.dayOfWeek)).toEqual(['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']);
		expect(hours[6]).toEqual({ dayOfWeek: 'SUN', isClosed: true, openTime: null, closeTime: null });
		expect(new Set(hours.map((day) => day.dayOfWeek)).size).toBe(7);
	});
	it('retains real validation for malformed opening hours', () => {
		const gym = gymPlan(images.gym)[0].input;
		expect(() => normalizeGym({ ...gym, openingHours: openingHours().slice(1) })).toThrow();
		const hours = openingHours();
		hours[0].closeTime = '24:00';
		expect(() => normalizeGym({ ...gym, openingHours: hours })).toThrow();
	});
	it('provides a rich primary Gym with five images and five amenities', () => {
		const primary = gymPlan(images.gym)[0].input;
		expect(primary.gymImages).toHaveLength(5);
		expect(primary.amenities).toHaveLength(5);
		expect(primary.gymPhone).toBeTruthy();
		expect(primary.gymDesc).toContain(fixtureMarker);
		expect(primary.openingHours).toHaveLength(7);
	});
	it('covers four ACTIVE locations and nonidentical amenity combinations', () => {
		const active = gymPlan(images.gym).filter((gym) => gym.status === GymStatus.ACTIVE);
		expect(new Set(active.map((gym) => gym.input.gymLocation)).size).toBe(4);
		expect(
			active.some(
				(gym) => gym.input.amenities?.includes(GymAmenity.PARKING) && gym.input.amenities?.includes(GymAmenity.SHOWER),
			),
		).toBe(true);
		expect(
			active.some((gym) =>
				[GymAmenity.SHOWER, GymAmenity.LOCKER, GymAmenity.WIFI].every((amenity) =>
					gym.input.amenities?.includes(amenity),
				),
			),
		).toBe(true);
		expect(active.some((gym) => !gym.input.amenities?.includes(GymAmenity.SHOWER))).toBe(true);
	});
	it('provides null hours on the empty ACTIVE Gym', () => {
		const empty = gymPlan(images.gym).find((gym) => gym.key === 'yeoul')!;
		expect(empty.status).toBe(GymStatus.ACTIVE);
		expect(empty.input.openingHours).toBeNull();
		expect(
			programPlan(venueMap(), images.program).some((program) => program.input.gymId === fixtureIdentity('yeoul')),
		).toBe(false);
	});
	it('validates Program shapes and exact linked location/address consistency', () => {
		const venues = venueMap();
		for (const program of programPlan(venues, images.program)) {
			expect(() => assertProgram(program.input)).not.toThrow();
			if (program.input.gymId) {
				const venue = [...venues.values()].find((value) => value.id === program.input.gymId)!;
				expect(program.input.programLocation).toBe(venue.input.gymLocation);
				expect(program.input.programAddress).toBe(venue.input.gymAddress);
			}
		}
	});
	it('provides three primary Programs across two Trainers and both in-person types', () => {
		const primary = programPlan(venueMap(), images.program).filter(
			(program) => program.input.gymId === fixtureIdentity('aerin'),
		);
		expect(primary).toHaveLength(3);
		expect(new Set(primary.map((program) => program.trainer)).size).toBe(2);
		expect(new Set(primary.map((program) => program.input.programType))).toEqual(
			new Set([ProgramType.PT_1ON1, ProgramType.GROUP_CLASS]),
		);
	});
	it('derives one Trainer at two Gyms through Programs only', () => {
		const linked = programPlan(venueMap(), images.program).filter((program) => program.trainer === 1);
		expect(new Set(linked.map((program) => program.input.gymId)).size).toBe(2);
		expect(MemberSchema.path('gymId')).toBeUndefined();
	});
	it('keeps ONLINE independent and rejects invalid ONLINE venue linkage', () => {
		const online = programPlan(venueMap(), images.program).find(
			(program) => program.input.programType === ProgramType.ONLINE,
		)!.input;
		expect(online.gymId).toBeNull();
		expect(() => assertProgram({ ...online, gymId: fixtureIdentity('aerin') })).toThrow('cannot have a Gym');
	});
	it('preserves an unrelated colliding record instead of overwriting it', async () => {
		const existing = { name: 'User-owned venue' };
		const create = jest.fn();
		await expect(keepOwned(existing, () => false, create)).rejects.toThrow('preserved');
		expect(create).not.toHaveBeenCalled();
		expect(existing).toEqual({ name: 'User-owned venue' });
	});
	it('reuses owned records without writing or resetting account credentials', async () => {
		const existing = { passwordHash: 'existing-private-hash' };
		const create = jest.fn();
		expect(await keepOwned(existing, () => true, create)).toBe(existing);
		expect(create).not.toHaveBeenCalled();
	});
	it('prepares twice without duplicate entities or changing unrelated data', async () => {
		const gyms = new Map<string, { id: string; input: GymInput }>([
			['unrelated', { id: new Types.ObjectId().toHexString(), input: gymPlan(images.gym)[0].input }],
		]);
		const programs = new Map<string, ProgramInput>();
		const unrelatedBefore = JSON.stringify(gyms.get('unrelated'));
		const store = {
			gym: (fixture: ReturnType<typeof gymPlan>[number]) => {
				if (!gyms.has(fixture.key)) gyms.set(fixture.key, { id: fixtureIdentity(fixture.key), input: fixture.input });
				return Promise.resolve(gyms.get(fixture.key)!.id);
			},
			program: (_trainer: number, input: ProgramInput) => {
				if (!programs.has(input.createRequestId)) programs.set(input.createRequestId, input);
				return Promise.resolve(input.createRequestId);
			},
		};
		const first = await prepareFixtures(store, images);
		const snapshot = JSON.stringify([...programs]);
		const second = await prepareFixtures(store, images);
		expect(second).toEqual(first);
		expect(gyms.size).toBe(8);
		expect(programs.size).toBe(5);
		expect(JSON.stringify([...programs])).toBe(snapshot);
		expect(JSON.stringify(gyms.get('unrelated'))).toBe(unrelatedBefore);
	});
});
