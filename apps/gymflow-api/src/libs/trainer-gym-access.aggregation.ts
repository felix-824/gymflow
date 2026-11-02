import { PipelineStage } from 'mongoose';
import { TrainerGymAccessStatus } from './enums/trainer-gym-access.enum';

// Program-root lookup. Status and both equality keys match only the current approved pair.
export function approvedProgramAccessLookup(): PipelineStage.Lookup {
	return {
		$lookup: {
			from: 'trainerGymAccesses',
			let: { accessTrainerId: '$memberId', accessGymId: '$gymId' },
			pipeline: [
				{
					$match: {
						status: TrainerGymAccessStatus.APPROVED,
						$expr: { $and: [{ $eq: ['$trainerId', '$$accessTrainerId'] }, { $eq: ['$gymId', '$$accessGymId'] }] },
					},
				},
				{ $limit: 1 },
				{ $project: { _id: 1 } },
			],
			as: '_approvedGymAccess',
		},
	};
}
