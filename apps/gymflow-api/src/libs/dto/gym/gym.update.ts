import { Field, InputType, Int, PartialType } from '@nestjs/graphql';
import { IsEnum, IsInt, IsMongoId, IsOptional, Max, Min } from 'class-validator';
import { GymStatus } from '../../enums/gym.enum';
import { GymInput } from './gym.input';

@InputType()
export class GymUpdate extends PartialType(GymInput) {
	@IsMongoId()
	@Field(() => String)
	_id: string;

	@IsInt()
	@Min(0)
	@Max(2147483646)
	@Field(() => Int)
	expectedRevision: number;

	@IsOptional()
	@IsEnum(GymStatus)
	@Field(() => GymStatus, { nullable: true })
	gymStatus?: GymStatus;
}
