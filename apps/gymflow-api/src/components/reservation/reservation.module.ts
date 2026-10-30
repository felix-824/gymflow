import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import ReservationSchema from '../../schemas/Reservation.model';
import MemberSchema from '../../schemas/Member.model';
import ProgramSchema from '../../schemas/Program.model';
import TrainerScheduleSchema from '../../schemas/TrainerSchedule.model';
import { AuthModule } from '../auth/auth.module';
import { GymModule } from '../gym/gym.module';
import { ReservationResolver } from './reservation.resolver';
import { ReservationService } from './reservation.service';
import { ReservationUserResolver } from './reservation-user.resolver';
import { ReservationUserService } from './reservation-user.service';
import { ReservationTrainerResolver } from './reservation-trainer.resolver';
import { ReservationTrainerService } from './reservation-trainer.service';

@Module({
	imports: [
		AuthModule,
		GymModule,
		MongooseModule.forFeature([
			{ name: 'Reservation', schema: ReservationSchema },
			{ name: 'Member', schema: MemberSchema },
			{ name: 'Program', schema: ProgramSchema },
			{ name: 'TrainerSchedule', schema: TrainerScheduleSchema },
		]),
	],
	providers: [
		ReservationResolver,
		ReservationService,
		ReservationUserResolver,
		ReservationUserService,
		ReservationTrainerResolver,
		ReservationTrainerService,
	],
})
export class ReservationModule {}
