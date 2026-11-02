import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { model, Model, mongo, Types } from 'mongoose';
import {
	MyTrainerGymAccessesInquiry,
	TrainerApprovedGymsInquiry,
	TrainerGymAccessInput,
} from '../src/libs/dto/trainer-gym-access/trainer-gym-access.input';
import {
	TrainerGymAccessStatus as Status,
	TrainerGymRelationshipType as Relationship,
} from '../src/libs/enums/trainer-gym-access.enum';
import {
	assertMyTrainerGymAccessesInquiry,
	assertTrainerApprovedGymsInquiry,
	normalizeTrainerGymAccessInput,
} from '../src/libs/trainer-gym-access.validation';
import TrainerGymAccessSchema from '../src/schemas/TrainerGymAccess.model';
import { TrainerGymAccessService } from '../src/components/trainer-gym-access/trainer-gym-access.service';
import { TrainerGymAccess } from '../src/libs/dto/trainer-gym-access/trainer-gym-access';
import { Member } from '../src/libs/dto/member/member';
import { Gym } from '../src/libs/dto/gym/gym';
import { dependency } from './helpers';

const gymId = new Types.ObjectId().toHexString();
const valid = (): TrainerGymAccessInput => ({
	gymId,
	relationshipType: Relationship.FACILITY_PERMISSION,
	requestNote: '  Permission to teach here.  ',
});
const invalid: [string, object][] = [
	['invalid Gym', { gymId: 'bad' }],
	['null Gym', { gymId: null }],
	['unknown relationship', { relationshipType: 'OWNER' }],
	['null relationship', { relationshipType: null }],
	['short note', { requestNote: '123456789' }],
	['blank note', { requestNote: '          ' }],
	['long note', { requestNote: 'x'.repeat(1001) }],
	['non-string note', { requestNote: 10 }],
	['invalid predecessor', { previousAccessId: 'bad' }],
	['non-string predecessor', { previousAccessId: 10 }],
];

describe('Trainer Gym Access validation and persistence contracts', () => {
	it('normalizes allowed input without mutating the original', () => {
		const input = valid();
		expect(normalizeTrainerGymAccessInput(input)).toEqual({ ...input, requestNote: input.requestNote.trim() });
		expect(input.requestNote).toBe('  Permission to teach here.  ');
	});
	it.each(invalid)('rejects %s at the service boundary', (_name, changes) => {
		expect(() =>
			normalizeTrainerGymAccessInput(dependency<TrainerGymAccessInput>({ ...valid(), ...changes })),
		).toThrow();
	});
	it.each(invalid)('rejects %s at the DTO boundary', async (_name, changes) => {
		expect((await validate(plainToInstance(TrainerGymAccessInput, { ...valid(), ...changes }))).length).toBeGreaterThan(
			0,
		);
	});
	it.each([
		'trainerId',
		'status',
		'reviewedBy',
		'reviewedAt',
		'rejectionReason',
		'revokedBy',
		'revokedAt',
		'revocationReason',
		'createdAt',
		'__v',
		'proofImages',
	])('rejects injected %s in direct service input', (field) => {
		expect(() => normalizeTrainerGymAccessInput({ ...valid(), [field]: 'injected' })).toThrow(
			'Invalid Trainer Gym Access fields',
		);
	});
	it.each([10, 1000])('accepts exactly %i trimmed characters and nullable first predecessor', async (length) => {
		const input = { ...valid(), requestNote: ' ' + 'x'.repeat(length) + ' ', previousAccessId: null };
		expect(normalizeTrainerGymAccessInput(input).requestNote).toHaveLength(length);
		expect(await validate(plainToInstance(TrainerGymAccessInput, input))).toEqual([]);
	});
	it.each(Object.values(Relationship))('accepts declared relationship %s', (relationshipType) => {
		expect(normalizeTrainerGymAccessInput({ ...valid(), relationshipType }).relationshipType).toBe(relationshipType);
	});
	it('normalizes uppercase identities', () => {
		expect(
			normalizeTrainerGymAccessInput({ ...valid(), gymId: gymId.toUpperCase(), previousAccessId: gymId.toUpperCase() }),
		).toMatchObject({ gymId, previousAccessId: gymId });
	});
	it.each([0, -1, 1.5, Number.NaN, 2147483648])('rejects invalid page %s', (page) => {
		expect(() => assertMyTrainerGymAccessesInquiry({ page, limit: 10, search: {} })).toThrow();
	});
	it.each([0, -1, 1.5, 101])('rejects invalid limit %s', (limit) => {
		expect(() => assertTrainerApprovedGymsInquiry({ page: 1, limit, search: {} })).toThrow();
	});
	it.each([
		{ search: null },
		{ search: [] },
		{ search: { trainerId: gymId } },
		{ search: { status: 'OTHER' } },
		{ search: { gymId: 'bad' } },
		{ trainerId: gymId },
	])('rejects malformed or owner-injected inquiry %j', (changes) => {
		expect(() =>
			assertMyTrainerGymAccessesInquiry(
				dependency<MyTrainerGymAccessesInquiry>({ page: 1, limit: 10, search: {}, ...changes }),
			),
		).toThrow();
	});
	it.each([123, 'x'.repeat(101)])('rejects invalid Gym search text %s', (text) => {
		expect(() =>
			assertTrainerApprovedGymsInquiry(
				dependency<TrainerApprovedGymsInquiry>({ page: 1, limit: 10, search: { text } }),
			),
		).toThrow();
	});
	it('accepts bounded owner filtering and literal Gym search', async () => {
		const input = { page: 1, limit: 100, search: { status: Status.REVOKED, gymId } };
		expect(() => assertMyTrainerGymAccessesInquiry(input)).not.toThrow();
		expect(await validate(plainToInstance(MyTrainerGymAccessesInquiry, input))).toEqual([]);
		expect(() => assertTrainerApprovedGymsInquiry({ page: 1, limit: 100, search: { text: '.*' } })).not.toThrow();
	});
	it('validates disconnected persistence and retains native timestamps/version conventions', () => {
		const Access = model('TGAccessContract', TrainerGymAccessSchema);
		const record = new Access({ ...valid(), trainerId: new Types.ObjectId() });
		expect(record.validateSync()).toBeUndefined();
		expect(record.status).toBe(Status.PENDING);
		expect(record.requestNote).toBe('Permission to teach here.');
		for (const name of ['trainerId', 'gymId', 'relationshipType', 'requestNote', 'previousAccessId'])
			expect(TrainerGymAccessSchema.path(name).options.immutable).toBe(true);
		for (const name of ['requestedAt', 'reviewNote', 'proofImages', 'accessRevision'])
			expect(TrainerGymAccessSchema.path(name)).toBeUndefined();
		for (const requestNote of ['short', 'x'.repeat(1001)])
			expect(new Access({ ...valid(), trainerId: new Types.ObjectId(), requestNote }).validateSync()).toBeDefined();
	});
	it('defines operational uniqueness separately from history indexes', () => {
		expect(
			TrainerGymAccessSchema.indexes().map(([key, options]) => ({
				key,
				unique: options.unique,
				partial: options.partialFilterExpression,
			})),
		).toEqual([
			{
				key: { trainerId: 1, gymId: 1 },
				unique: true,
				partial: { status: { $in: [Status.PENDING, Status.APPROVED] } },
			},
			{ key: { trainerId: 1, createdAt: -1, _id: -1 }, unique: undefined, partial: undefined },
			{ key: { trainerId: 1, gymId: 1, createdAt: -1, _id: -1 }, unique: undefined, partial: undefined },
			{ key: { status: 1, createdAt: -1, _id: -1 }, unique: undefined, partial: undefined },
		]);
	});
	it.each([11000, 112])('maps storage contention %i to a conflict', async (code) => {
		const error = new mongo.MongoServerError({
			code,
			message: 'private-storage-error',
			errorLabels: code === 112 ? ['TransientTransactionError'] : [],
		});
		const service = new TrainerGymAccessService(
			dependency<Model<TrainerGymAccess>>({ init: jest.fn(), db: { transaction: jest.fn().mockRejectedValue(error) } }),
			dependency<Model<Member>>({}),
			dependency<Model<Gym>>({}),
		);
		await expect(service.submitTrainerGymAccess(new Types.ObjectId(), valid())).rejects.toThrow(
			'Access changed concurrently',
		);
	});
});
