import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import MemberSchema from '../../../schemas/Member.model';
import NaverOAuthTransactionSchema from '../../../schemas/NaverOAuthTransaction.model';
import { AuthModule } from '../auth.module';
import { NaverAuthController } from './naver-auth.controller';
import { NaverAuthService } from './naver-auth.service';

@Module({
	imports: [
		ConfigModule,
		AuthModule,
		MongooseModule.forFeature([
			{ name: 'Member', schema: MemberSchema },
			{ name: 'NaverOAuthTransaction', schema: NaverOAuthTransactionSchema },
		]),
	],
	controllers: [NaverAuthController],
	providers: [NaverAuthService],
})
export class NaverAuthModule {}
