import { Schema } from 'mongoose';
import { GymAmenity, GymLocation, GymStatus, GYM_IMAGE_PATH, GYM_MAX_IMAGES } from '../libs/enums/gym.enum';
import { TrainerScheduleDayOfWeek } from '../libs/enums/trainer-schedule.enum';
import { normalizeGym } from '../libs/gym.validation';

const OpeningHoursSchema = new Schema(
	{
		dayOfWeek: { type: String, enum: TrainerScheduleDayOfWeek, required: true },
		isClosed: { type: Boolean, required: true },
		openTime: { type: String, default: null },
		closeTime: { type: String, default: null },
	},
	{ _id: false },
);

const GymSchema = new Schema(
	{
		gymName: { type: String, required: true, trim: true, minlength: 3, maxlength: 100 },
		gymStatus: { type: String, enum: GymStatus, required: true, default: GymStatus.PAUSED },
		gymLocation: { type: String, enum: GymLocation, required: true },
		gymAddress: { type: String, required: true, trim: true, minlength: 3, maxlength: 100 },
		gymDesc: { type: String, trim: true, default: null, minlength: 5, maxlength: 2000 },
		gymImages: {
			type: [String],
			required: true,
			default: undefined,
			validate: (images: string[]) =>
				images.length >= 1 &&
				images.length <= GYM_MAX_IMAGES &&
				new Set(images).size === images.length &&
				images.every((image) => GYM_IMAGE_PATH.test(image)),
		},
		gymPhone: { type: String, trim: true, default: null, maxlength: 25 },
		openingHours: { type: [OpeningHoursSchema], default: null },
		amenities: { type: [{ type: String, enum: GymAmenity }], required: true, default: [] },
		gymRevision: { type: Number, required: true, default: 0, min: 0, max: 2147483647, validate: Number.isInteger },
		deletedAt: { type: Date, default: null },
	},
	{ timestamps: true, collection: 'gyms' },
);

GymSchema.pre('validate', function () {
	this.set(normalizeGym(this.toObject()));
});
GymSchema.index({ gymStatus: 1, createdAt: -1, _id: -1 });
export default GymSchema;
