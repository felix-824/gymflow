import { Schema } from 'mongoose';
import { TrainerGymAccessStatus, TrainerGymRelationshipType } from '../libs/enums/trainer-gym-access.enum';

const TrainerGymAccessSchema = new Schema(
	{
		trainerId: { type: Schema.Types.ObjectId, required: true, ref: 'Member', immutable: true },
		gymId: { type: Schema.Types.ObjectId, required: true, ref: 'Gym', immutable: true },
		previousAccessId: { type: Schema.Types.ObjectId, ref: 'TrainerGymAccess', default: null, immutable: true },
		status: { type: String, enum: TrainerGymAccessStatus, required: true, default: TrainerGymAccessStatus.PENDING },
		relationshipType: { type: String, enum: TrainerGymRelationshipType, required: true, immutable: true },
		requestNote: { type: String, required: true, trim: true, minlength: 10, maxlength: 1000, immutable: true },
		reviewedBy: { type: Schema.Types.ObjectId, ref: 'Member', default: null },
		reviewedAt: { type: Date, default: null },
		rejectionReason: { type: String, default: null, maxlength: 1000 },
		revokedBy: { type: Schema.Types.ObjectId, ref: 'Member', default: null },
		revokedAt: { type: Date, default: null },
		revocationReason: { type: String, default: null, maxlength: 1000 },
	},
	{ timestamps: true, collection: 'trainerGymAccesses' },
);

TrainerGymAccessSchema.index(
	{ trainerId: 1, gymId: 1 },
	{
		unique: true,
		partialFilterExpression: { status: { $in: [TrainerGymAccessStatus.PENDING, TrainerGymAccessStatus.APPROVED] } },
	},
);
TrainerGymAccessSchema.index({ trainerId: 1, createdAt: -1, _id: -1 });
TrainerGymAccessSchema.index({ trainerId: 1, gymId: 1, createdAt: -1, _id: -1 });
TrainerGymAccessSchema.index({ status: 1, createdAt: -1, _id: -1 });
export default TrainerGymAccessSchema;
