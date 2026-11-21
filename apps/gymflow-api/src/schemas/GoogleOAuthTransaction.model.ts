import { Schema } from 'mongoose';

const GoogleOAuthTransactionSchema = new Schema(
	{
		stateDigest: { type: String, required: true, unique: true },
		bindingDigest: { type: String, required: true, unique: true },
		phase: { type: String, enum: ['oauth', 'used', 'onboarding', 'completing'], required: true },
		nonce: String,
		codeVerifier: String,
		sub: String,
		email: String,
		expiresAt: { type: Date, required: true },
		referrer: { type: String, required: true },
		locale: { type: String, enum: ['en', 'kr', 'ru'], required: true },
	},
	{ timestamps: true, collection: 'googleOAuthTransactions' },
);
GoogleOAuthTransactionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export default GoogleOAuthTransactionSchema;
