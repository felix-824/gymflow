import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import TrainerGymAccessSchema from '../../schemas/TrainerGymAccess.model';
import { TrainerGymAccessGuardService } from './trainer-gym-access-guard.service';

@Module({
	imports: [MongooseModule.forFeature([{ name: 'TrainerGymAccess', schema: TrainerGymAccessSchema }])],
	providers: [TrainerGymAccessGuardService],
	exports: [TrainerGymAccessGuardService],
})
export class TrainerGymAccessGuardModule {}
