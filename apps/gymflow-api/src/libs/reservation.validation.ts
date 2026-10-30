import { BadRequestException } from '@nestjs/common';
import { RESERVATION_DATE_PATTERN, RESERVATION_TIME_PATTERN } from './enums/reservation.enum';
import { ProgramLocation } from './enums/program.enum';
import { Types } from 'mongoose';
import type { ReservationVenueSnapshot } from './dto/reservation/reservation';

interface ReservationValues {
	reservationDate?: unknown;
	startTime?: unknown;
	endTime?: unknown;
	specialRequest?: unknown;
	venueSnapshot?: unknown;
}

export function assertReservationVenueSnapshot(input: unknown): void {
	// Legacy documents intentionally remain valid without a provable historical venue.
	if (input == null) return;
	if (typeof input !== 'object' || Array.isArray(input))
		throw new BadRequestException('Invalid Reservation venue snapshot');
	const value = input as Partial<ReservationVenueSnapshot>;
	if (
		!Object.values(ProgramLocation).includes(value.programLocation as ProgramLocation) ||
		value.programLocation === ProgramLocation.ONLINE ||
		typeof value.programAddress !== 'string' ||
		value.programAddress.trim().length < 3 ||
		value.programAddress.length > 100
	)
		throw new BadRequestException('Reservation venue requires a physical Program location and address');
	if (!(
		(value.gymId === null && value.gymName === null) ||
		(value.gymId instanceof Types.ObjectId &&
			typeof value.gymName === 'string' &&
			value.gymName.trim().length >= 3 &&
			value.gymName.length <= 100)
	))
		throw new BadRequestException('Reservation Gym venue requires both a Gym ID and name, or neither');
}

export function isReservationDate(value: unknown): boolean {
	if (typeof value !== 'string' || value.length !== 10 || !RESERVATION_DATE_PATTERN.test(value)) return false;
	const [year, month, day] = value.split('-').map(Number);
	if (year < 1 || month < 1 || month > 12) return false;
	const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
	const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
	return day >= 1 && day <= daysInMonth[month - 1];
}

export function assertReservation(input: ReservationValues): void {
	if (!input || !isReservationDate(input.reservationDate))
		throw new BadRequestException('Reservation date must be a real calendar date in YYYY-MM-DD');
	if (
		typeof input.startTime !== 'string' ||
		input.startTime.length !== 5 ||
		!RESERVATION_TIME_PATTERN.test(input.startTime) ||
		typeof input.endTime !== 'string' ||
		input.endTime.length !== 5 ||
		!RESERVATION_TIME_PATTERN.test(input.endTime)
	)
		throw new BadRequestException('Reservation times must use strict 24-hour HH:mm');
	if (input.startTime >= input.endTime) throw new BadRequestException('Reservation startTime must be before endTime');
	if (input.specialRequest != null && typeof input.specialRequest !== 'string')
		throw new BadRequestException('Reservation specialRequest must be a string');
	assertReservationVenueSnapshot(input.venueSnapshot);
}
