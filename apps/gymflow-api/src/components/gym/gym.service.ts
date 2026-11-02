import {
	BadRequestException,
	ConflictException,
	ForbiddenException,
	Injectable,
	NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types, mongo } from 'mongoose';
import { lstat } from 'node:fs/promises';
import * as path from 'node:path';
import { AdminGym, AdminGyms, Gym, Gyms } from '../../libs/dto/gym/gym';
import { AllGymsInquiry, GymInput, GymsInquiry } from '../../libs/dto/gym/gym.input';
import { GymUpdate } from '../../libs/dto/gym/gym.update';
import { Member } from '../../libs/dto/member/member';
import { MemberStatus, MemberType } from '../../libs/enums/member.enum';
import { GymStatus } from '../../libs/enums/gym.enum';
import { Direction } from '../../libs/enums/common.enum';
import { escapeRegex, shapeIntoMongoObjectId } from '../../libs/config';
import { assertGymKeys, assertGymsInquiry, gymEditableFields, normalizeGym } from '../../libs/gym.validation';
import { uploadRoot } from '../../libs/upload-storage';
import { publicGymProjection as publicProjection } from '../../libs/gym.aggregation';
import { Program } from '../../libs/dto/program/program';
import { TrainerGymAccessGuardService } from '../trainer-gym-access/trainer-gym-access-guard.service';

type GymRecord = AdminGym & { __v: number };
const adminProjection = { ...publicProjection, gymStatus: 1, gymRevision: 1, deletedAt: 1 };

@Injectable()
export class GymService {
	constructor(
		@InjectModel('Gym') private readonly gymModel: Model<GymRecord>,
		@InjectModel('Member') private readonly memberModel: Model<Member>,
		@InjectModel('Program') private readonly programModel: Model<Program>,
		private readonly accessGuard: TrainerGymAccessGuardService,
	) {}

	// Call only inside the parent mutation transaction. Real writes serialize relation changes,
	// bookings and Gym edits. Lock both old/new venues in stable order when moving a Program.
	async fenceProgramVenue(
		program: Pick<Program, 'memberId' | 'programLocation' | 'programAddress'> & {
			gymId?: string | Types.ObjectId | null;
		},
		session: ClientSession,
		previousGymId?: Types.ObjectId | null,
	): Promise<AdminGym | null> {
		const nextId = program.gymId == null ? null : shapeIntoMongoObjectId(program.gymId);
		const ids = [...new Set([previousGymId?.toString(), nextId?.toString()].filter((id): id is string => !!id))].sort();
		let venue: AdminGym | null = null;
		for (const id of ids) {
			const gym = await this.gymModel
				.findOneAndUpdate(
					{ _id: new Types.ObjectId(id) },
					{ $inc: { __v: 1 } },
					{ session, new: true, timestamps: false },
				)
				.lean()
				.exec();
			if (id === nextId?.toString()) {
				if (!gym || gym.gymStatus !== GymStatus.ACTIVE) throw new BadRequestException('An ACTIVE Gym is required');
				if (
					String(program.programLocation) !== String(gym.gymLocation) ||
					program.programAddress?.trim() !== gym.gymAddress.trim()
				)
					throw new BadRequestException('Program location and address must match the Gym');
				venue = gym;
			}
		}
		if (nextId) await this.accessGuard.fenceApprovedAccess(program.memberId, nextId, session);
		return venue;
	}

	private async requireAdmin(memberId: Types.ObjectId, session?: ClientSession): Promise<void> {
		const match = { _id: memberId, memberType: MemberType.ADMIN, memberStatus: MemberStatus.ACTIVE };
		// The existing admin-review pattern fences concurrent account changes on writes.
		const member = session
			? await this.memberModel
					.findOneAndUpdate(match, { $inc: { __v: 1 } }, { session, new: true, timestamps: false })
					.select('_id')
					.lean()
					.exec()
			: await this.memberModel.exists(match).exec();
		if (!member) throw new ForbiddenException('An active ADMIN account is required');
	}

	private async checkImages(images: string[]): Promise<void> {
		const root = uploadRoot();
		for (const image of images) {
			try {
				if (!(await lstat(path.join(root, 'gym', path.posix.basename(image)))).isFile()) throw new Error();
			} catch {
				throw new BadRequestException('Gym image must reference an existing Gym upload');
			}
		}
	}

	async createGym(memberId: Types.ObjectId, input: GymInput): Promise<AdminGym> {
		await this.requireAdmin(memberId);
		assertGymKeys(input, gymEditableFields);
		const fields = normalizeGym(input);
		await this.checkImages(fields.gymImages);
		return await this.gymModel.db.transaction(async (session) => {
			await this.requireAdmin(memberId, session);
			const [gym] = await this.gymModel.create(
				[{ ...fields, gymStatus: GymStatus.PAUSED, gymRevision: 0, deletedAt: null }],
				{ session },
			);
			return (await this.gymModel.findById(gym._id).select(adminProjection).session(session).lean().exec())!;
		});
	}

	async getGym(gymId: string): Promise<Gym> {
		const gym = await this.gymModel
			.findOne({ _id: shapeIntoMongoObjectId(gymId), gymStatus: GymStatus.ACTIVE })
			.select(publicProjection)
			.lean()
			.exec();
		if (!gym) throw new NotFoundException('Gym not found');
		return gym;
	}

	async getGymByAdmin(memberId: Types.ObjectId, gymId: string): Promise<AdminGym> {
		await this.requireAdmin(memberId);
		const gym = await this.gymModel.findById(shapeIntoMongoObjectId(gymId)).select(adminProjection).lean().exec();
		if (!gym) throw new NotFoundException('Gym not found');
		return gym;
	}

	async getGyms(input: GymsInquiry): Promise<Gyms> {
		return this.list(input, false);
	}

	async getAllGymsByAdmin(memberId: Types.ObjectId, input: AllGymsInquiry): Promise<AdminGyms> {
		await this.requireAdmin(memberId);
		return this.list(input, true);
	}

	private async list(input: GymsInquiry | AllGymsInquiry, admin: boolean): Promise<AdminGyms> {
		assertGymsInquiry(input, admin);
		const search = input.search;
		const match: Record<string, unknown> = admin ? {} : { gymStatus: GymStatus.ACTIVE };
		if (admin && 'gymStatus' in search && search.gymStatus != null) match.gymStatus = search.gymStatus;
		if (search.text?.trim()) match.gymName = { $regex: escapeRegex(search.text.trim()), $options: 'i' };
		if (search.locationList?.length) match.gymLocation = { $in: search.locationList };
		if (search.amenities?.length) match.amenities = { $all: search.amenities };
		const direction = input.direction ?? Direction.DESC;
		const [result] = await this.gymModel
			.aggregate<AdminGyms>([
				{ $match: match },
				{ $sort: { [input.sort ?? 'createdAt']: direction, _id: direction } },
				{
					$facet: {
						list: [
							{ $skip: (input.page - 1) * input.limit },
							{ $limit: input.limit },
							{ $project: admin ? adminProjection : publicProjection },
						],
						metaCounter: [{ $count: 'total' }],
					},
				},
			])
			.exec();
		return { list: result?.list ?? [], metaCounter: result?.metaCounter.length ? result.metaCounter : [{ total: 0 }] };
	}

	async updateGymByAdmin(memberId: Types.ObjectId, input: GymUpdate): Promise<AdminGym> {
		await this.requireAdmin(memberId);
		assertGymKeys(input, [...gymEditableFields, '_id', 'expectedRevision', 'gymStatus']);
		const gymId = shapeIntoMongoObjectId(input._id);
		if (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 0 || input.expectedRevision >= 2147483647)
			throw new BadRequestException('A valid expected Gym revision is required');
		try {
			return await this.gymModel.db.transaction(async (session) => {
				await this.requireAdmin(memberId, session);
				const current = await this.gymModel
					.findOneAndUpdate({ _id: gymId }, { $inc: { __v: 1 } }, { session, new: true, timestamps: false })
					.lean()
					.exec();
				if (!current || current.gymStatus === GymStatus.DELETE) throw new NotFoundException('Editable Gym not found');
				if (current.gymRevision !== input.expectedRevision)
					throw new ConflictException({
						message: 'Gym has changed. Refresh and review the latest data.',
						reason: 'GYM_REVISION_CONFLICT',
					});
				const status = input.gymStatus === undefined ? current.gymStatus : input.gymStatus;
				if (!Object.values(GymStatus).includes(status)) throw new BadRequestException('Invalid Gym status');
				const changes = Object.fromEntries(
					gymEditableFields.filter((key) => input[key] !== undefined).map((key) => [key, input[key]]),
				);
				const fields = normalizeGym({ ...current, ...changes });
				if (fields.gymLocation !== current.gymLocation || fields.gymAddress !== current.gymAddress) {
					const referenced = await this.programModel.exists({ gymId }).session(session).exec();
					if (referenced)
						throw new BadRequestException('Gym location and address cannot change while any Program references it');
				}
				if (input.gymImages !== undefined) await this.checkImages(fields.gymImages);
				// Accepted no-op saves also advance the business revision, matching Program updates.
				const updated = await this.gymModel
					.findOneAndUpdate(
						{ _id: gymId, gymStatus: current.gymStatus, gymRevision: input.expectedRevision, __v: current.__v },
						{
							$set: { ...fields, gymStatus: status, ...(status === GymStatus.DELETE ? { deletedAt: new Date() } : {}) },
							$inc: { gymRevision: 1 },
						},
						{ session, new: true, runValidators: true },
					)
					.select(adminProjection)
					.lean()
					.exec();
				if (!updated) throw new ConflictException('Gym is busy. Review the latest data before saving again.');
				return updated;
			});
		} catch (error: unknown) {
			if (error instanceof mongo.MongoServerError && error.hasErrorLabel('TransientTransactionError'))
				throw new ConflictException('Gym is busy. Review the latest data before saving again.');
			throw error;
		}
	}
}
