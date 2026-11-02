import { BadRequestException } from '@nestjs/common';
import { TrainerGymAccessStatus, TrainerGymRelationshipType } from './enums/trainer-gym-access.enum';
import {
	MyTrainerGymAccessesInquiry,
	TrainerApprovedGymsInquiry,
	TrainerGymAccessInput,
} from './dto/trainer-gym-access/trainer-gym-access.input';

function keys(value: unknown, allowed: string[]): asserts value is Record<string, unknown> {
	if (
		!value ||
		typeof value !== 'object' ||
		Array.isArray(value) ||
		Object.keys(value).some((key) => !allowed.includes(key))
	)
		throw new BadRequestException('Invalid Trainer Gym Access fields');
}

function objectId(value: unknown): value is string {
	return typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
}

export function normalizeTrainerGymAccessInput(input: TrainerGymAccessInput): TrainerGymAccessInput {
	keys(input, ['gymId', 'relationshipType', 'requestNote', 'previousAccessId']);
	if (!objectId(input.gymId)) throw new BadRequestException('Invalid Gym ID');
	if (!Object.values(TrainerGymRelationshipType).includes(input.relationshipType))
		throw new BadRequestException('Invalid Trainer Gym relationship type');
	if (
		typeof input.requestNote !== 'string' ||
		input.requestNote.trim().length < 10 ||
		input.requestNote.trim().length > 1000
	)
		throw new BadRequestException('Request note must contain 10 to 1000 characters');
	if (input.previousAccessId != null && !objectId(input.previousAccessId))
		throw new BadRequestException('Invalid previous access ID');
	return {
		gymId: input.gymId.toLowerCase(),
		relationshipType: input.relationshipType,
		requestNote: input.requestNote.trim(),
		...(input.previousAccessId != null ? { previousAccessId: input.previousAccessId.toLowerCase() } : {}),
	};
}

function inquiry(input: MyTrainerGymAccessesInquiry | TrainerApprovedGymsInquiry): void {
	keys(input, ['page', 'limit', 'search']);
	if (
		!Number.isSafeInteger(input.page) ||
		input.page < 1 ||
		input.page > 2147483647 ||
		!Number.isSafeInteger(input.limit) ||
		input.limit < 1 ||
		input.limit > 100
	)
		throw new BadRequestException('Invalid Trainer Gym Access pagination');
}

export function assertMyTrainerGymAccessesInquiry(input: MyTrainerGymAccessesInquiry): void {
	inquiry(input);
	keys(input.search, ['status', 'gymId']);
	if (
		input.search.status != null &&
		!Object.values(TrainerGymAccessStatus).some((status) => status === input.search.status)
	)
		throw new BadRequestException('Invalid Trainer Gym Access status');
	if (input.search.gymId != null && !objectId(input.search.gymId)) throw new BadRequestException('Invalid Gym ID');
}

export function assertTrainerApprovedGymsInquiry(input: TrainerApprovedGymsInquiry): void {
	inquiry(input);
	keys(input.search, ['text']);
	if (input.search.text != null && (typeof input.search.text !== 'string' || input.search.text.length > 100))
		throw new BadRequestException('Invalid approved Gym search');
}
