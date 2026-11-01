import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { BatchController } from '../../gymflow-batch/src/batch.controller';
import { BatchService } from '../../gymflow-batch/src/batch.service';
import { batchShutdownConfiguration } from '../../gymflow-batch/src/lib/shutdown.config';
import { dependency } from './helpers';

describe('batch shutdown configuration', () => {
	it('uses explicit default drain and total budgets', () => {
		expect(batchShutdownConfiguration(new ConfigService({}))).toEqual({ drainMs: 30000, timeoutMs: 60000 });
	});
	it('accepts independent deployment budgets', () => {
		expect(
			batchShutdownConfiguration(new ConfigService({ BATCH_DRAIN_TIMEOUT_MS: '50', BATCH_SHUTDOWN_TIMEOUT_MS: '90' })),
		).toEqual({ drainMs: 50, timeoutMs: 90 });
	});
	it.each(['0', '-1', '1.5', 'NaN', '300001', 'private-value'])(
		'rejects invalid duration %s without echoing it',
		(value) => {
			expect(() => batchShutdownConfiguration(new ConfigService({ BATCH_DRAIN_TIMEOUT_MS: value }))).toThrow(
				'Batch shutdown durations must be integers between 1 and 300000 milliseconds',
			);
		},
	);
	it.each(['30', '20'])('requires a cleanup window after draining (%s)', (timeout) => {
		expect(() =>
			batchShutdownConfiguration(
				new ConfigService({ BATCH_DRAIN_TIMEOUT_MS: '30', BATCH_SHUTDOWN_TIMEOUT_MS: timeout }),
			),
		).toThrow('Batch drain timeout must be shorter');
	});
});

describe('single-process batch shutdown lifecycle', () => {
	let controller: BatchController;
	let stop: jest.Mock;
	let errorLog: jest.SpyInstance;
	let service: {
		batchRollback: jest.Mock;
		batchTopPrograms: jest.Mock;
		batchTopTrainers: jest.Mock;
		getHello: jest.Mock;
	};
	beforeEach(() => {
		jest.useFakeTimers();
		jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
		errorLog = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
		stop = jest.fn();
		service = {
			batchRollback: jest.fn().mockResolvedValue(undefined),
			batchTopPrograms: jest.fn().mockResolvedValue(undefined),
			batchTopTrainers: jest.fn().mockResolvedValue(undefined),
			getHello: jest.fn().mockReturnValue('unchanged'),
		};
		controller = new BatchController(
			dependency<BatchService>(service),
			dependency<SchedulerRegistry>({ getCronJobs: () => new Map([['owned', { stop }]]) }),
			new ConfigService({ BATCH_DRAIN_TIMEOUT_MS: '30', BATCH_SHUTDOWN_TIMEOUT_MS: '60' }),
		);
	});
	afterEach(() => {
		jest.clearAllTimers();
		jest.useRealTimers();
		jest.restoreAllMocks();
	});
	it('preserves normal completion of all three jobs and greeting', async () => {
		await controller.batchRollback();
		await controller.batchTopPrograms();
		await controller.batchTopTrainers();
		for (const job of [service.batchRollback, service.batchTopPrograms, service.batchTopTrainers])
			expect(job).toHaveBeenCalledTimes(1);
		expect(controller.getHello()).toBe('unchanged');
	});
	it('stops cron admission and waits for current work before resource shutdown', async () => {
		let finish!: () => void;
		service.batchRollback.mockImplementation(
			() =>
				new Promise<void>((resolve) => {
					finish = resolve;
				}),
		);
		const task = controller.batchRollback();
		await Promise.resolve();
		const shutdown = controller.onModuleDestroy();
		expect(stop).toHaveBeenCalledTimes(1);
		await controller.batchTopPrograms();
		expect(service.batchTopPrograms).not.toHaveBeenCalled();
		let closed = false;
		void shutdown.then(() => {
			closed = true;
		});
		await Promise.resolve();
		expect(closed).toBe(false);
		finish();
		await task;
		await shutdown;
		expect(() => controller.onApplicationShutdown()).not.toThrow();
		expect(jest.getTimerCount()).toBe(0);
	});
	it('returns the same drain promise on repeated close requests', async () => {
		const first = controller.onModuleDestroy();
		expect(controller.onModuleDestroy()).toBe(first);
		await first;
		expect(stop).toHaveBeenCalledTimes(1);
		controller.onApplicationShutdown();
	});
	it('bounds a stuck job, continues cleanup and reports failure at the final hook', async () => {
		service.batchRollback.mockImplementation(() => new Promise<void>(() => undefined));
		void controller.batchRollback();
		await Promise.resolve();
		const shutdown = controller.onModuleDestroy();
		await jest.advanceTimersByTimeAsync(30);
		await shutdown;
		expect(() => controller.onApplicationShutdown()).toThrow('Batch shutdown did not complete cleanly');
		expect(jest.getTimerCount()).toBe(0);
	});
	it('retains a failed in-flight job as a shutdown failure without logging its payload', async () => {
		let reject!: (error: Error) => void;
		service.batchRollback.mockImplementation(
			() =>
				new Promise<void>((_resolve, fail) => {
					reject = fail;
				}),
		);
		const task = controller.batchRollback();
		await Promise.resolve();
		const shutdown = controller.onModuleDestroy();
		reject(new Error('fixture-private-payload'));
		await task;
		await shutdown;
		expect(errorLog).toHaveBeenCalledWith('Batch work failed during shutdown');
		expect(errorLog).not.toHaveBeenCalledWith(expect.objectContaining({ message: 'fixture-private-payload' }));
		expect(() => controller.onApplicationShutdown()).toThrow();
	});
	it('attempts draining after a scheduler-stop failure and reports non-clean cleanup', async () => {
		stop.mockImplementation(() => {
			throw new Error('fixture-private-payload');
		});
		await controller.onModuleDestroy();
		expect(() => controller.onApplicationShutdown()).toThrow();
		expect(errorLog).toHaveBeenCalledWith('Batch scheduler stop failed');
	});
	it('uses a nonzero emergency exit only if the total cleanup deadline expires', async () => {
		const exit = jest.spyOn(process, 'exit').mockImplementation(() => undefined as never);
		await controller.onModuleDestroy();
		expect(exit).not.toHaveBeenCalled();
		await jest.advanceTimersByTimeAsync(60);
		expect(exit).toHaveBeenCalledTimes(1);
		expect(exit).toHaveBeenCalledWith(1);
		controller.onApplicationShutdown();
	});
});
