import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import GymSchema from '../../schemas/Gym.model';
import MemberSchema from '../../schemas/Member.model';
import ProgramSchema from '../../schemas/Program.model';
import { AuthModule } from '../auth/auth.module';
import { GymResolver } from './gym.resolver';
import { GymService } from './gym.service';
import { TrainerGymAccessGuardModule } from '../trainer-gym-access/trainer-gym-access-guard.module';

@Module({
	imports: [
		MongooseModule.forFeature([
			{ name: 'Gym', schema: GymSchema },
			{ name: 'Member', schema: MemberSchema },
			{ name: 'Program', schema: ProgramSchema },
		]),
		AuthModule,
		TrainerGymAccessGuardModule,
	],
	providers: [GymResolver, GymService],
	exports: [GymService],
})
export class GymModule {}
