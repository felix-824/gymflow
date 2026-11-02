import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Model, mongo, Types } from 'mongoose';
import {
	TrainerGymAccessReview,
	TrainerGymAccessRevoke,
	TrainerGymAccessesAdminInquiry,
} from '../src/libs/dto/trainer-gym-access/trainer-gym-access-admin.input';
import {
	assertTrainerGymAccessId,
	assertTrainerGymAccessesAdminInquiry,
	normalizeTrainerGymAccessReview,
	normalizeTrainerGymAccessRevoke,
} from '../src/libs/trainer-gym-access-admin.validation';
import { TrainerGymAccessStatus as Status } from '../src/libs/enums/trainer-gym-access.enum';
import { TrainerGymAccessAdminService } from '../src/components/trainer-gym-access/trainer-gym-access-admin.service';
import { TrainerGymAccess } from '../src/libs/dto/trainer-gym-access/trainer-gym-access';
import { Member } from '../src/libs/dto/member/member';
import { Gym } from '../src/libs/dto/gym/gym';
import { dependency } from './helpers';

const accessId = new Types.ObjectId().toHexString();
const review = () => ({ accessId, decision: Status.REJECTED, rejectionReason: '  Not verified.  ' });
const revoke = () => ({ accessId, revocationReason: '  Permission withdrawn.  ' });
describe('Trainer Gym Access moderation validation', () => {
	it('normalizes reasons and IDs without mutating input', () => {
		const input = review();
		expect(normalizeTrainerGymAccessReview({ ...input, accessId: accessId.toUpperCase() })).toEqual({
			accessId,
			decision: Status.REJECTED,
			rejectionReason: 'Not verified.',
		});
		expect(input.rejectionReason).toBe('  Not verified.  ');
		expect(normalizeTrainerGymAccessRevoke(revoke())).toEqual({ accessId, revocationReason: 'Permission withdrawn.' });
	});
	it.each([undefined, null, '', '   ', 1, 'x'.repeat(1001)])(
		'rejects invalid reason %s at both boundaries',
		async (value) => {
			const rejecting = dependency<TrainerGymAccessReview>({ ...review(), rejectionReason: value });
			const revoking = dependency<TrainerGymAccessRevoke>({ ...revoke(), revocationReason: value });
			expect(() => normalizeTrainerGymAccessReview(rejecting)).toThrow();
			expect(() => normalizeTrainerGymAccessRevoke(revoking)).toThrow();
			expect((await validate(plainToInstance(TrainerGymAccessReview, rejecting))).length).toBeGreaterThan(0);
			expect((await validate(plainToInstance(TrainerGymAccessRevoke, revoking))).length).toBeGreaterThan(0);
		},
	);
	it.each([1, 1000])('accepts exactly %i trimmed reason characters', async (size) => {
		const rejecting = { ...review(), rejectionReason: ' ' + 'x'.repeat(size) + ' ' };
		const revoking = { ...revoke(), revocationReason: rejecting.rejectionReason };
		expect(normalizeTrainerGymAccessReview(rejecting).rejectionReason).toHaveLength(size);
		expect(normalizeTrainerGymAccessRevoke(revoking).revocationReason).toHaveLength(size);
		expect(await validate(plainToInstance(TrainerGymAccessReview, rejecting))).toEqual([]);
		expect(await validate(plainToInstance(TrainerGymAccessRevoke, revoking))).toEqual([]);
	});
	it('accepts approval without any reason', async () => {
		const input = { accessId, decision: Status.APPROVED };
		expect(normalizeTrainerGymAccessReview(input)).toEqual(input);
		expect(await validate(plainToInstance(TrainerGymAccessReview, input))).toEqual([]);
	});
	it.each([null, '', 'unused'])('rejects an approval reason %s', (rejectionReason) => {
		expect(() => normalizeTrainerGymAccessReview({ accessId, decision: Status.APPROVED, rejectionReason })).toThrow(
			'Approval must not',
		);
	});
	it.each([Status.PENDING, Status.REVOKED, 'OTHER', null])('rejects invalid review decision %s', (decision) => {
		expect(() =>
			normalizeTrainerGymAccessReview(dependency<TrainerGymAccessReview>({ ...review(), decision })),
		).toThrow();
	});
	it.each([
		'trainerId',
		'gymId',
		'status',
		'reviewedBy',
		'reviewedAt',
		'revokedBy',
		'revokedAt',
		'createdAt',
		'__v',
		'previousAccessId',
	])('rejects injected %s for review/revoke', (field) => {
		expect(() => normalizeTrainerGymAccessReview({ ...review(), [field]: accessId })).toThrow();
		expect(() => normalizeTrainerGymAccessRevoke({ ...revoke(), [field]: accessId })).toThrow();
	});
	it.each(['bad', '', 1, null, undefined])('rejects malformed detail/filter ID %s', (id) => {
		expect(() => assertTrainerGymAccessId(id)).toThrow();
	});
	it.each([
		{ page: 0 },
		{ page: -1 },
		{ page: 1.5 },
		{ page: 2147483648 },
		{ limit: 0 },
		{ limit: 101 },
		{ limit: 1.5 },
		{ search: null },
		{ search: [] },
		{ search: { status: 'OTHER' } },
		{ search: { trainerId: 'bad' } },
		{ search: { gymId: 'bad' } },
		{ search: { text: 'unbounded' } },
		{ adminId: accessId },
	])('rejects invalid Admin inquiry %j', (changes) => {
		expect(() =>
			assertTrainerGymAccessesAdminInquiry(
				dependency<TrainerGymAccessesAdminInquiry>({ page: 1, limit: 10, search: {}, ...changes }),
			),
		).toThrow();
	});
	it.each(Object.values(Status))('accepts bounded status/trainer/Gym filter %s', async (status) => {
		const input = { page: 1, limit: 100, search: { status, trainerId: accessId, gymId: accessId } };
		expect(() => assertTrainerGymAccessesAdminInquiry(input)).not.toThrow();
		expect(await validate(plainToInstance(TrainerGymAccessesAdminInquiry, input))).toEqual([]);
	});
	it.each([11000, 112])('maps storage contention %i to conflict', async (code) => {
		const trainerId = new Types.ObjectId(),
			gymId = new Types.ObjectId();
		const error = new mongo.MongoServerError({
			code,
			message: 'storage detail',
			errorLabels: code === 112 ? ['TransientTransactionError'] : [],
		});
		const service = new TrainerGymAccessAdminService(
			dependency<Model<TrainerGymAccess>>({
				init: jest.fn(),
				findById: () => ({ select: () => ({ lean: () => ({ exec: () => Promise.resolve({ trainerId, gymId }) }) }) }),
				db: { transaction: jest.fn().mockRejectedValue(error) },
			}),
			dependency<Model<Member>>({ exists: () => ({ exec: () => Promise.resolve({ _id: new Types.ObjectId() }) }) }),
			dependency<Model<Gym>>({}),
		);
		await expect(
			service.reviewTrainerGymAccess(new Types.ObjectId(), { accessId, decision: Status.APPROVED }),
		).rejects.toThrow('Access changed concurrently');
	});
});
