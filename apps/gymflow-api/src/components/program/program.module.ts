import { Module } from '@nestjs/common';
import { ProgramResolver } from './program.resolver';
import { ProgramService } from './program.service';
import { MongooseModule } from '@nestjs/mongoose';
import NotificationSchema from '../../schemas/Notification.model';
import ProgramSchema from '../../schemas/Program.model';
import ProgramCreateRequestSchema from '../../schemas/ProgramCreateRequest.model';
import MemberSchema from '../../schemas/Member.model';
import ReservationSchema from '../../schemas/Reservation.model';
import ReviewSchema from '../../schemas/Review.model';
import { AuthModule } from '../auth/auth.module';
import { ViewModule } from '../view/view.module';
import { MemberModule } from '../member/member.module';
import { LikeModule } from '../like/like.module';
import { GymModule } from '../gym/gym.module';

@Module({
	imports: [
		MongooseModule.forFeature([
			{
				name: 'Program',
				schema: ProgramSchema,
			},
			{ name: 'ProgramCreateRequest', schema: ProgramCreateRequestSchema },
			{ name: 'Member', schema: MemberSchema },
			{ name: 'Notification', schema: NotificationSchema },
			{ name: 'Reservation', schema: ReservationSchema },
			{ name: 'Review', schema: ReviewSchema },
		]),
		AuthModule,
		ViewModule,
		MemberModule,
		LikeModule,
		GymModule,
	],
	providers: [ProgramResolver, ProgramService],
	exports: [ProgramService],
})
export class ProgramModule {}
