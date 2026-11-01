// Owned test process only. Actual entrypoint + Nest/Express/Mongoose lifecycle;
// substitute only the root business module so no .env/application DB/backfill loads.
const fs = require('node:fs');
const path = require('node:path');
const ModuleLoader = require('node:module');
const root = path.resolve(__dirname, '../../../..');
require('ts-node').register({ project: path.join(root, 'tsconfig.json'), transpileOnly: true });
require('tsconfig-paths/register');
require('reflect-metadata');
const { Module, Controller, Get, Injectable } = require('@nestjs/common');
const { NestFactory, HttpAdapterHost } = require('@nestjs/core');
const { MongooseModule, getConnectionToken } = require('@nestjs/mongoose');
const { ConfigService } = require('@nestjs/config');
const { ScheduleModule, SchedulerRegistry } = require('@nestjs/schedule');
const { GraphQLModule, Query, Resolver } = require('@nestjs/graphql');
const { graphqlOptions } = require('../../src/libs/graphql.config');
const { OperationsService } = require('../../src/operations.service');
const { OperationsController } = require('../../src/operations.controller');
const { BatchController } = require('../../../gymflow-batch/src/batch.controller');
const { BatchService } = require('../../../gymflow-batch/src/batch.service');
// Keep real registered cron jobs deterministic instead of racing wall-clock seconds 00/20/40.
for (const name of ['batchRollback', 'batchTopPrograms', 'batchTopTrainers']) {
	const method = BatchController.prototype[name];
	const options = Reflect.getMetadata('SCHEDULE_CRON_OPTIONS', method);
	Reflect.defineMetadata('SCHEDULE_CRON_OPTIONS', { ...options, cronTime: new Date(Date.now() + 86400000) }, method);
}
const kind = process.env.SHUTDOWN_TEST_KIND;
const mode = process.env.SHUTDOWN_TEST_MODE;
const events = process.env.SHUTDOWN_TEST_EVENTS;
if (!/^mongodb:\/\/127\.0\.0\.1:\d+\/shutdown_[a-z\d_]+(?:\?|$)/i.test(process.env.SHUTDOWN_TEST_URI ?? ''))
	throw new Error('Shutdown fixture requires an owned loopback test database');
const record = (name, extra = {}) => fs.appendFileSync(events, JSON.stringify({ name, ...extra }) + '\n');
process.on('uncaughtException', (error) => {
	record('fixture-error', { message: error.message });
	process.exit(1);
});
let finishHttp, finishWork, failWork;
let connection, app;
class Requests {
	async hold() {
		record('http-start');
		await new Promise((resolve) => {
			finishHttp = resolve;
		});
		await connection.db.command({ ping: 1 });
		record('http-finished', { connected: connection.readyState });
		return 'finished';
	}
}
Controller()(Requests);
Get('/hold')(Requests.prototype, 'hold', Object.getOwnPropertyDescriptor(Requests.prototype, 'hold'));
class Queries {
	hold() {
		return new Requests().hold();
	}
}
Resolver()(Queries);
Query(() => String)(Queries.prototype, 'hold', Object.getOwnPropertyDescriptor(Queries.prototype, 'hold'));
class Probe {
	async beforeApplicationShutdown() {
		record('before', kind === 'api' ? { ready: await app.get(OperationsService).isReady() } : {});
	}
	onApplicationShutdown() {
		record('resources-closed', { connected: connection.readyState });
		if (mode === 'cleanup-failure') throw new Error('Owned shutdown cleanup failure');
	}
}
Injectable()(Probe);
const service = {
	batchRollback: async () => {
		record('work-start');
		await new Promise((resolve, reject) => {
			finishWork = resolve;
			failWork = reject;
		});
		await connection.db.command({ ping: 1 });
		record('work-finished', { connected: connection.readyState });
	},
	batchTopPrograms: async () => record('unexpected-new-work'),
	batchTopTrainers: async () => record('unexpected-new-work'),
	getHello: () => 'Owned shutdown fixture',
};
class FixtureModule {}
Module({
	imports: [
		MongooseModule.forRoot(process.env.SHUTDOWN_TEST_URI, { autoIndex: false, autoCreate: false }),
		...(kind === 'batch' ? [ScheduleModule.forRoot()] : [GraphQLModule.forRoot(graphqlOptions(false))]),
	],
	controllers: kind === 'api' ? [Requests, OperationsController] : [BatchController],
	providers: [
		Probe,
		...(kind === 'api' ? [OperationsService, Queries] : [{ provide: BatchService, useValue: service }]),
		{ provide: ConfigService, useValue: new ConfigService() },
	],
})(FixtureModule);
const load = ModuleLoader._load;
ModuleLoader._load = function (request, parent, ...rest) {
	if (
		(request === './app.module' && parent?.filename === path.join(root, 'apps/gymflow-api/src/main.ts')) ||
		(request === './batch.module' && parent?.filename === path.join(root, 'apps/gymflow-batch/src/main.ts'))
	)
		return kind === 'api' ? { AppModule: FixtureModule } : { BatchModule: FixtureModule };
	return load.call(this, request, parent, ...rest);
};
const create = NestFactory.create.bind(NestFactory);
NestFactory.create = async (...args) => {
	app = await create(...args);
	connection = app.get(getConnectionToken());
	const close = connection.close.bind(connection);
	connection.close = async (...args) => {
		record('mongo-close-attempted');
		if (mode === 'hung-cleanup') return new Promise(() => {});
		await close(...args);
		record('mongo-closed');
	};
	if (kind === 'batch') {
		const controller = app.get(BatchController);
		const destroy = controller.onModuleDestroy.bind(controller);
		controller.onModuleDestroy = () => {
			const result = destroy();
			record('batch-stopping', {
				cronStopped: [...app.get(SchedulerRegistry).getCronJobs().values()].every((job) => !job.running),
			});
			return result;
		};
	}
	const adapter = app.get(HttpAdapterHost).httpAdapter;
	const server = app.getHttpServer();
	const closeServer = server.close.bind(server);
	server.close = (...args) => {
		record('listener-closing');
		return closeServer(...args);
	};
	const closeHttp = adapter.close.bind(adapter);
	adapter.close = async () => {
		record('http-closing');
		await closeHttp();
		record('http-closed');
	};
	server.once('listening', () => {
		record('ready', {
			port: server.address().port,
			term: process.listenerCount('SIGTERM'),
			int: process.listenerCount('SIGINT'),
		});
	});
	return app;
};
process.on('message', (message) => {
	if (message === 'start-work') void app.get(BatchController).batchRollback();
	if (message === 'release-work') finishWork?.();
	if (message === 'fail-work') failWork?.(new Error('fixture-private-payload'));
	if (message === 'release-http') finishHttp?.();
	if (message === 'new-work')
		void app
			.get(BatchController)
			.batchTopPrograms()
			.then(() => record('admission-checked'));
	if (message?.signal) process.emit(message.signal, message.signal);
});
require(path.join(root, 'apps', 'gymflow-' + kind, 'src/main.ts'));
