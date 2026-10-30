import { Field, InputType, Int } from '@nestjs/graphql';
import { Transform, Type } from 'class-transformer';
import {
	ArrayMaxSize,
	ArrayMinSize,
	ArrayUnique,
	IsArray,
	IsBoolean,
	IsDefined,
	IsEnum,
	IsIn,
	IsInt,
	IsObject,
	IsOptional,
	IsString,
	Length,
	Matches,
	Max,
	MaxLength,
	Min,
	ValidateNested,
} from 'class-validator';
import { Direction } from '../../enums/common.enum';
import {
	GymAmenity,
	GymLocation,
	GymStatus,
	GYM_IMAGE_PATH,
	GYM_MAX_IMAGES,
	GYM_PHONE,
	gymSorts,
} from '../../enums/gym.enum';
import { TrainerScheduleDayOfWeek, TRAINER_SCHEDULE_TIME_PATTERN } from '../../enums/trainer-schedule.enum';
import { OrdinaryInquiry } from '../common/inquiry';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

@InputType()
export class GymOpeningHoursDayInput {
	@IsEnum(TrainerScheduleDayOfWeek)
	@Field(() => TrainerScheduleDayOfWeek)
	dayOfWeek: TrainerScheduleDayOfWeek;

	@IsBoolean()
	@Field(() => Boolean)
	isClosed: boolean;

	@IsOptional()
	@Matches(TRAINER_SCHEDULE_TIME_PATTERN)
	@Field(() => String, { nullable: true })
	openTime?: string | null;

	@IsOptional()
	@Matches(TRAINER_SCHEDULE_TIME_PATTERN)
	@Field(() => String, { nullable: true })
	closeTime?: string | null;
}

@InputType()
export class GymInput {
	@Transform(trim)
	@IsString()
	@Length(3, 100)
	@Field(() => String)
	gymName: string;

	@IsEnum(GymLocation)
	@Field(() => GymLocation)
	gymLocation: GymLocation;

	@Transform(trim)
	@IsString()
	@Length(3, 100)
	@Field(() => String)
	gymAddress: string;

	@IsOptional()
	@Transform(trim)
	@IsString()
	@Length(5, 2000)
	@Field(() => String, { nullable: true })
	gymDesc?: string | null;

	@IsArray()
	@ArrayMinSize(1)
	@ArrayMaxSize(GYM_MAX_IMAGES)
	@ArrayUnique()
	@Matches(GYM_IMAGE_PATH, { each: true })
	@Field(() => [String])
	gymImages: string[];

	@IsOptional()
	@Transform(trim)
	@IsString()
	@MaxLength(25)
	@Matches(GYM_PHONE)
	@Field(() => String, { nullable: true })
	gymPhone?: string | null;

	@IsOptional()
	@IsArray()
	@ArrayMinSize(7)
	@ArrayMaxSize(7)
	@ArrayUnique((day: GymOpeningHoursDayInput) => day.dayOfWeek)
	@ValidateNested({ each: true })
	@Type(() => GymOpeningHoursDayInput)
	@Field(() => [GymOpeningHoursDayInput], { nullable: true })
	openingHours?: GymOpeningHoursDayInput[] | null;

	@IsOptional()
	@IsArray()
	@ArrayMaxSize(6)
	@ArrayUnique()
	@IsEnum(GymAmenity, { each: true })
	@Field(() => [GymAmenity], { nullable: true })
	amenities?: GymAmenity[];
}

@InputType()
export class GymSearch {
	@IsOptional()
	@IsString()
	@MaxLength(100)
	@Field(() => String, { nullable: true })
	text?: string;

	@IsOptional()
	@IsArray()
	@ArrayMaxSize(8)
	@ArrayUnique()
	@IsEnum(GymLocation, { each: true })
	@Field(() => [GymLocation], { nullable: true })
	locationList?: GymLocation[];

	@IsOptional()
	@IsArray()
	@ArrayMaxSize(6)
	@ArrayUnique()
	@IsEnum(GymAmenity, { each: true })
	@Field(() => [GymAmenity], { nullable: true })
	amenities?: GymAmenity[];
}

@InputType()
export class AdminGymSearch extends GymSearch {
	@IsOptional()
	@IsEnum(GymStatus)
	@Field(() => GymStatus, { nullable: true })
	gymStatus?: GymStatus;
}

@InputType()
export class GymListInquiry extends OrdinaryInquiry {
	@IsInt()
	@Min(1)
	@Max(100)
	@Field(() => Int)
	declare limit: number;

	@IsOptional()
	@IsIn(gymSorts)
	@Field(() => String, { nullable: true })
	sort?: string;

	@IsOptional()
	@IsEnum(Direction)
	@Field(() => Direction, { nullable: true })
	direction?: Direction;
}

@InputType()
export class GymsInquiry extends GymListInquiry {
	@IsDefined()
	@IsObject()
	@ValidateNested()
	@Type(() => GymSearch)
	@Field(() => GymSearch)
	search: GymSearch;
}

@InputType()
export class AllGymsInquiry extends GymListInquiry {
	@IsDefined()
	@IsObject()
	@ValidateNested()
	@Type(() => AdminGymSearch)
	@Field(() => AdminGymSearch)
	search: AdminGymSearch;
}
