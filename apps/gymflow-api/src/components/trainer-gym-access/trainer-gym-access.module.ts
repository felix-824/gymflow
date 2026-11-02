import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import MemberSchema from '../../schemas/Member.model';
import GymSchema from '../../schemas/Gym.model';
import TrainerGymAccessSchema from '../../schemas/TrainerGymAccess.model';
import { AuthModule } from '../auth/auth.module';
import { TrainerGymAccessService } from './trainer-gym-access.service';
import { TrainerGymAccessResolver } from './trainer-gym-access.resolver';
import { TrainerGymAccessAdminService } from './trainer-gym-access-admin.service';

@Module({
	imports: [
		MongooseModule.forFeature([
			{ name: 'TrainerGymAccess', schema: TrainerGymAccessSchema },
			{ name: 'Member', schema: MemberSchema },
			{ name: 'Gym', schema: GymSchema },
		]),
		AuthModule,
	],
	providers: [TrainerGymAccessService, TrainerGymAccessAdminService, TrainerGymAccessResolver],
})
export class TrainerGymAccessModule {}
