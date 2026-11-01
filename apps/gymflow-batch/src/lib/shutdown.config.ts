import { ConfigService } from '@nestjs/config';

export function batchShutdownConfiguration(config: ConfigService): { drainMs: number; timeoutMs: number } {
	const duration = (key: string, fallback: number): number => {
		const value = config.get<string | number>(key) ?? fallback;
		if (
			!/^\d+$/.test(String(value)) ||
			!Number.isSafeInteger(Number(value)) ||
			Number(value) < 1 ||
			Number(value) > 300000
		)
			throw new Error('Batch shutdown durations must be integers between 1 and 300000 milliseconds');
		return Number(value);
	};
	const drainMs = duration('BATCH_DRAIN_TIMEOUT_MS', 30000);
	const timeoutMs = duration('BATCH_SHUTDOWN_TIMEOUT_MS', 60000);
	if (drainMs >= timeoutMs) throw new Error('Batch drain timeout must be shorter than the total shutdown timeout');
	return { drainMs, timeoutMs };
}
