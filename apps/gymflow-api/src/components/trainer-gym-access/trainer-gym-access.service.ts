import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, PipelineStage, Types, mongo } from 'mongoose';
import { Member } from '../../libs/dto/member/member';
import { Gym, Gyms } from '../../libs/dto/gym/gym';
import { MyTrainerGymAccesses, TrainerGymAccess } from '../../libs/dto/trainer-gym-access/trainer-gym-access';
import {
	MyTrainerGymAccessesInquiry,
	TrainerApprovedGymsInquiry,
	TrainerGymAccessInput,
} from '../../libs/dto/trainer-gym-access/trainer-gym-access.input';
import { MemberStatus, MemberType } from '../../libs/enums/member.enum';
import { GymStatus } from '../../libs/enums/gym.enum';
import { TrainerGymAccessStatus } from '../../libs/enums/trainer-gym-access.enum';
import {
	assertMyTrainerGymAccessesInquiry,
	assertTrainerApprovedGymsInquiry,
	normalizeTrainerGymAccessInput,
} from '../../libs/trainer-gym-access.validation';
import { escapeRegex, shapeIntoMongoObjectId } from '../../libs/config';
import { publicGymProjection } from '../../libs/gym.aggregation';

const ownerProjection = {
	_id: 1,
	trainerId: 1,
	gymId: 1,
	previousAccessId: 1,
	status: 1,
	relationshipType: 1,
	requestNote: 1,
	rejectionReason: 1,
	revocationReason: 1,
	reviewedAt: 1,
	revokedAt: 1,
	createdAt: 1,
	updatedAt: 1,
	gymData: 1,
};
const ownerSummary: PipelineStage.FacetPipelineStage[] = [
	{
		$lookup: {
			from: 'gyms',
			localField: 'gymId',
			foreignField: '_id',
			as: 'gymData',
			pipeline: [{ $match: { gymStatus: GymStatus.ACTIVE } }, { $project: { _id: 1, gymName: 1 } }],
		},
	},
	{ $unwind: { path: '$gymData', preserveNullAndEmptyArrays: true } },
	{ $set: { gymData: { $ifNull: ['$gymData', null] } } },
	{ $project: ownerProjection },
];

@Injectable()
export class TrainerGymAccessService {
	constructor(
		@InjectModel('TrainerGymAccess') private readonly accessModel: Model<TrainerGymAccess>,
		@InjectModel('Member') private readonly memberModel: Model<Member>,
		@InjectModel('Gym') private readonly gymModel: Model<Gym>,
	) {}

	private async assertActiveTrainer(trainerId: Types.ObjectId): Promise<void> {
		if (
			!(await this.memberModel
				.exists({ _id: trainerId, memberType: MemberType.TRAINER, memberStatus: MemberStatus.ACTIVE })
				.exec())
		)
			throw new ForbiddenException('An active TRAINER account is required');
	}

	public async submitTrainerGymAccess(
		trainerId: Types.ObjectId,
		input: TrainerGymAccessInput,
	): Promise<TrainerGymAccess> {
		const normalized = normalizeTrainerGymAccessInput(input);
		const gymId = shapeIntoMongoObjectId(normalized.gymId);
		await this.accessModel.init();
		try {
			return await this.accessModel.db.transaction(
				async (session) => {
					const trainer = await this.memberModel
						.findOneAndUpdate(
							{ _id: trainerId, memberType: MemberType.TRAINER, memberStatus: MemberStatus.ACTIVE },
							{ $inc: { __v: 1 } },
							{ session, new: true, timestamps: false },
						)
						.select('_id')
						.lean()
						.exec();
					if (!trainer) throw new ForbiddenException('An active TRAINER account is required');
					const gym = await this.gymModel
						.findOneAndUpdate(
							{ _id: gymId, gymStatus: GymStatus.ACTIVE },
							{ $inc: { __v: 1 } },
							{ session, new: true, timestamps: false },
						)
						.select('_id')
						.lean()
						.exec();
					if (!gym) throw new NotFoundException('An ACTIVE Gym is required');
					const pair = { trainerId, gymId };
					const operational = await this.accessModel
						.findOne({
							...pair,
							status: { $in: [TrainerGymAccessStatus.PENDING, TrainerGymAccessStatus.APPROVED] },
						})
						.session(session)
						.lean()
						.exec();
					if (operational) throw new ConflictException('A pending or approved access request already exists');
					const latest = await this.accessModel
						.findOne(pair)
						.sort({ createdAt: -1, _id: -1 })
						.session(session)
						.lean()
						.exec();
					if (
						latest
							? ![TrainerGymAccessStatus.REJECTED, TrainerGymAccessStatus.REVOKED].includes(latest.status) ||
								String(latest._id) !== normalized.previousAccessId
							: normalized.previousAccessId != null
					)
						throw new ConflictException('Access history changed; reload before submitting');
					const [access] = await this.accessModel.create(
						[
							{
								...pair,
								status: TrainerGymAccessStatus.PENDING,
								relationshipType: normalized.relationshipType,
								requestNote: normalized.requestNote,
								previousAccessId: latest?._id ?? null,
							},
						],
						{ session },
					);
					const [result] = await this.accessModel
						.aggregate<TrainerGymAccess>([{ $match: { _id: access._id, trainerId } }, ...ownerSummary])
						.session(session)
						.exec();
					return result;
				},
				{ readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
			);
		} catch (error: unknown) {
			if (
				error instanceof mongo.MongoServerError &&
				(error.code === 11000 || error.hasErrorLabel('TransientTransactionError'))
			)
				throw new ConflictException('Access changed concurrently; reload before retrying');
			throw error;
		}
	}

	public async getMyTrainerGymAccesses(
		trainerId: Types.ObjectId,
		input: MyTrainerGymAccessesInquiry,
	): Promise<MyTrainerGymAccesses> {
		assertMyTrainerGymAccessesInquiry(input);
		await this.assertActiveTrainer(trainerId);
		const [result] = await this.accessModel
			.aggregate<MyTrainerGymAccesses>([
				{
					$match: {
						trainerId,
						...(input.search.status != null ? { status: input.search.status } : {}),
						...(input.search.gymId != null ? { gymId: shapeIntoMongoObjectId(input.search.gymId) } : {}),
					},
				},
				{ $sort: { createdAt: -1, _id: -1 } },
				{
					$facet: {
						list: [{ $skip: (input.page - 1) * input.limit }, { $limit: input.limit }, ...ownerSummary],
						metaCounter: [{ $count: 'total' }],
					},
				},
			])
			.exec();
		return { list: result?.list ?? [], metaCounter: result?.metaCounter.length ? result.metaCounter : [{ total: 0 }] };
	}

	public async getMyApprovedGyms(trainerId: Types.ObjectId, input: TrainerApprovedGymsInquiry): Promise<Gyms> {
		assertTrainerApprovedGymsInquiry(input);
		await this.assertActiveTrainer(trainerId);
		const text = input.search.text?.trim();
		const [result] = await this.accessModel
			.aggregate<Gyms>([
				{ $match: { trainerId, status: TrainerGymAccessStatus.APPROVED } },
				{
					$lookup: {
						from: 'gyms',
						localField: 'gymId',
						foreignField: '_id',
						as: 'gymData',
						pipeline: [
							{
								$match: {
									gymStatus: GymStatus.ACTIVE,
									...(text ? { gymName: { $regex: escapeRegex(text), $options: 'i' } } : {}),
								},
							},
							{ $project: publicGymProjection },
						],
					},
				},
				{ $unwind: '$gymData' },
				{ $replaceRoot: { newRoot: '$gymData' } },
				{ $sort: { createdAt: -1, _id: -1 } },
				{
					$facet: {
						list: [{ $skip: (input.page - 1) * input.limit }, { $limit: input.limit }],
						metaCounter: [{ $count: 'total' }],
					},
				},
			])
			.exec();
		return { list: result?.list ?? [], metaCounter: result?.metaCounter.length ? result.metaCounter : [{ total: 0 }] };
	}
}
