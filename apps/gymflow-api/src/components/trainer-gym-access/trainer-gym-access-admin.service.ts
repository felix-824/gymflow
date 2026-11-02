import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, PipelineStage, Types, mongo } from 'mongoose';
import { Member } from '../../libs/dto/member/member';
import { Gym } from '../../libs/dto/gym/gym';
import { TrainerGymAccess } from '../../libs/dto/trainer-gym-access/trainer-gym-access';
import {
	TrainerGymAccessAdmin,
	TrainerGymAccessesAdmin,
} from '../../libs/dto/trainer-gym-access/trainer-gym-access-admin';
import {
	TrainerGymAccessesAdminInquiry,
	TrainerGymAccessReview,
	TrainerGymAccessRevoke,
} from '../../libs/dto/trainer-gym-access/trainer-gym-access-admin.input';
import { MemberStatus, MemberType } from '../../libs/enums/member.enum';
import { GymStatus } from '../../libs/enums/gym.enum';
import { TrainerGymAccessStatus as Status } from '../../libs/enums/trainer-gym-access.enum';
import {
	assertTrainerGymAccessId,
	assertTrainerGymAccessesAdminInquiry,
	normalizeTrainerGymAccessReview,
	normalizeTrainerGymAccessRevoke,
} from '../../libs/trainer-gym-access-admin.validation';
import { shapeIntoMongoObjectId } from '../../libs/config';

const adminSummary: PipelineStage.FacetPipelineStage[] = [
	{
		$lookup: {
			from: 'members',
			localField: 'trainerId',
			foreignField: '_id',
			as: 'trainerData',
			pipeline: [
				{ $project: { _id: 1, memberNick: 1, memberFullName: 1, memberImage: 1, memberType: 1, memberStatus: 1 } },
			],
		},
	},
	{ $unwind: { path: '$trainerData', preserveNullAndEmptyArrays: true } },
	{
		$lookup: {
			from: 'gyms',
			localField: 'gymId',
			foreignField: '_id',
			as: 'gymData',
			pipeline: [
				{
					$project: {
						_id: 1,
						gymName: 1,
						gymStatus: 1,
						gymLocation: 1,
						gymAddress: 1,
						gymImage: { $ifNull: [{ $arrayElemAt: ['$gymImages', 0] }, null] },
					},
				},
			],
		},
	},
	{ $unwind: { path: '$gymData', preserveNullAndEmptyArrays: true } },
	{ $set: { trainerData: { $ifNull: ['$trainerData', null] }, gymData: { $ifNull: ['$gymData', null] } } },
	{
		$project: {
			_id: 1,
			trainerId: 1,
			gymId: 1,
			previousAccessId: 1,
			status: 1,
			relationshipType: 1,
			requestNote: 1,
			reviewedBy: 1,
			reviewedAt: 1,
			rejectionReason: 1,
			revokedBy: 1,
			revokedAt: 1,
			revocationReason: 1,
			createdAt: 1,
			updatedAt: 1,
			trainerData: 1,
			gymData: 1,
		},
	},
];

@Injectable()
export class TrainerGymAccessAdminService {
	constructor(
		@InjectModel('TrainerGymAccess') private readonly accessModel: Model<TrainerGymAccess>,
		@InjectModel('Member') private readonly memberModel: Model<Member>,
		@InjectModel('Gym') private readonly gymModel: Model<Gym>,
	) {}

	private async assertActiveAdmin(adminId: Types.ObjectId): Promise<void> {
		if (
			!(await this.memberModel
				.exists({ _id: adminId, memberType: MemberType.ADMIN, memberStatus: MemberStatus.ACTIVE })
				.exec())
		)
			throw new ForbiddenException('An active ADMIN account is required');
	}

	private async adminAccess(accessId: Types.ObjectId, session?: ClientSession): Promise<TrainerGymAccessAdmin> {
		const query = this.accessModel.aggregate<TrainerGymAccessAdmin>([{ $match: { _id: accessId } }, ...adminSummary]);
		if (session) query.session(session);
		const [access] = await query.exec();
		if (!access) throw new NotFoundException('Trainer Gym Access not found');
		return access;
	}

	public async getTrainerGymAccessesByAdmin(
		adminId: Types.ObjectId,
		input: TrainerGymAccessesAdminInquiry,
	): Promise<TrainerGymAccessesAdmin> {
		await this.assertActiveAdmin(adminId);
		assertTrainerGymAccessesAdminInquiry(input);
		const [result] = await this.accessModel
			.aggregate<TrainerGymAccessesAdmin>([
				{
					$match: {
						...(input.search.status != null ? { status: input.search.status } : {}),
						...(input.search.trainerId != null ? { trainerId: shapeIntoMongoObjectId(input.search.trainerId) } : {}),
						...(input.search.gymId != null ? { gymId: shapeIntoMongoObjectId(input.search.gymId) } : {}),
					},
				},
				{ $sort: { createdAt: -1, _id: -1 } },
				{
					$facet: {
						list: [{ $skip: (input.page - 1) * input.limit }, { $limit: input.limit }, ...adminSummary],
						metaCounter: [{ $count: 'total' }],
					},
				},
			])
			.exec();
		return { list: result?.list ?? [], metaCounter: result?.metaCounter.length ? result.metaCounter : [{ total: 0 }] };
	}

	public async getTrainerGymAccessByAdmin(adminId: Types.ObjectId, accessId: string): Promise<TrainerGymAccessAdmin> {
		await this.assertActiveAdmin(adminId);
		assertTrainerGymAccessId(accessId);
		return await this.adminAccess(shapeIntoMongoObjectId(accessId));
	}

	public async reviewTrainerGymAccess(
		adminId: Types.ObjectId,
		input: TrainerGymAccessReview,
	): Promise<TrainerGymAccessAdmin> {
		const normalized = normalizeTrainerGymAccessReview(input);
		return await this.moderateAccess(adminId, normalized.accessId, normalized.decision, normalized.rejectionReason);
	}

	public async revokeTrainerGymAccess(
		adminId: Types.ObjectId,
		input: TrainerGymAccessRevoke,
	): Promise<TrainerGymAccessAdmin> {
		const normalized = normalizeTrainerGymAccessRevoke(input);
		return await this.moderateAccess(adminId, normalized.accessId, Status.REVOKED, normalized.revocationReason);
	}

	private async moderateAccess(
		adminId: Types.ObjectId,
		id: string,
		decision: Status,
		reason?: string | null,
	): Promise<TrainerGymAccessAdmin> {
		await this.assertActiveAdmin(adminId);
		const accessId = shapeIntoMongoObjectId(id);
		// Only choose contention identities here; re-read the exact pair/state in the transaction.
		const initial = await this.accessModel.findById(accessId).select('trainerId gymId').lean().exec();
		if (!initial) throw new NotFoundException('Trainer Gym Access not found');
		await this.accessModel.init();
		try {
			return await this.accessModel.db.transaction(
				async (session) => {
					// Sorted Members -> Gym -> Access, matching submit and future booking ordering.
					const identities = [
						adminId,
						...(decision === Status.APPROVED && !initial.trainerId.equals(adminId) ? [initial.trainerId] : []),
					].sort((left, right) => left.toString().localeCompare(right.toString()));
					let trainer: Pick<Member, 'memberType' | 'memberStatus'> | null = null;
					for (const identity of identities) {
						const isAdmin = identity.equals(adminId);
						const member = await this.memberModel
							.findOneAndUpdate(
								{
									_id: identity,
									...(isAdmin ? { memberType: MemberType.ADMIN, memberStatus: MemberStatus.ACTIVE } : {}),
								},
								{ $inc: { __v: 1 } },
								{ session, new: true, timestamps: false },
							)
							.select('_id memberType memberStatus')
							.lean()
							.exec();
						if (isAdmin && !member) throw new ForbiddenException('An active ADMIN account is required');
						if (identity.equals(initial.trainerId)) trainer = member;
					}
					const current = await this.accessModel
						.findOne({ _id: accessId, trainerId: initial.trainerId, gymId: initial.gymId })
						.session(session)
						.lean()
						.exec();
					if (!current) throw new ConflictException('Access identity changed; reload before moderating');
					const revoking = decision === Status.REVOKED;
					const source = revoking ? Status.APPROVED : Status.PENDING;
					if (current.status !== source) {
						const sameActor = String(revoking ? current.revokedBy : current.reviewedBy) === String(adminId);
						const sameReason = revoking
							? current.revocationReason === reason
							: decision === Status.REJECTED
								? current.rejectionReason === reason
								: current.rejectionReason == null;
						const validReview = current.reviewedBy && current.reviewedAt;
						const validLifecycle = revoking
							? current.revokedAt && current.rejectionReason == null
							: current.revokedBy == null && current.revokedAt == null && current.revocationReason == null;
						if (current.status !== decision || !sameActor || !sameReason || !validReview || !validLifecycle)
							throw new ConflictException('Access already has a different or inconsistent decision');
						return await this.adminAccess(accessId, session);
					}
					if (revoking && (!current.reviewedBy || !current.reviewedAt || current.rejectionReason != null))
						throw new ConflictException('Approved access audit state is inconsistent');
					if (
						current.revokedBy ||
						current.revokedAt ||
						current.revocationReason != null ||
						(!revoking && (current.reviewedBy || current.reviewedAt || current.rejectionReason != null))
					)
						throw new ConflictException('Access audit state is inconsistent');
					if (decision === Status.APPROVED) {
						if (!trainer || trainer.memberType !== MemberType.TRAINER || trainer.memberStatus !== MemberStatus.ACTIVE)
							throw new ForbiddenException('An active TRAINER account is required for approval');
						const gym = await this.gymModel
							.findOneAndUpdate(
								{ _id: initial.gymId, gymStatus: GymStatus.ACTIVE },
								{ $inc: { __v: 1 } },
								{ session, new: true, timestamps: false },
							)
							.select('_id')
							.lean()
							.exec();
						if (!gym) throw new ConflictException('An ACTIVE Gym is required for approval');
						if (
							await this.accessModel
								.exists({
									_id: { $ne: accessId },
									trainerId: initial.trainerId,
									gymId: initial.gymId,
									status: { $in: [Status.PENDING, Status.APPROVED] },
								})
								.session(session)
								.exec()
						)
							throw new ConflictException('Another operational access exists');
					}
					const changed = await this.accessModel
						.findOneAndUpdate(
							{ _id: accessId, trainerId: initial.trainerId, gymId: initial.gymId, status: source },
							{
								$set: revoking
									? { status: decision, revokedBy: adminId, revokedAt: new Date(), revocationReason: reason }
									: {
											status: decision,
											reviewedBy: adminId,
											reviewedAt: new Date(),
											rejectionReason: decision === Status.REJECTED ? reason : null,
										},
								$inc: { __v: 1 },
							},
							{ session, new: true, runValidators: true },
						)
						.select('_id')
						.lean()
						.exec();
					if (!changed) throw new ConflictException('Access changed; reload before moderating');
					return await this.adminAccess(accessId, session);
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
}
