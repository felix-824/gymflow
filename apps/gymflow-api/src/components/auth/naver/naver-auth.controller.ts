import { Body, Controller, Get, Post, Req, Res, ValidationPipe } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsString, Length, Matches } from 'class-validator';
import type { Request, Response } from 'express';
import { NaverAuthFailure, NaverAuthService } from './naver-auth.service';

export class NaverCompletionInput {
	@Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
	@IsString()
	@Length(3, 12)
	memberNick: string;

	@Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
	@IsString()
	@Length(6, 32)
	@Matches(/^[+\d][\d ()-]+$/)
	memberPhone: string;
}

@Controller('auth/naver')
export class NaverAuthController {
	constructor(private readonly naver: NaverAuthService) {}
	private headers(res: Response): void {
		res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
	}
	@Get()
	async start(@Req() req: Request, @Res() res: Response): Promise<void> {
		this.headers(res);
		try {
			res.redirect(await this.naver.start(req, res));
		} catch {
			res.redirect(this.naver.returnUrl('error'));
		}
	}
	@Get('callback')
	async callback(@Req() req: Request, @Res() res: Response): Promise<void> {
		this.headers(res);
		try {
			res.redirect(await this.naver.callback(req, res));
		} catch {
			this.naver.clearBinding(res);
			res.redirect(this.naver.returnUrl('error'));
		}
	}
	@Get('onboarding')
	async onboarding(@Req() req: Request, @Res() res: Response): Promise<void> {
		this.headers(res);
		try {
			await this.naver.pending(req);
			res.json({ pending: true });
		} catch {
			res.status(400).json({ code: 'NAVER_EXPIRED' });
		}
	}
	@Post('complete')
	async complete(
		@Req() req: Request,
		@Res() res: Response,
		@Body(
			new ValidationPipe({
				transform: true,
				whitelist: true,
				forbidNonWhitelisted: true,
				exceptionFactory: () => new NaverAuthFailure('NAVER_INPUT'),
			}),
		)
		input: NaverCompletionInput,
	): Promise<void> {
		this.headers(res);
		try {
			res.json({ redirect: await this.naver.complete(req, res, input) });
		} catch (error) {
			res.status(400).json({ code: error instanceof NaverAuthFailure ? error.code : 'NAVER_FAILED' });
		}
	}
}
