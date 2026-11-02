import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Types } from 'mongoose';
import { Roles } from '../auth/decorators/roles.decorator';
import { AuthMember } from '../auth/decorators/authMember.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { MemberType } from '../../libs/enums/member.enum';
import { Gyms } from '../../libs/dto/gym/gym';
import { MyTrainerGymAccesses, TrainerGymAccess } from '../../libs/dto/trainer-gym-access/trainer-gym-access';
import {
	MyTrainerGymAccessesInquiry,
	TrainerApprovedGymsInquiry,
	TrainerGymAccessInput,
} from '../../libs/dto/trainer-gym-access/trainer-gym-access.input';
import { TrainerGymAccessService } from './trainer-gym-access.service';
import { TrainerGymAccessAdminService } from './trainer-gym-access-admin.service';
import {
	TrainerGymAccessAdmin,
	TrainerGymAccessesAdmin,
} from '../../libs/dto/trainer-gym-access/trainer-gym-access-admin';
import {
	TrainerGymAccessesAdminInquiry,
	TrainerGymAccessReview,
	TrainerGymAccessRevoke,
} from '../../libs/dto/trainer-gym-access/trainer-gym-access-admin.input';

@Resolver()
export class TrainerGymAccessResolver {
	constructor(
		private readonly accessService: TrainerGymAccessService,
		private readonly adminService: TrainerGymAccessAdminService,
	) {}

	@Roles(MemberType.ADMIN)
	@UseGuards(RolesGuard)
	@Query(() => TrainerGymAccessesAdmin)
	async getTrainerGymAccessesByAdmin(
		@AuthMember('_id') adminId: Types.ObjectId,
		@Args('input') input: TrainerGymAccessesAdminInquiry,
	): Promise<TrainerGymAccessesAdmin> {
		return await this.adminService.getTrainerGymAccessesByAdmin(adminId, input);
	}

	@Roles(MemberType.ADMIN)
	@UseGuards(RolesGuard)
	@Query(() => TrainerGymAccessAdmin)
	async getTrainerGymAccessByAdmin(
		@AuthMember('_id') adminId: Types.ObjectId,
		@Args('accessId') accessId: string,
	): Promise<TrainerGymAccessAdmin> {
		return await this.adminService.getTrainerGymAccessByAdmin(adminId, accessId);
	}

	@Roles(MemberType.ADMIN)
	@UseGuards(RolesGuard)
	@Mutation(() => TrainerGymAccessAdmin)
	async reviewTrainerGymAccess(
		@AuthMember('_id') adminId: Types.ObjectId,
		@Args('input') input: TrainerGymAccessReview,
	): Promise<TrainerGymAccessAdmin> {
		return await this.adminService.reviewTrainerGymAccess(adminId, input);
	}

	@Roles(MemberType.ADMIN)
	@UseGuards(RolesGuard)
	@Mutation(() => TrainerGymAccessAdmin)
	async revokeTrainerGymAccess(
		@AuthMember('_id') adminId: Types.ObjectId,
		@Args('input') input: TrainerGymAccessRevoke,
	): Promise<TrainerGymAccessAdmin> {
		return await this.adminService.revokeTrainerGymAccess(adminId, input);
	}

	@Roles(MemberType.TRAINER)
	@UseGuards(RolesGuard)
	@Mutation(() => TrainerGymAccess)
	async submitTrainerGymAccess(
		@AuthMember('_id') trainerId: Types.ObjectId,
		@Args('input') input: TrainerGymAccessInput,
	): Promise<TrainerGymAccess> {
		return await this.accessService.submitTrainerGymAccess(trainerId, input);
	}

	@Roles(MemberType.TRAINER)
	@UseGuards(RolesGuard)
	@Query(() => MyTrainerGymAccesses)
	async getMyTrainerGymAccesses(
		@AuthMember('_id') trainerId: Types.ObjectId,
		@Args('input') input: MyTrainerGymAccessesInquiry,
	): Promise<MyTrainerGymAccesses> {
		return await this.accessService.getMyTrainerGymAccesses(trainerId, input);
	}

	@Roles(MemberType.TRAINER)
	@UseGuards(RolesGuard)
	@Query(() => Gyms)
	async getMyApprovedGyms(
		@AuthMember('_id') trainerId: Types.ObjectId,
		@Args('input') input: TrainerApprovedGymsInquiry,
	): Promise<Gyms> {
		return await this.accessService.getMyApprovedGyms(trainerId, input);
	}
}
