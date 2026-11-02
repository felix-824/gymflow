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

@Resolver()
export class TrainerGymAccessResolver {
	constructor(private readonly accessService: TrainerGymAccessService) {}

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
