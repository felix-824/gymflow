import { Field, InputType } from '@nestjs/graphql';
import { Transform, Type } from 'class-transformer';
import {
	IsDefined,
	IsEnum,
	IsInt,
	IsMongoId,
	IsObject,
	IsOptional,
	IsString,
	Length,
	Max,
	Min,
	ValidateNested,
} from 'class-validator';
import { OrdinaryInquiry } from '../common/inquiry';
import { TrainerGymAccessStatus, TrainerGymRelationshipType } from '../../enums/trainer-gym-access.enum';

@InputType()
export class TrainerGymAccessInput {
	@IsMongoId()
	@Field(() => String)
	gymId: string;

	@IsEnum(TrainerGymRelationshipType)
	@Field(() => TrainerGymRelationshipType)
	relationshipType: TrainerGymRelationshipType;

	@Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
	@IsString()
	@Length(10, 1000)
	@Field(() => String)
	requestNote: string;

	@IsOptional()
	@IsMongoId()
	@Field(() => String, { nullable: true })
	previousAccessId?: string | null;
}

@InputType()
export class TrainerGymAccessSearch {
	@IsOptional()
	@IsEnum(TrainerGymAccessStatus)
	@Field(() => TrainerGymAccessStatus, { nullable: true })
	status?: TrainerGymAccessStatus | null;

	@IsOptional()
	@IsMongoId()
	@Field(() => String, { nullable: true })
	gymId?: string | null;
}

@InputType()
export class MyTrainerGymAccessesInquiry extends OrdinaryInquiry {
	@IsInt()
	@Min(1)
	@Max(100)
	declare limit: number;

	@IsDefined()
	@IsObject()
	@ValidateNested()
	@Type(() => TrainerGymAccessSearch)
	@Field(() => TrainerGymAccessSearch)
	search: TrainerGymAccessSearch;
}

@InputType()
export class TrainerApprovedGymsSearch {
	@IsOptional()
	@IsString()
	@Length(0, 100)
	@Field(() => String, { nullable: true })
	text?: string | null;
}

@InputType()
export class TrainerApprovedGymsInquiry extends OrdinaryInquiry {
	@IsInt()
	@Min(1)
	@Max(100)
	declare limit: number;

	@IsDefined()
	@IsObject()
	@ValidateNested()
	@Type(() => TrainerApprovedGymsSearch)
	@Field(() => TrainerApprovedGymsSearch)
	search: TrainerApprovedGymsSearch;
}
