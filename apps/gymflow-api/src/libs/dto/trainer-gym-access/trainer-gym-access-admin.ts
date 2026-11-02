import { Field, ObjectType, OmitType } from '@nestjs/graphql';
import { Types } from 'mongoose';
import { MemberStatus, MemberType } from '../../enums/member.enum';
import { GymLocation, GymStatus } from '../../enums/gym.enum';
import { TotalCounter } from '../member/member';
import { TrainerGymAccess } from './trainer-gym-access';

@ObjectType()
export class TrainerGymAccessMemberSummary {
	@Field(() => String) _id: Types.ObjectId;
	@Field(() => String) memberNick: string;
	@Field(() => String, { nullable: true }) memberFullName?: string | null;
	@Field(() => String) memberImage: string;
	@Field(() => MemberType) memberType: MemberType;
	@Field(() => MemberStatus) memberStatus: MemberStatus;
}

@ObjectType()
export class TrainerGymAccessAdminGym {
	@Field(() => String) _id: Types.ObjectId;
	@Field(() => String) gymName: string;
	@Field(() => GymStatus) gymStatus: GymStatus;
	@Field(() => GymLocation) gymLocation: GymLocation;
	@Field(() => String) gymAddress: string;
	@Field(() => String, { nullable: true }) gymImage?: string | null;
}

@ObjectType()
export class TrainerGymAccessAdmin extends OmitType(TrainerGymAccess, ['gymData'] as const) {
	@Field(() => String, { nullable: true }) declare reviewedBy?: Types.ObjectId | null;
	@Field(() => String, { nullable: true }) declare revokedBy?: Types.ObjectId | null;
	@Field(() => TrainerGymAccessMemberSummary, { nullable: true }) trainerData?: TrainerGymAccessMemberSummary | null;
	@Field(() => TrainerGymAccessAdminGym, { nullable: true }) gymData?: TrainerGymAccessAdminGym | null;
}

@ObjectType()
export class TrainerGymAccessesAdmin {
	@Field(() => [TrainerGymAccessAdmin]) list: TrainerGymAccessAdmin[];
	@Field(() => [TotalCounter]) metaCounter: TotalCounter[];
}
