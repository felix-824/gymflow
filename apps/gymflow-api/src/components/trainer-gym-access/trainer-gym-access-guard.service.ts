import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { TrainerGymAccess } from '../../libs/dto/trainer-gym-access/trainer-gym-access';
import { TrainerGymAccessStatus } from '../../libs/enums/trainer-gym-access.enum';

@Injectable()
export class TrainerGymAccessGuardService {
	constructor(@InjectModel('TrainerGymAccess') private readonly accessModel: Model<TrainerGymAccess>) {}

	// Use the caller's transaction and the same record written by Admin revocation.
	async fenceApprovedAccess(trainerId: Types.ObjectId, gymId: Types.ObjectId, session: ClientSession): Promise<void> {
		if (!session?.inTransaction()) throw new Error('An active transaction is required for Gym access authorization');
		const access = await this.accessModel
			.findOneAndUpdate(
				{ trainerId, gymId, status: TrainerGymAccessStatus.APPROVED },
				{ $inc: { __v: 1 } },
				{ session, new: true, timestamps: false },
			)
			.select('_id')
			.lean()
			.exec();
		if (!access) throw new ForbiddenException('Program owner is not authorized to use this Gym');
	}
}
