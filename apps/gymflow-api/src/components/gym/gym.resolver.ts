import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Types } from 'mongoose';
import { Gym, Gyms, AdminGym, AdminGyms } from '../../libs/dto/gym/gym';
import { GymInput, GymsInquiry, AllGymsInquiry } from '../../libs/dto/gym/gym.input';
import { GymUpdate } from '../../libs/dto/gym/gym.update';
import { MemberType } from '../../libs/enums/member.enum';
import { Roles } from '../auth/decorators/roles.decorator';
import { AuthMember } from '../auth/decorators/authMember.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { GymService } from './gym.service';

@Resolver()
export class GymResolver {
	constructor(private readonly gymService: GymService) {}

	@Query(() => Gyms)
	async getGyms(@Args('input') input: GymsInquiry): Promise<Gyms> {
		return await this.gymService.getGyms(input);
	}

	@Query(() => Gym)
	async getGym(@Args('gymId') gymId: string): Promise<Gym> {
		return await this.gymService.getGym(gymId);
	}

	@Roles(MemberType.ADMIN)
	@UseGuards(RolesGuard)
	@Query(() => AdminGyms)
	async getAllGymsByAdmin(
		@Args('input') input: AllGymsInquiry,
		@AuthMember('_id') memberId: Types.ObjectId,
	): Promise<AdminGyms> {
		return await this.gymService.getAllGymsByAdmin(memberId, input);
	}

	@Roles(MemberType.ADMIN)
	@UseGuards(RolesGuard)
	@Query(() => AdminGym)
	async getGymByAdmin(@Args('gymId') gymId: string, @AuthMember('_id') memberId: Types.ObjectId): Promise<AdminGym> {
		return await this.gymService.getGymByAdmin(memberId, gymId);
	}

	@Roles(MemberType.ADMIN)
	@UseGuards(RolesGuard)
	@Mutation(() => AdminGym)
	async createGym(@Args('input') input: GymInput, @AuthMember('_id') memberId: Types.ObjectId): Promise<AdminGym> {
		return await this.gymService.createGym(memberId, input);
	}

	@Roles(MemberType.ADMIN)
	@UseGuards(RolesGuard)
	@Mutation(() => AdminGym)
	async updateGymByAdmin(
		@Args('input') input: GymUpdate,
		@AuthMember('_id') memberId: Types.ObjectId,
	): Promise<AdminGym> {
		return await this.gymService.updateGymByAdmin(memberId, input);
	}
}
