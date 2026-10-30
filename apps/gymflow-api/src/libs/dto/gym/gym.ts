import { Field, Int, ObjectType } from '@nestjs/graphql';
import { Types } from 'mongoose';
import { GymAmenity, GymLocation, GymStatus } from '../../enums/gym.enum';
import { TrainerScheduleDayOfWeek } from '../../enums/trainer-schedule.enum';
import { TotalCounter } from '../member/member';

@ObjectType({ description: 'Informational weekly venue hours in Asia/Seoul; not booking availability.' })
export class GymOpeningHoursDay {
	@Field(() => TrainerScheduleDayOfWeek) dayOfWeek: TrainerScheduleDayOfWeek;
	@Field(() => Boolean) isClosed: boolean;
	@Field(() => String, { nullable: true }) openTime: string | null;
	@Field(() => String, { nullable: true }) closeTime: string | null;
}

@ObjectType()
export class Gym {
	@Field(() => String) _id: Types.ObjectId;
	@Field(() => String) gymName: string;
	@Field(() => GymLocation) gymLocation: GymLocation;
	@Field(() => String) gymAddress: string;
	@Field(() => String, { nullable: true }) gymDesc: string | null;
	@Field(() => [String]) gymImages: string[];
	@Field(() => String, { nullable: true }) gymPhone: string | null;
	@Field(() => [GymOpeningHoursDay], { nullable: true }) openingHours: GymOpeningHoursDay[] | null;
	@Field(() => [GymAmenity]) amenities: GymAmenity[];
	@Field(() => Date) createdAt: Date;
	@Field(() => Date) updatedAt: Date;
}

@ObjectType()
export class AdminGym extends Gym {
	@Field(() => GymStatus) gymStatus: GymStatus;
	@Field(() => Int) gymRevision: number;
	@Field(() => Date, { nullable: true }) deletedAt: Date | null;
}

@ObjectType()
export class Gyms {
	@Field(() => [Gym]) list: Gym[];
	@Field(() => [TotalCounter]) metaCounter: TotalCounter[];
}

@ObjectType()
export class AdminGyms {
	@Field(() => [AdminGym]) list: AdminGym[];
	@Field(() => [TotalCounter]) metaCounter: TotalCounter[];
}
