import { Field, ObjectType } from '@nestjs/graphql';
import { Types } from 'mongoose';
type ObjectId = Types.ObjectId;
import { ReservationStatus, RESERVATION_TIMEZONE } from '../../enums/reservation.enum';
import { ProgramLocation } from '../../enums/program.enum';

@ObjectType({ description: 'Immutable booking-time venue; null on reservations predating venue snapshots.' })
export class ReservationVenueSnapshot {
	@Field(() => String, { nullable: true }) readonly gymId: ObjectId | null;
	@Field(() => String, { nullable: true }) readonly gymName: string | null;
	@Field(() => ProgramLocation) readonly programLocation: ProgramLocation;
	@Field(() => String) readonly programAddress: string;
}

@ObjectType({ description: 'Reservation date and times in ' + RESERVATION_TIMEZONE })
export class Reservation {
	@Field(() => String) _id: ObjectId;
	@Field(() => String) reservationDate: string;
	@Field(() => String) startTime: string;
	@Field(() => String) endTime: string;
	@Field(() => ReservationStatus) reservationStatus: ReservationStatus;
	@Field(() => String, { nullable: true }) specialRequest?: string | null;
	@Field(() => String) memberId: ObjectId;
	@Field(() => String) trainerId: ObjectId;
	@Field(() => String) programId: ObjectId;
	@Field(() => ReservationVenueSnapshot, { nullable: true }) readonly venueSnapshot?: ReservationVenueSnapshot | null;
	@Field(() => Date) createdAt: Date;
	@Field(() => Date) updatedAt: Date;
}
