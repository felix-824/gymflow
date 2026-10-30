import { BadRequestException } from '@nestjs/common';
import { Direction } from './enums/common.enum';
import {
	GymAmenity,
	GymLocation,
	GymStatus,
	GYM_IMAGE_PATH,
	GYM_MAX_IMAGES,
	GYM_PHONE,
	gymSorts,
} from './enums/gym.enum';
import { trainerScheduleWeekdays, TRAINER_SCHEDULE_TIME_PATTERN } from './enums/trainer-schedule.enum';
import { GymInput, GymsInquiry, AllGymsInquiry } from './dto/gym/gym.input';
import { Gym, GymOpeningHoursDay } from './dto/gym/gym';

export const gymEditableFields = [
	'gymName',
	'gymLocation',
	'gymAddress',
	'gymDesc',
	'gymImages',
	'gymPhone',
	'openingHours',
	'amenities',
] as const;
export type GymFields = Pick<Gym, (typeof gymEditableFields)[number]>;

function fail(message: string): never {
	throw new BadRequestException(message);
}

export function assertGymKeys(input: object, allowed: readonly string[]): void {
	if (
		!input ||
		typeof input !== 'object' ||
		Array.isArray(input) ||
		Object.keys(input).some((key) => !allowed.includes(key))
	)
		fail('Invalid Gym input fields');
}

function text(value: unknown, name: string, min: number, max: number): string {
	if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max) fail('Invalid ' + name);
	return value.trim();
}

function enumArray<T extends string>(value: unknown, allowed: readonly T[], max: number, name: string): T[] {
	if (
		!Array.isArray(value) ||
		value.length > max ||
		new Set(value).size !== value.length ||
		value.some((item: unknown) => !allowed.includes(item as T))
	)
		fail('Invalid ' + name);
	return [...(value as T[])];
}

export function normalizeGymHours(value: GymInput['openingHours']): GymOpeningHoursDay[] | null {
	if (value == null) return null;
	if (!Array.isArray(value) || value.length !== 7) fail('Opening hours require seven unique weekdays');
	const days = new Map<string, GymOpeningHoursDay>();
	for (const day of value) {
		assertGymKeys(day, ['dayOfWeek', 'isClosed', 'openTime', 'closeTime']);
		if (
			!trainerScheduleWeekdays.includes(day.dayOfWeek) ||
			days.has(day.dayOfWeek) ||
			typeof day.isClosed !== 'boolean'
		)
			fail('Invalid opening-hours weekday or closed flag');
		if (day.isClosed) {
			if (day.openTime != null || day.closeTime != null) fail('Closed days cannot contain opening times');
		} else if (
			typeof day.openTime !== 'string' ||
			typeof day.closeTime !== 'string' ||
			!TRAINER_SCHEDULE_TIME_PATTERN.test(day.openTime) ||
			!TRAINER_SCHEDULE_TIME_PATTERN.test(day.closeTime) ||
			day.openTime >= day.closeTime
		) {
			fail('Open days require increasing HH:mm opening times');
		}
		days.set(day.dayOfWeek, {
			dayOfWeek: day.dayOfWeek,
			isClosed: day.isClosed,
			openTime: day.openTime ?? null,
			closeTime: day.closeTime ?? null,
		});
	}
	return trainerScheduleWeekdays.map((day) => days.get(day)!);
}

// Shared by service writes and disconnected schema validation. Only catalog fields are returned.
export function normalizeGym(input: GymInput): GymFields {
	if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Invalid Gym input');
	if (!Object.values(GymLocation).includes(input.gymLocation)) fail('Invalid Gym location');
	if (
		!Array.isArray(input.gymImages) ||
		input.gymImages.length < 1 ||
		input.gymImages.length > GYM_MAX_IMAGES ||
		new Set(input.gymImages).size !== input.gymImages.length ||
		input.gymImages.some((image: unknown) => typeof image !== 'string' || !GYM_IMAGE_PATH.test(image))
	)
		fail('Gym requires one to five unique Gym upload paths');
	const gymPhone = input.gymPhone == null ? null : text(input.gymPhone, 'Gym phone', 1, 25);
	if (gymPhone !== null && !GYM_PHONE.test(gymPhone)) fail('Invalid Gym phone');
	return {
		gymName: text(input.gymName, 'Gym name', 3, 100),
		gymLocation: input.gymLocation,
		gymAddress: text(input.gymAddress, 'Gym address', 3, 100),
		gymDesc: input.gymDesc == null ? null : text(input.gymDesc, 'Gym description', 5, 2000),
		gymImages: [...input.gymImages],
		gymPhone,
		openingHours: normalizeGymHours(input.openingHours),
		amenities:
			input.amenities === undefined ? [] : enumArray(input.amenities, Object.values(GymAmenity), 6, 'Gym amenities'),
	};
}

export function assertGymsInquiry(input: GymsInquiry | AllGymsInquiry, admin = false): void {
	assertGymKeys(input, ['page', 'limit', 'sort', 'direction', 'search']);
	if (
		!Number.isInteger(input.page) ||
		input.page < 1 ||
		input.page > 2147483647 ||
		!Number.isInteger(input.limit) ||
		input.limit < 1 ||
		input.limit > 100
	)
		fail('Invalid Gym pagination');
	if (
		(input.sort != null && !(gymSorts as readonly string[]).includes(input.sort)) ||
		(input.direction != null && !Object.values(Direction).includes(input.direction))
	)
		fail('Invalid Gym sort');
	const search = input.search;
	assertGymKeys(search, ['text', 'locationList', 'amenities', ...(admin ? ['gymStatus'] : [])]);
	if (search.text != null && (typeof search.text !== 'string' || search.text.length > 100))
		fail('Invalid Gym search text');
	if (search.locationList != null) enumArray(search.locationList, Object.values(GymLocation), 8, 'Gym locations');
	if (search.amenities != null) enumArray(search.amenities, Object.values(GymAmenity), 6, 'Gym amenities');
	if (
		admin &&
		'gymStatus' in search &&
		search.gymStatus != null &&
		!Object.values(GymStatus).includes(search.gymStatus)
	)
		fail('Invalid Gym status');
}
