import { NestFactory } from '@nestjs/core';
import { BatchModule } from './batch.module';
import { ShutdownSignal } from '@nestjs/common';

async function bootstrap() {
	const app = await NestFactory.create(BatchModule);
	app.enableShutdownHooks([ShutdownSignal.SIGTERM, ShutdownSignal.SIGINT]);
	try {
		await app.listen(process.env.PORT_BATCH ?? 3000);
	} catch (error) {
		await app.close();
		throw error;
	}
}
void bootstrap().catch(() => {
	console.error('Batch startup failed; check configuration and dependency readiness');
	process.exitCode = 1;
});
