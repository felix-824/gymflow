import { Module } from '@nestjs/common';
import { NaverAuthModule } from './auth/naver/naver-auth.module';
import { GoogleAuthModule } from './auth/google/google-auth.module';
import { MemberModule } from './member/member.module';
import { ProgramModule } from './program/program.module';
import { AuthModule } from './auth/auth.module';
import { CommentModule } from './comment/comment.module';
import { LikeModule } from './like/like.module';
import { ViewModule } from './view/view.module';
import { FollowModule } from './follow/follow.module';
import { BoardArticleModule } from './board-article/board-article.module';
import { TrainerScheduleModule } from './trainer-schedule/trainer-schedule.module';
import { ReservationModule } from './reservation/reservation.module';
import { AvailabilityModule } from './availability/availability.module';
import { ReviewModule } from './review/review.module';
import { TrainerApplicationModule } from './trainer-application/trainer-application.module';
import { GymModule } from './gym/gym.module';
import { TrainerGymAccessModule } from './trainer-gym-access/trainer-gym-access.module';

@Module({
	imports: [
		MemberModule,
		ProgramModule,
		AuthModule,
		GoogleAuthModule,
		NaverAuthModule,
		CommentModule,
		LikeModule,
		ViewModule,
		FollowModule,
		BoardArticleModule,
		TrainerScheduleModule,
		ReservationModule,
		AvailabilityModule,
		ReviewModule,
		TrainerApplicationModule,
		GymModule,
		TrainerGymAccessModule,
	],
})
export class ComponentsModule {}
