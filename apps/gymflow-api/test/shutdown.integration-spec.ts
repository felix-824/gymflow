import { ChildProcess, fork } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

interface Event {
	name: string;
	port?: number;
	term?: number;
	int?: number;
	connected?: number;
	cronStopped?: boolean;
	ready?: boolean;
}
interface OwnedChild {
	child: ChildProcess;
	events: string;
	output: () => string;
	exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
	ended: () => boolean;
}

// Real OS signals on POSIX. Windows kill(SIGTERM/SIGINT) is an unconditional kill;
// emit those Node events through IPC there to test the actual registered Nest handlers.
describe('actual API/batch entrypoints through isolated signal shutdown', () => {
	let mongo: MongoMemoryServer,
		owned: string,
		sequence = 0;
	const children: OwnedChild[] = [];
	beforeAll(async () => {
		owned = await mkdtemp(path.join(tmpdir(), 'gymflow-shutdown-test-'));
		mongo = await MongoMemoryServer.create({
			binary: { version: '8.2.6', downloadDir: path.resolve('.tmp/mongodb-binaries') },
			instance: { ip: '127.0.0.1' },
		});
	});
	afterEach(async () => {
		for (const item of children.splice(0)) {
			if (!item.ended()) item.child.kill('SIGKILL');
			await item.exited;
		}
	});
	afterAll(async () => {
		await mongo?.stop();
		if (owned && path.dirname(owned) === tmpdir()) await rm(owned, { recursive: true, force: true });
	});
	function events(item: OwnedChild): Event[] {
		return existsSync(item.events)
			? readFileSync(item.events, 'utf8')
					.trim()
					.split('\n')
					.filter(Boolean)
					.map((line: string) => JSON.parse(line) as Event)
			: [];
	}
	async function waitFor(item: OwnedChild, name: string): Promise<Event> {
		const limit = Date.now() + 20000;
		while (Date.now() < limit) {
			const result = events(item).find((event) => event.name === name);
			if (result) return result;
			if (item.ended()) throw new Error('Owned child exited before ' + name + ': ' + item.output());
			await new Promise((resolve) => setTimeout(resolve, 15));
		}
		throw new Error('Owned child timed out waiting for ' + name + ': ' + item.output());
	}
	async function start(kind: 'api' | 'batch', mode = 'normal'): Promise<OwnedChild> {
		const id = ++sequence;
		const eventPath = path.join(owned, id + '.jsonl');
		const env = {
			...process.env,
			NODE_ENV: 'test',
			PORT_API: '0',
			PORT_BATCH: '0',
			SHUTDOWN_TEST_KIND: kind,
			SHUTDOWN_TEST_MODE: mode,
			SHUTDOWN_TEST_EVENTS: eventPath,
			SHUTDOWN_TEST_URI: mongo.getUri('shutdown_' + id),
			UPLOAD_ROOT: path.join(owned, 'uploads-' + id),
			SECRET_TOKEN: 'owned-shutdown-access-fixture-key-32bytes',
			SECRET_REFRESH_TOKEN: 'owned-shutdown-refresh-fixture-key-32bytes',
			AUTH_ALLOWED_ORIGINS: 'https://fixture.example',
			BATCH_DRAIN_TIMEOUT_MS: mode === 'drain-timeout' ? '120' : '2000',
			BATCH_SHUTDOWN_TIMEOUT_MS: mode === 'hung-cleanup' ? '2500' : '5000',
		};
		delete env['MONGO_PROD'];
		delete env['MONGO_DEV'];
		const child = fork(path.join(__dirname, 'fixtures/shutdown-child.cjs'), [], {
			cwd: path.resolve(__dirname, '../../..'),
			env,
			execArgv: [],
			silent: true,
		});
		let output = '',
			ended = false;
		child.stdout?.on('data', (data: Buffer) => {
			output += data.toString();
		});
		child.stderr?.on('data', (data: Buffer) => {
			output += data.toString();
		});
		const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
			child.once('error', reject);
			child.once('exit', (code, signal) => {
				ended = true;
				resolve({ code, signal });
			});
		});
		const item = { child, events: eventPath, output: () => output, exited, ended: () => ended };
		children.push(item);
		const ready = await waitFor(item, 'ready');
		expect(ready.term).toBe(1);
		expect(ready.int).toBe(1);
		return item;
	}
	function signal(item: OwnedChild, name: 'SIGTERM' | 'SIGINT') {
		if (process.platform === 'win32') item.child.send({ signal: name });
		else item.child.kill(name);
	}
	async function finish(item: OwnedChild) {
		let timer: NodeJS.Timeout | undefined;
		try {
			return await Promise.race([
				item.exited,
				new Promise<never>((_resolve, reject) => {
					timer = setTimeout(() => reject(new Error('Owned process failed to exit: ' + item.output())), 10000);
				}),
			]);
		} finally {
			clearTimeout(timer);
		}
	}
	it.each(['SIGTERM', 'SIGINT'] as const)(
		'API %s drains through Apollo, closes Mongo and ignores another signal',
		async (name) => {
			const item = await start('api');
			const base = 'http://127.0.0.1:' + events(item).find((event) => event.name === 'ready')!.port;
			await request(base).get('/ready').set('Connection', 'close').expect(200);
			const held = request(base)
				.post('/graphql')
				.send({ query: '{ hold }' })
				.set('Connection', 'close')
				.then((response) => response);
			await waitFor(item, 'http-start');
			signal(item, name);
			await waitFor(item, 'listener-closing');
			signal(item, name === 'SIGTERM' ? 'SIGINT' : 'SIGTERM');
			await expect(request(base).get('/health').set('Connection', 'close')).rejects.toThrow();
			expect(item.ended()).toBe(false);
			expect(events(item).some((event) => event.name === 'mongo-close-attempted')).toBe(false);
			item.child.send('release-http');
			expect((await held).status).toBe(200);
			const exit = await finish(item);
			const log = events(item);
			expect(log.find((event) => event.name === 'http-finished')?.connected).toBe(1);
			expect(log.find((event) => event.name === 'resources-closed')?.connected).toBe(0);
			expect(log.find((event) => event.name === 'before')?.ready).toBe(false);
			expect(log.filter((event) => event.name === 'before')).toHaveLength(1);
			expect(log.filter((event) => event.name === 'mongo-close-attempted')).toHaveLength(1);
			expect(log.findIndex((event) => event.name === 'http-closed')).toBeLessThan(
				log.findIndex((event) => event.name === 'mongo-closed'),
			);
			expect(item.output()).not.toContain('Error happened during shutdown');
			if (process.platform !== 'win32') expect(exit.signal).toBe(name);
		},
	);
	it('API reports lifecycle cleanup failure with exit 1 after Mongo close', async () => {
		const item = await start('api', 'cleanup-failure');
		signal(item, 'SIGTERM');
		expect((await finish(item)).code).toBe(1);
		expect(events(item).find((event) => event.name === 'resources-closed')?.connected).toBe(0);
		expect(item.output()).toContain('Owned shutdown cleanup failure');
	});
	it('API uses the installed Apollo ten-second drain limit for an unfinished request', async () => {
		const item = await start('api');
		const base = 'http://127.0.0.1:' + events(item).find((event) => event.name === 'ready')!.port;
		const aborted = request(base)
			.post('/graphql')
			.send({ query: '{ hold }' })
			.set('Connection', 'close')
			.then(
				() => false,
				() => true,
			);
		await waitFor(item, 'http-start');
		const began = Date.now();
		signal(item, 'SIGTERM');
		await waitFor(item, 'listener-closing');
		expect(await aborted).toBe(true);
		await finish(item);
		expect(Date.now() - began).toBeGreaterThanOrEqual(8000);
		expect(Date.now() - began).toBeLessThan(20000);
		expect(events(item).some((event) => event.name === 'http-finished')).toBe(false);
		expect(events(item).find((event) => event.name === 'resources-closed')?.connected).toBe(0);
	});
	it.each(['SIGTERM', 'SIGINT'] as const)(
		'batch %s drains work with Mongo open, blocks new work and closes once',
		async (name) => {
			const item = await start('batch');
			item.child.send('start-work');
			await waitFor(item, 'work-start');
			signal(item, name);
			expect((await waitFor(item, 'batch-stopping')).cronStopped).toBe(true);
			signal(item, name === 'SIGTERM' ? 'SIGINT' : 'SIGTERM');
			item.child.send('new-work');
			await waitFor(item, 'admission-checked');
			expect(events(item).some((event) => event.name === 'unexpected-new-work')).toBe(false);
			expect(events(item).some((event) => event.name === 'mongo-close-attempted')).toBe(false);
			item.child.send('release-work');
			await finish(item);
			const log = events(item);
			expect(log.find((event) => event.name === 'work-finished')?.connected).toBe(1);
			expect(log.find((event) => event.name === 'resources-closed')?.connected).toBe(0);
			expect(log.filter((event) => event.name === 'batch-stopping')).toHaveLength(1);
			expect(log.filter((event) => event.name === 'mongo-close-attempted')).toHaveLength(1);
		},
	);
	it('batch exits after idle termination without starting any job', async () => {
		const item = await start('batch');
		signal(item, 'SIGTERM');
		await finish(item);
		expect(events(item).some((event) => event.name === 'work-start')).toBe(false);
		expect(events(item).find((event) => event.name === 'resources-closed')?.connected).toBe(0);
	});
	it('batch drain timeout still attempts Mongo cleanup and exits 1', async () => {
		const item = await start('batch', 'drain-timeout');
		item.child.send('start-work');
		await waitFor(item, 'work-start');
		signal(item, 'SIGTERM');
		expect((await finish(item)).code).toBe(1);
		expect(events(item).find((event) => event.name === 'resources-closed')?.connected).toBe(0);
		expect(item.output()).toContain('Batch drain timeout exceeded');
	});
	it('batch failed in-flight work exits 1 after cleanup without logging the payload', async () => {
		const item = await start('batch');
		item.child.send('start-work');
		await waitFor(item, 'work-start');
		signal(item, 'SIGINT');
		await waitFor(item, 'batch-stopping');
		item.child.send('fail-work');
		expect((await finish(item)).code).toBe(1);
		expect(events(item).find((event) => event.name === 'resources-closed')?.connected).toBe(0);
		expect(item.output()).not.toContain('fixture-private-payload');
	});
	it('batch final deadline exits 1 only after attempting a deliberately hung Mongo close', async () => {
		const item = await start('batch', 'hung-cleanup');
		const began = Date.now();
		signal(item, 'SIGTERM');
		expect((await finish(item)).code).toBe(1);
		expect(events(item).some((event) => event.name === 'mongo-close-attempted')).toBe(true);
		expect(events(item).some((event) => event.name === 'resources-closed')).toBe(false);
		expect(item.output()).toContain('Batch shutdown deadline exceeded');
		expect(Date.now() - began).toBeLessThan(10000);
	});
});
