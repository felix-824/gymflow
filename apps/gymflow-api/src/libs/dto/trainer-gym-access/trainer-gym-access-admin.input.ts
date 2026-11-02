import { Field, InputType } from '@nestjs/graphql';
import { Transform, Type } from 'class-transformer';
import {
	IsDefined,
	IsEnum,
	IsIn,
	IsInt,
	IsMongoId,
	IsObject,
	IsOptional,
	IsString,
	Length,
	Max,
	Min,
	ValidateIf,
	ValidateNested,
} from 'class-validator';
import { OrdinaryInquiry } from '../common/inquiry';
import { TrainerGymAccessStatus } from '../../enums/trainer-gym-access.enum';

@InputType()
export class TrainerGymAccessAdminSearch {
	@IsOptional()
	@IsEnum(TrainerGymAccessStatus)
	@Field(() => TrainerGymAccessStatus, { nullable: true })
	status?: TrainerGymAccessStatus | null;
	@IsOptional()
	@IsMongoId()
	@Field(() => String, { nullable: true })
	trainerId?: string | null;
	@IsOptional()
	@IsMongoId()
	@Field(() => String, { nullable: true })
	gymId?: string | null;
}

@InputType()
export class TrainerGymAccessesAdminInquiry extends OrdinaryInquiry {
	@IsInt() @Min(1) @Max(100) declare limit: number;
	@IsDefined()
	@IsObject()
	@ValidateNested()
	@Type(() => TrainerGymAccessAdminSearch)
	@Field(() => TrainerGymAccessAdminSearch)
	search: TrainerGymAccessAdminSearch;
}

@InputType()
export class TrainerGymAccessReview {
	@IsMongoId() @Field(() => String) accessId: string;
	@IsIn([TrainerGymAccessStatus.APPROVED, TrainerGymAccessStatus.REJECTED])
	@Field(() => TrainerGymAccessStatus)
	decision: TrainerGymAccessStatus;
	@Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
	@ValidateIf((input: TrainerGymAccessReview) => input.decision === TrainerGymAccessStatus.REJECTED)
	@IsString()
	@Length(1, 1000)
	@Field(() => String, { nullable: true })
	rejectionReason?: string | null;
}

@InputType()
export class TrainerGymAccessRevoke {
	@IsMongoId() @Field(() => String) accessId: string;
	@Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
	@IsString()
	@Length(1, 1000)
	@Field(() => String)
	revocationReason: string;
}
