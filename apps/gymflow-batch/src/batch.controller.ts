import { Controller, Get, Logger, OnApplicationShutdown, OnModuleDestroy } from '@nestjs/common';
import { BatchService } from './batch.service';
import { Cron, SchedulerRegistry, Timeout } from '@nestjs/schedule';
import { BATCH_ROLLBACK, BATCH_TOP_PROGRAMS, BATCH_TOP_TRAINERS } from './lib/config';
import { ConfigService } from '@nestjs/config';
import { batchShutdownConfiguration } from './lib/shutdown.config';

@Controller()
export class BatchController implements OnModuleDestroy, OnApplicationShutdown {
	private logger: Logger = new Logger('BatchController');
	private stopping = false;
	private readonly running = new Set<Promise<void>>();
	private shutdown?: Promise<void>;
	private deadline?: NodeJS.Timeout;
	private shutdownFailed = false;
	private readonly shutdownConfig: { drainMs: number; timeoutMs: number };

	constructor(
		private readonly BatchService: BatchService,
		private readonly scheduler: SchedulerRegistry,
		config: ConfigService,
	) {
		this.shutdownConfig = batchShutdownConfiguration(config);
	}

	@Timeout(1000)
	handleTimeout() {
		if (!this.stopping) this.logger.debug('BATCH SERVER READY!');
	}

	@Cron('00 * * * * *', { name: BATCH_ROLLBACK })
	public async batchRollback() {
		await this.run(BATCH_ROLLBACK, () => this.BatchService.batchRollback());
	}

	@Cron('20 * * * * *', { name: BATCH_TOP_PROGRAMS })
	public async batchTopPrograms() {
		await this.run(BATCH_TOP_PROGRAMS, () => this.BatchService.batchTopPrograms());
	}

	@Cron('40 * * * * *', { name: BATCH_TOP_TRAINERS })
	public async batchTopTrainers() {
		await this.run(BATCH_TOP_TRAINERS, () => this.BatchService.batchTopTrainers());
	}

	private async run(name: string, work: () => Promise<void>): Promise<void> {
		if (this.stopping) return;
		this.logger['context'] = name;
		this.logger.debug('EXECUTED!');
		const task = Promise.resolve().then(work);
		this.running.add(task);
		try {
			await task;
		} catch (err) {
			if (this.stopping) {
				this.shutdownFailed = true;
				this.logger.error('Batch work failed during shutdown');
			} else this.logger.error(err);
		} finally {
			this.running.delete(task);
		}
	}

	onModuleDestroy(): Promise<void> {
		if (this.shutdown) return this.shutdown;
		this.stopping = true;
		// Nest owns signals and resource disposal. This deadline only covers a failed/hung cleanup.
		this.deadline = setTimeout(() => {
			this.logger.error('Batch shutdown deadline exceeded after cleanup was requested');
			process.exit(1);
		}, this.shutdownConfig.timeoutMs);
		for (const job of this.scheduler.getCronJobs().values()) {
			try {
				job.stop();
			} catch {
				this.shutdownFailed = true;
				this.logger.error('Batch scheduler stop failed');
			}
		}
		this.shutdown = this.drain();
		return this.shutdown;
	}

	private async drain(): Promise<void> {
		let timer: NodeJS.Timeout | undefined;
		try {
			const completed = await Promise.race([
				Promise.allSettled([...this.running]).then(() => true),
				new Promise<boolean>((resolve) => {
					timer = setTimeout(() => resolve(false), this.shutdownConfig.drainMs);
				}),
			]);
			if (!completed) {
				this.shutdownFailed = true;
				this.logger.error('Batch drain timeout exceeded; continuing application/resource cleanup');
			}
		} finally {
			clearTimeout(timer);
		}
	}

	onApplicationShutdown(): void {
		clearTimeout(this.deadline);
		// Imported Mongoose modules close before this root-module hook. Failure must not report success.
		if (this.shutdownFailed) throw new Error('Batch shutdown did not complete cleanly');
	}

	@Get()
	getHello(): string {
		return this.BatchService.getHello();
	}
}
