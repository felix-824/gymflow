import { BadRequestException } from '@nestjs/common';
import { TrainerGymAccessStatus } from './enums/trainer-gym-access.enum';
import {
	TrainerGymAccessesAdminInquiry,
	TrainerGymAccessReview,
	TrainerGymAccessRevoke,
} from './dto/trainer-gym-access/trainer-gym-access-admin.input';

function keys(value: unknown, allowed: string[]): asserts value is Record<string, unknown> {
	if (
		!value ||
		typeof value !== 'object' ||
		Array.isArray(value) ||
		Object.keys(value).some((key) => !allowed.includes(key))
	)
		throw new BadRequestException('Invalid Trainer Gym Access moderation fields');
}

export function assertTrainerGymAccessId(value: unknown): asserts value is string {
	if (typeof value !== 'string' || !/^[a-f\d]{24}$/i.test(value))
		throw new BadRequestException('Invalid access or filter ID');
}

function reason(value: unknown): string {
	if (typeof value !== 'string' || !value.trim() || value.trim().length > 1000)
		throw new BadRequestException('Decision reason must contain 1 to 1000 characters');
	return value.trim();
}

export function assertTrainerGymAccessesAdminInquiry(input: TrainerGymAccessesAdminInquiry): void {
	keys(input, ['page', 'limit', 'search']);
	if (
		!Number.isSafeInteger(input.page) ||
		input.page < 1 ||
		input.page > 2147483647 ||
		!Number.isSafeInteger(input.limit) ||
		input.limit < 1 ||
		input.limit > 100
	)
		throw new BadRequestException('Invalid Trainer Gym Access moderation pagination');
	keys(input.search, ['status', 'trainerId', 'gymId']);
	if (
		input.search.status != null &&
		!Object.values(TrainerGymAccessStatus).some((status) => status === input.search.status)
	)
		throw new BadRequestException('Invalid Trainer Gym Access status');
	for (const id of [input.search.trainerId, input.search.gymId]) if (id != null) assertTrainerGymAccessId(id);
}

export function normalizeTrainerGymAccessReview(input: TrainerGymAccessReview): TrainerGymAccessReview {
	keys(input, ['accessId', 'decision', 'rejectionReason']);
	assertTrainerGymAccessId(input.accessId);
	if (![TrainerGymAccessStatus.APPROVED, TrainerGymAccessStatus.REJECTED].includes(input.decision))
		throw new BadRequestException('Invalid Trainer Gym Access decision');
	if (input.decision === TrainerGymAccessStatus.APPROVED) {
		if (input.rejectionReason !== undefined)
			throw new BadRequestException('Approval must not include a rejection reason');
		return { accessId: input.accessId.toLowerCase(), decision: input.decision };
	}
	return {
		accessId: input.accessId.toLowerCase(),
		decision: input.decision,
		rejectionReason: reason(input.rejectionReason),
	};
}

export function normalizeTrainerGymAccessRevoke(input: TrainerGymAccessRevoke): TrainerGymAccessRevoke {
	keys(input, ['accessId', 'revocationReason']);
	assertTrainerGymAccessId(input.accessId);
	return { accessId: input.accessId.toLowerCase(), revocationReason: reason(input.revocationReason) };
}
