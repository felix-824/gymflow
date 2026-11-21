import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import MemberSchema from '../../../schemas/Member.model';
import GoogleOAuthTransactionSchema from '../../../schemas/GoogleOAuthTransaction.model';
import { AuthModule } from '../auth.module';
import { GoogleAuthController } from './google-auth.controller';
import { GoogleAuthService } from './google-auth.service';

@Module({
	imports: [
		ConfigModule,
		AuthModule,
		MongooseModule.forFeature([
			{ name: 'Member', schema: MemberSchema },
			{ name: 'GoogleOAuthTransaction', schema: GoogleOAuthTransactionSchema },
		]),
	],
	controllers: [GoogleAuthController],
	providers: [GoogleAuthService],
})
export class GoogleAuthModule {}
