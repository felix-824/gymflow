import { PipelineStage, Types } from 'mongoose';
import { GymStatus } from './enums/gym.enum';
import { ProgramStatus } from './enums/program.enum';
import { approvedProgramAccessLookup } from './trainer-gym-access.aggregation';

export const publicGymProjection = {
	_id: 1,
	gymName: 1,
	gymLocation: 1,
	gymAddress: 1,
	gymDesc: 1,
	gymImages: 1,
	gymPhone: 1,
	openingHours: 1,
	amenities: 1,
	createdAt: 1,
	updatedAt: 1,
};

// Keep the stored relation in management results, even when public venue data is unavailable.
export function programGymStages(
	publicOnly: boolean,
): (PipelineStage.Lookup | PipelineStage.Unwind | PipelineStage.Match | PipelineStage.Set | PipelineStage.Unset)[] {
	return [
		{
			$lookup: {
				from: 'gyms',
				let: { venueId: '$gymId' },
				as: 'gymData',
				pipeline: [
					{
						$match: {
							gymStatus: GymStatus.ACTIVE,
							$expr: { $and: [{ $eq: [{ $type: '$$venueId' }, 'objectId'] }, { $eq: ['$_id', '$$venueId'] }] },
						},
					},
					{ $project: publicGymProjection },
				],
			},
		},
		{ $unwind: { path: '$gymData', preserveNullAndEmptyArrays: true } },
		...(publicOnly
			? [
					approvedProgramAccessLookup(),
					{
						$match: {
							$or: [
								{ $expr: { $in: [{ $type: '$gymId' }, ['missing', 'null']] } },
								{ 'gymData._id': { $exists: true }, '_approvedGymAccess.0': { $exists: true } },
							],
						},
					},
					{ $unset: '_approvedGymAccess' },
				]
			: []),
		{ $set: { gymData: { $ifNull: ['$gymData', null] } } },
	];
}

// Member-root existence lookup gives unique Trainers before pagination/counting.
export function trainerGymStages(gymId: Types.ObjectId): PipelineStage[] {
	return [
		{
			$lookup: {
				from: 'programs',
				let: { trainerId: '$_id' },
				pipeline: [
					{ $match: { gymId, programStatus: ProgramStatus.ACTIVE, $expr: { $eq: ['$memberId', '$$trainerId'] } } },
					...programGymStages(true),
					{ $limit: 1 },
					{ $project: { _id: 1 } },
				],
				as: 'gymPrograms',
			},
		},
		{ $match: { 'gymPrograms.0': { $exists: true } } },
		{ $unset: 'gymPrograms' },
	];
}
