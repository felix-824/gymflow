import { Field, ObjectType } from '@nestjs/graphql';
import { Types } from 'mongoose';
import { TrainerGymAccessStatus, TrainerGymRelationshipType } from '../../enums/trainer-gym-access.enum';
import { TotalCounter } from '../member/member';

@ObjectType()
export class TrainerGymAccessGym {
	@Field(() => String) _id: Types.ObjectId;
	@Field(() => String) gymName: string;
}

@ObjectType()
export class TrainerGymAccess {
	@Field(() => String) _id: Types.ObjectId;
	@Field(() => String) trainerId: Types.ObjectId;
	@Field(() => String) gymId: Types.ObjectId;
	@Field(() => String, { nullable: true }) previousAccessId?: Types.ObjectId | null;
	@Field(() => TrainerGymAccessStatus) status: TrainerGymAccessStatus;
	@Field(() => TrainerGymRelationshipType) relationshipType: TrainerGymRelationshipType;
	@Field(() => String) requestNote: string;
	@Field(() => String, { nullable: true }) rejectionReason?: string | null;
	@Field(() => String, { nullable: true }) revocationReason?: string | null;
	@Field(() => Date, { nullable: true }) reviewedAt?: Date | null;
	@Field(() => Date, { nullable: true }) revokedAt?: Date | null;
	@Field(() => Date) createdAt: Date;
	@Field(() => Date) updatedAt: Date;
	@Field(() => TrainerGymAccessGym, { nullable: true }) gymData?: TrainerGymAccessGym | null;
	// Persistence-only identities are neither owner projections nor GraphQL fields.
	reviewedBy?: Types.ObjectId | null;
	revokedBy?: Types.ObjectId | null;
}

@ObjectType()
export class MyTrainerGymAccesses {
	@Field(() => [TrainerGymAccess]) list: TrainerGymAccess[];
	@Field(() => [TotalCounter]) metaCounter: TotalCounter[];
}
