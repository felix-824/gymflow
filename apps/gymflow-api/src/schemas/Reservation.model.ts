import { Schema } from 'mongoose';
import { ReservationStatus, RESERVATION_DATE_PATTERN, RESERVATION_TIME_PATTERN } from '../libs/enums/reservation.enum';
import { assertReservation } from '../libs/reservation.validation';
import { ProgramLocation } from '../libs/enums/program.enum';

const VenueSnapshotSchema = new Schema(
	{
		gymId: { type: Schema.Types.ObjectId, ref: 'Gym', default: null, immutable: true },
		gymName: { type: String, default: null, minlength: 3, maxlength: 100, immutable: true },
		programLocation: { type: String, enum: ProgramLocation, required: true, immutable: true },
		programAddress: { type: String, required: true, minlength: 3, maxlength: 100, immutable: true },
	},
	{ _id: false },
);

const ReservationSchema = new Schema(
	{
		reservationDate: { type: String, required: true, minlength: 10, maxlength: 10, match: RESERVATION_DATE_PATTERN },
		startTime: { type: String, required: true, minlength: 5, maxlength: 5, match: RESERVATION_TIME_PATTERN },
		endTime: { type: String, required: true, minlength: 5, maxlength: 5, match: RESERVATION_TIME_PATTERN },
		reservationStatus: { type: String, enum: ReservationStatus, default: ReservationStatus.PENDING, required: true },
		specialRequest: { type: String },
		memberId: { type: Schema.Types.ObjectId, required: true, ref: 'Member' },
		trainerId: { type: Schema.Types.ObjectId, required: true, ref: 'Member' },
		programId: { type: Schema.Types.ObjectId, required: true, ref: 'Program' },
		venueSnapshot: { type: VenueSnapshotSchema, default: null, immutable: true },
	},
	{ timestamps: true, collection: 'reservations' },
);
ReservationSchema.pre('validate', function () {
	assertReservation(this.toObject());
});
ReservationSchema.index({ memberId: 1, reservationDate: 1 });
ReservationSchema.index({ trainerId: 1, reservationDate: 1 });
ReservationSchema.index({ programId: 1, reservationDate: 1, startTime: 1 });
export default ReservationSchema;
