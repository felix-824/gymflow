import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes } from 'node:crypto';
import { Model, Types } from 'mongoose';
import type { CookieOptions, Request, Response } from 'express';
import { googleReturnPath as naverReturnPath } from '../google/google-auth.service';
import { NaverOAuthClient } from './naver-oauth.client';
import { AuthService } from '../auth.service';
import { authConfiguration } from '../../../libs/auth.config';
import { Member } from '../../../libs/dto/member/member';
import { MemberAuthType, MemberStatus, MemberType } from '../../../libs/enums/member.enum';

interface NaverTransaction {
	_id: Types.ObjectId;
	stateDigest: string;
	bindingDigest: string;
	phase: string;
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
export class NaverAuthFailure extends BadRequestException {
	constructor(readonly code = 'NAVER_FAILED') {
		super({ code, message: 'Naver sign-in could not be completed. Please try again.' });
	}
}

@Injectable()
export class NaverAuthService {
	private readonly client: NaverOAuthClient | null;
	private readonly frontend: string;
	private readonly cookie: string;
	private readonly cookieOptions: CookieOptions;
	private readonly clientId: string;
	constructor(
		private readonly auth: AuthService,
		@InjectModel('Member') private readonly members: Model<Member>,
		@InjectModel('NaverOAuthTransaction') private readonly transactions: Model<NaverTransaction>,
		config: ConfigService,
	) {
		const base = authConfiguration(config);
		const production = config.get<string>('NODE_ENV') === 'production';
		this.cookie = production ? '__Host-gymflow_naver' : 'gymflow_naver';
		this.cookieOptions = { httpOnly: true, secure: production, sameSite: 'lax' as const, path: '/' };
		const frontend = config.get<string>('AUTH_FRONTEND_ORIGIN') ?? '';
		this.frontend = base.allowedOrigins.includes(frontend) ? frontend : base.allowedOrigins[0];
		this.clientId = config.get<string>('NAVER_CLIENT_ID') ?? '';
		const secret = config.get<string>('NAVER_CLIENT_SECRET');
		const callback = config.get<string>('NAVER_CALLBACK_URL');
		let validCallback = false;
		try {
			const url = new URL(callback!);
			validCallback =
				url.pathname === '/auth/naver/callback' &&
				!url.search &&
				!url.hash &&
				!url.username &&
				!url.password &&
				(url.protocol === 'https:' ||
					(!production && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)));
		} catch {
			/* Missing provider configuration disables Naver only, never password authentication. */
		}
		this.client =
			this.clientId && secret && validCallback && frontend === this.frontend
				? new NaverOAuthClient(this.clientId, secret, callback!)
				: null;
	}
	returnUrl(
		outcome: 'success' | 'onboarding' | 'error',
		transaction?: Pick<NaverTransaction, 'locale' | 'referrer'>,
	): string {
		const locale = transaction?.locale === 'kr' || transaction?.locale === 'ru' ? '/' + transaction.locale : '';
		const url = new URL(locale + '/account/join', this.frontend);
		url.searchParams.set('oauth', outcome);
		url.searchParams.set('provider', 'naver');
		if (transaction) url.searchParams.set('referrer', naverReturnPath(transaction.referrer));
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
		if (!/^[A-Za-z0-9_-]{43}$/.test(value)) throw new NaverAuthFailure('NAVER_EXPIRED');
		return digest(value);
	}
	private assertCompletionRequest(req: Request): void {
		this.auth.assertAuthRequest(req);
		if (req.headers.origin !== this.frontend) throw new NaverAuthFailure();
	}
	async start(req: Request, res: Response): Promise<string> {
		if (!this.client) throw new NaverAuthFailure('NAVER_UNAVAILABLE');
		const state = random();
		const binding = random();
		await this.transactions.create({
			stateDigest: digest(state),
			bindingDigest: digest(binding),
			phase: 'oauth',
			expiresAt: new Date(Date.now() + lifetime),
			referrer: naverReturnPath(req.query.referrer),
			locale: ['kr', 'ru'].includes(scalar(req.query.locale)) ? req.query.locale : 'en',
		});
		res.cookie(this.cookie, binding, { ...this.cookieOptions, maxAge: lifetime });
		return this.client.authorizationUrl(state);
	}
	async callback(req: Request, res: Response): Promise<string> {
		if (!this.client) throw new NaverAuthFailure();
		const state = scalar(req.query.state);
		if (!/^[A-Za-z0-9_-]{43}$/.test(state)) throw new NaverAuthFailure();
		// Consume before external I/O. Mongo TTL cleanup alone is never an expiry/replay check.
		const transaction = await this.transactions
			.findOneAndUpdate(
				{
					stateDigest: digest(state),
					bindingDigest: this.binding(req),
					phase: 'oauth',
					expiresAt: { $gt: new Date() },
				},
				{ $set: { phase: 'used' } },
			)
			.lean()
			.exec();
		if (!transaction || req.query.error || !scalar(req.query.code) || scalar(req.query.code).length > 4096)
			throw new NaverAuthFailure();
		const profile = await this.client.profile(scalar(req.query.code), state);
		const member = await this.members.findOne({ memberNaverId: profile.id }).lean().exec();
		if (member) {
			if (member.memberStatus !== MemberStatus.ACTIVE) throw new NaverAuthFailure();
			const credentials = await this.auth.createSession(member);
			this.auth.setRefreshCookie(res, credentials);
			this.clearBinding(res);
			return this.returnUrl('success', transaction);
		}
		const binding = random();
		await this.transactions.create({
			stateDigest: digest(random()),
			bindingDigest: digest(binding),
			phase: 'onboarding',
			sub: profile.id,
			email: profile.email,
			expiresAt: new Date(Date.now() + lifetime),
			referrer: transaction.referrer,
			locale: transaction.locale,
		});
		res.cookie(this.cookie, binding, { ...this.cookieOptions, maxAge: lifetime });
		return this.returnUrl('onboarding', transaction);
	}
	async pending(req: Request): Promise<NaverTransaction> {
		this.assertCompletionRequest(req);
		const transaction = await this.transactions
			.findOne({ bindingDigest: this.binding(req), phase: 'onboarding', expiresAt: { $gt: new Date() } })
			.lean()
			.exec();
		if (!transaction) throw new NaverAuthFailure('NAVER_EXPIRED');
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
		if (!transaction?.sub) throw new NaverAuthFailure('NAVER_EXPIRED');
		let member: Member;
		try {
			// Always create a new USER. Neither contact data nor an existing sub permits reassignment.
			member = await this.members.create({
				memberNick: input.memberNick,
				memberPhone: input.memberPhone,
				memberType: MemberType.USER,
				memberAuthType: MemberAuthType.NAVER,
				memberNaverId: transaction.sub,
				memberEmail: transaction.email,
				memberEmailVerified: false,
			});
		} catch (error) {
			await this.transactions
				.updateOne({ _id: transaction._id, phase: 'completing' }, { $set: { phase: 'onboarding' } })
				.exec();
			const duplicate = error as { code?: number; keyPattern?: Record<string, number> };
			throw new NaverAuthFailure(
				duplicate.code === 11000
					? duplicate.keyPattern?.memberNick
						? 'NAVER_NICK_TAKEN'
						: duplicate.keyPattern?.memberPhone
							? 'NAVER_PHONE_TAKEN'
							: 'NAVER_IDENTITY_LINKED'
					: 'NAVER_FAILED',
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
