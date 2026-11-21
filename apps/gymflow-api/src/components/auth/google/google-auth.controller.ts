import { Body, Controller, Get, Post, Req, Res, ValidationPipe } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsString, Length, Matches } from 'class-validator';
import type { Request, Response } from 'express';
import { GoogleAuthFailure, GoogleAuthService } from './google-auth.service';

export class GoogleCompletionInput {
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

@Controller('auth/google')
export class GoogleAuthController {
	constructor(private readonly google: GoogleAuthService) {}
	private headers(res: Response): void {
		res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
	}
	@Get()
	async start(@Req() req: Request, @Res() res: Response): Promise<void> {
		this.headers(res);
		try {
			res.redirect(await this.google.start(req, res));
		} catch {
			res.redirect(this.google.returnUrl('error'));
		}
	}
	@Get('callback')
	async callback(@Req() req: Request, @Res() res: Response): Promise<void> {
		this.headers(res);
		try {
			res.redirect(await this.google.callback(req, res));
		} catch {
			this.google.clearBinding(res);
			res.redirect(this.google.returnUrl('error'));
		}
	}
	@Get('onboarding')
	async onboarding(@Req() req: Request, @Res() res: Response): Promise<void> {
		this.headers(res);
		try {
			await this.google.pending(req);
			res.json({ pending: true });
		} catch {
			res.status(400).json({ code: 'GOOGLE_EXPIRED' });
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
				exceptionFactory: () => new GoogleAuthFailure('GOOGLE_INPUT'),
			}),
		)
		input: GoogleCompletionInput,
	): Promise<void> {
		this.headers(res);
		try {
			res.json({ redirect: await this.google.complete(req, res, input) });
		} catch (error) {
			res.status(400).json({ code: error instanceof GoogleAuthFailure ? error.code : 'GOOGLE_FAILED' });
		}
	}
}
