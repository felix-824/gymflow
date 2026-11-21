import { Schema } from 'mongoose';

const NaverOAuthTransactionSchema = new Schema(
	{
		stateDigest: { type: String, required: true, unique: true },
		bindingDigest: { type: String, required: true, unique: true },
		phase: { type: String, enum: ['oauth', 'used', 'onboarding', 'completing'], required: true },
		sub: String,
		email: String,
		expiresAt: { type: Date, required: true },
		referrer: { type: String, required: true },
		locale: { type: String, enum: ['en', 'kr', 'ru'], required: true },
	},
	{ timestamps: true, collection: 'naverOAuthTransactions' },
);
NaverOAuthTransactionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export default NaverOAuthTransactionSchema;
