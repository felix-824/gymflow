import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Model, Types } from 'mongoose';
import type { CookieOptions, Request, Response } from 'express';
import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';
import { AuthService } from '../auth.service';
import { authConfiguration } from '../../../libs/auth.config';
import { Member } from '../../../libs/dto/member/member';
import { MemberAuthType, MemberStatus, MemberType } from '../../../libs/enums/member.enum';

interface GoogleTransaction {
	_id: Types.ObjectId;
	stateDigest: string;
	bindingDigest: string;
	phase: string;
	nonce?: string;
	codeVerifier?: string;
	sub?: string;
	email?: string;
	expiresAt: Date;
	referrer: string;
	locale: string;
}
const lifetime = 10 * 60 * 1000;
const random = () => randomBytes(32).toString('base64url');
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const scalar = (value: unknown): string => (typeof value === 'string' ? value : '');
export function googleReturnPath(value: unknown): string {
	const path = scalar(value);
	if (
		!path.startsWith('/') ||
		path.startsWith('//') ||
		path.length > 2048 ||
		Array.from(path).some(
			(character) => character === '\\' || character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
		) ||
		/%(?:5c|0[0-9a-f]|1[0-9a-f]|7f)/i.test(path) ||
		/^\/%2f/i.test(path)
	)
		return '/';
	const parsed = new URL(path, 'https://gymflow.invalid');
	return parsed.origin === 'https://gymflow.invalid' ? parsed.pathname + parsed.search + parsed.hash : '/';
}
export class GoogleAuthFailure extends BadRequestException {
	constructor(readonly code = 'GOOGLE_FAILED') {
		super({ code, message: 'Google sign-in could not be completed. Please try again.' });
	}
}

@Injectable()
export class GoogleAuthService {
	private readonly client: OAuth2Client | null;
	private readonly frontend: string;
	private readonly cookie: string;
	private readonly cookieOptions: CookieOptions;
	private readonly clientId: string;
	constructor(
		private readonly auth: AuthService,
		@InjectModel('Member') private readonly members: Model<Member>,
		@InjectModel('GoogleOAuthTransaction') private readonly transactions: Model<GoogleTransaction>,
		config: ConfigService,
	) {
		const base = authConfiguration(config);
		const production = config.get<string>('NODE_ENV') === 'production';
		this.cookie = production ? '__Host-gymflow_google' : 'gymflow_google';
		this.cookieOptions = { httpOnly: true, secure: production, sameSite: 'lax' as const, path: '/' };
		const frontend = config.get<string>('AUTH_FRONTEND_ORIGIN') ?? '';
		this.frontend = base.allowedOrigins.includes(frontend) ? frontend : base.allowedOrigins[0];
		this.clientId = config.get<string>('GOOGLE_CLIENT_ID') ?? '';
		const secret = config.get<string>('GOOGLE_CLIENT_SECRET');
		const callback = config.get<string>('GOOGLE_CALLBACK_URL');
		let validCallback = false;
		try {
			const url = new URL(callback!);
			validCallback =
				url.pathname === '/auth/google/callback' &&
				!url.search &&
				!url.hash &&
				!url.username &&
				!url.password &&
				(url.protocol === 'https:' ||
					(!production && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)));
		} catch {
			/* Missing provider configuration disables Google only, never password authentication. */
		}
		this.client =
			this.clientId && secret && validCallback && frontend === this.frontend
				? new OAuth2Client(this.clientId, secret, callback)
				: null;
	}
	returnUrl(
		outcome: 'success' | 'onboarding' | 'error',
		transaction?: Pick<GoogleTransaction, 'locale' | 'referrer'>,
	): string {
		const locale = transaction?.locale === 'kr' || transaction?.locale === 'ru' ? '/' + transaction.locale : '';
		const url = new URL(locale + '/account/join', this.frontend);
		url.searchParams.set('oauth', outcome);
		if (transaction) url.searchParams.set('referrer', googleReturnPath(transaction.referrer));
		return url.toString();
	}
	clearBinding(res: Response): void {
		res.clearCookie(this.cookie, this.cookieOptions);
	}
	private binding(req: Request): string {
		const value =
			req.headers.cookie
				?.split(';')
				.map((item) => item.trim())
				.find((item) => item.startsWith(this.cookie + '='))
				?.slice(this.cookie.length + 1) ?? '';
		if (!/^[A-Za-z0-9_-]{43}$/.test(value)) throw new GoogleAuthFailure('GOOGLE_EXPIRED');
		return digest(value);
	}
	private assertCompletionRequest(req: Request): void {
		this.auth.assertAuthRequest(req);
		if (req.headers.origin !== this.frontend) throw new GoogleAuthFailure();
	}
	async start(req: Request, res: Response): Promise<string> {
		if (!this.client) throw new GoogleAuthFailure('GOOGLE_UNAVAILABLE');
		const state = random();
		const binding = random();
		const nonce = random();
		const codeVerifier = random();
		await this.transactions.create({
			stateDigest: digest(state),
			bindingDigest: digest(binding),
			phase: 'oauth',
			nonce,
			codeVerifier,
			expiresAt: new Date(Date.now() + lifetime),
			referrer: googleReturnPath(req.query.referrer),
			locale: ['kr', 'ru'].includes(scalar(req.query.locale)) ? req.query.locale : 'en',
		});
		res.cookie(this.cookie, binding, { ...this.cookieOptions, maxAge: lifetime });
		return this.client.generateAuthUrl({
			response_type: 'code',
			scope: ['openid', 'email'],
			access_type: 'online',
			prompt: 'select_account',
			state,
			nonce,
			code_challenge_method: CodeChallengeMethod.S256,
			code_challenge: createHash('sha256').update(codeVerifier).digest('base64url'),
		});
	}
	async callback(req: Request, res: Response): Promise<string> {
		if (!this.client) throw new GoogleAuthFailure();
		const state = scalar(req.query.state);
		if (!/^[A-Za-z0-9_-]{43}$/.test(state)) throw new GoogleAuthFailure();
		// Consume before external I/O. Mongo TTL cleanup alone is never an expiry/replay check.
		const transaction = await this.transactions
			.findOneAndUpdate(
				{
					stateDigest: digest(state),
					bindingDigest: this.binding(req),
					phase: 'oauth',
					expiresAt: { $gt: new Date() },
				},
				{ $set: { phase: 'used' }, $unset: { nonce: 1, codeVerifier: 1 } },
			)
			.lean()
			.exec();
		if (!transaction || req.query.error || !scalar(req.query.code) || scalar(req.query.code).length > 4096)
			throw new GoogleAuthFailure();
		const { tokens } = await this.client.getToken({
			code: scalar(req.query.code),
			codeVerifier: transaction.codeVerifier,
		});
		if (!tokens.id_token) throw new GoogleAuthFailure();
		const ticket = await this.client.verifyIdToken({ idToken: tokens.id_token, audience: this.clientId });
		const profile = ticket.getPayload();
		const nonce = scalar(profile?.nonce);
		if (
			!profile ||
			profile.email_verified !== true ||
			!['https://accounts.google.com', 'accounts.google.com'].includes(profile.iss) ||
			profile.aud !== this.clientId ||
			!Number.isInteger(profile.exp) ||
			profile.exp * 1000 <= Date.now() ||
			!/^[\x21-\x7e]{1,255}$/.test(profile.sub ?? '') ||
			!transaction.nonce ||
			nonce.length !== transaction.nonce.length ||
			!timingSafeEqual(Buffer.from(nonce), Buffer.from(transaction.nonce))
		)
			throw new GoogleAuthFailure();
		const member = await this.members.findOne({ memberGoogleSub: profile.sub }).lean().exec();
		if (member) {
			if (member.memberStatus !== MemberStatus.ACTIVE) throw new GoogleAuthFailure();
			const credentials = await this.auth.createSession(member);
			this.auth.setRefreshCookie(res, credentials);
			this.clearBinding(res);
			return this.returnUrl('success', transaction);
		}
		if (
			profile.email_verified !== true ||
			typeof profile.email !== 'string' ||
			profile.email.length > 320 ||
			!/^[^\s@]+@[^\s@]+$/.test(profile.email)
		)
			throw new GoogleAuthFailure();
		const binding = random();
		await this.transactions.create({
			stateDigest: digest(random()),
			bindingDigest: digest(binding),
			phase: 'onboarding',
			sub: profile.sub,
			email: profile.email,
			expiresAt: new Date(Date.now() + lifetime),
			referrer: transaction.referrer,
			locale: transaction.locale,
		});
		res.cookie(this.cookie, binding, { ...this.cookieOptions, maxAge: lifetime });
		return this.returnUrl('onboarding', transaction);
	}
	async pending(req: Request): Promise<GoogleTransaction> {
		this.assertCompletionRequest(req);
		const transaction = await this.transactions
			.findOne({ bindingDigest: this.binding(req), phase: 'onboarding', expiresAt: { $gt: new Date() } })
			.lean()
			.exec();
		if (!transaction) throw new GoogleAuthFailure('GOOGLE_EXPIRED');
		return transaction;
	}
	async complete(req: Request, res: Response, input: { memberNick: string; memberPhone: string }): Promise<string> {
		const pending = await this.pending(req);
		const transaction = await this.transactions
			.findOneAndUpdate(
				{ _id: pending._id, phase: 'onboarding', expiresAt: { $gt: new Date() } },
				{ $set: { phase: 'completing' } },
			)
			.lean()
			.exec();
		if (!transaction?.sub || !transaction.email) throw new GoogleAuthFailure('GOOGLE_EXPIRED');
		let member: Member;
		try {
			// Always create a new USER. Neither contact data nor an existing sub permits reassignment.
			member = await this.members.create({
				memberNick: input.memberNick,
				memberPhone: input.memberPhone,
				memberType: MemberType.USER,
				memberAuthType: MemberAuthType.GOOGLE,
				memberGoogleSub: transaction.sub,
				memberEmail: transaction.email,
				memberEmailVerified: true,
			});
		} catch (error) {
			await this.transactions
				.updateOne({ _id: transaction._id, phase: 'completing' }, { $set: { phase: 'onboarding' } })
				.exec();
			const duplicate = error as { code?: number; keyPattern?: Record<string, number> };
			throw new GoogleAuthFailure(
				duplicate.code === 11000
					? duplicate.keyPattern?.memberNick
						? 'GOOGLE_NICK_TAKEN'
						: duplicate.keyPattern?.memberPhone
							? 'GOOGLE_PHONE_TAKEN'
							: 'GOOGLE_IDENTITY_LINKED'
					: 'GOOGLE_FAILED',
			);
		}
		await this.transactions
			.updateOne({ _id: transaction._id }, { $set: { phase: 'used' }, $unset: { sub: 1, email: 1 } })
			.exec();
		const credentials = await this.auth.createSession(member);
		this.auth.setRefreshCookie(res, credentials);
		this.clearBinding(res);
		return this.returnUrl('success', transaction);
	}
}
