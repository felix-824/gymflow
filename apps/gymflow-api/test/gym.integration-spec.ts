import { fixtureAccessToken } from './auth-session.fixture';
import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { GraphQLModule, GraphQLSchemaHost } from '@nestjs/graphql';
import { ApolloDriver } from '@nestjs/apollo';
import { MongooseModule, getConnectionToken } from '@nestjs/mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection, Model, Types } from 'mongoose';
import { GraphQLInputObjectType, GraphQLObjectType } from 'graphql';
import { Server } from 'node:http';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import express from 'express';
import sharp from 'sharp';
import request from 'supertest';
import { graphqlUploadExpress } from 'graphql-upload';
import { ComponentsModule } from '../src/components/components.module';
import { GymService } from '../src/components/gym/gym.service';
import { AdminGym, AdminGyms, Gym, Gyms } from '../src/libs/dto/gym/gym';
import { GymStatus, GymLocation } from '../src/libs/enums/gym.enum';
import { Member } from '../src/libs/dto/member/member';
import { MemberType, MemberStatus } from '../src/libs/enums/member.enum';
import { trainerScheduleWeekdays } from '../src/libs/enums/trainer-schedule.enum';
import { GraphQLAuthContext } from '../src/libs/types/auth-context';
import { saveUploadedImages, uploadedImageHeaders } from '../src/libs/upload';
import { verifyUploadStorage } from '../src/libs/upload-storage';
import { IMAGE_UPLOAD_MAX_BYTES, PROGRAM_MAX_IMAGES } from '../src/libs/config';
import { dependency } from './helpers';

interface Result {
	data?: {
		createGym?: AdminGym;
		updateGymByAdmin?: AdminGym;
		getGyms?: Gyms;
		getGym?: Gym;
		getAllGymsByAdmin?: AdminGyms;
		getGymByAdmin?: AdminGym;
		imagesUploader?: string[];
	};
	errors?: { message: string; extensions?: { reason?: string } }[];
}

const publicFields =
	'_id gymName gymLocation gymAddress gymDesc gymImages gymPhone amenities openingHours{dayOfWeek isClosed openTime closeTime} createdAt updatedAt';
const adminFields = publicFields + ' gymStatus gymRevision deletedAt';
const create = 'mutation($input:GymInput!){createGym(input:$input){' + adminFields + '}}';
const update = 'mutation($input:GymUpdate!){updateGymByAdmin(input:$input){' + adminFields + '}}';
const list = 'query($input:GymsInquiry!){getGyms(input:$input){list{' + publicFields + '} metaCounter{total}}}';
const detail = 'query($gymId:String!){getGym(gymId:$gymId){' + publicFields + '}}';
const adminList =
	'query($input:AllGymsInquiry!){getAllGymsByAdmin(input:$input){list{' + adminFields + '} metaCounter{total}}}';
const adminDetail = 'query($gymId:String!){getGymByAdmin(gymId:$gymId){' + adminFields + '}}';
const inquiry = { page: 1, limit: 10, search: {} };

// Own replica-set fixtures and upload root only: no AppModule, DatabaseModule, populated env or application URI.
describe('Gym foundation through real GraphQL, current-account auth, MongoDB and secure storage', () => {
	let app: INestApplication, mongo: MongoMemoryReplSet, connection: Connection, service: GymService;
	let gyms: Model<AdminGym>, members: Model<Member>, admin: Member, user: Member, trainer: Member;
	let owned: string, png: Buffer, baseImage: string;
	const previousRoot = process.env.UPLOAD_ROOT;
	const binaries = path.resolve('.tmp/mongodb-binaries');
	beforeAll(async () => {
		owned = await mkdtemp(path.join(tmpdir(), 'gymflow-gym-integration-'));
		process.env.UPLOAD_ROOT = owned;
		await verifyUploadStorage(owned);
		png = await sharp({ create: { width: 3, height: 2, channels: 3, background: 'red' } })
			.png()
			.toBuffer();
		[baseImage] = await saveUploadedImages(
			[{ filename: 'gym.png', mimetype: 'image/png', encoding: '7bit', createReadStream: () => Readable.from([png]) }],
			'gym',
			MemberType.ADMIN,
		);
		mongo = await MongoMemoryReplSet.create({
			binary: { version: '8.2.6', downloadDir: binaries },
			replSet: { count: 1, ip: '127.0.0.1', storageEngine: 'wiredTiger', dbName: 'gym_foundation_owned' },
		});
		const module = await Test.createTestingModule({
			imports: [
				MongooseModule.forRoot(mongo.getUri()),
				ComponentsModule,
				GraphQLModule.forRoot({
					driver: ApolloDriver,
					autoSchemaFile: true,
					context: ({ req, res }: GraphQLAuthContext) => ({ req, res }),
				}),
			],
		}).compile();
		app = module.createNestApplication({ logger: false });
		app.useGlobalPipes(new ValidationPipe());
		app.use(graphqlUploadExpress({ maxFileSize: IMAGE_UPLOAD_MAX_BYTES, maxFiles: PROGRAM_MAX_IMAGES }));
		app.use('/uploads', uploadedImageHeaders, express.static(owned));
		await app.init();
		connection = module.get<Connection>(getConnectionToken());
		await Promise.all(Object.values(connection.models).map((model) => model.init()));
		gyms = connection.model<AdminGym>('Gym');
		members = connection.model<Member>('Member');
		service = module.get(GymService);
	});
	afterAll(async () => {
		await app?.close();
		await mongo?.stop();
		if (previousRoot === undefined) delete process.env.UPLOAD_ROOT;
		else process.env.UPLOAD_ROOT = previousRoot;
		if (owned && path.dirname(owned) === tmpdir() && path.basename(owned).startsWith('gymflow-gym-integration-'))
			await rm(owned, { recursive: true, force: true });
	});
	beforeEach(async () => {
		await Promise.all([gyms.deleteMany({}), members.deleteMany({}), connection.model('AuthSession').deleteMany({})]);
		[admin, user, trainer] = await members.create(
			[MemberType.ADMIN, MemberType.USER, MemberType.TRAINER].map((memberType, index) => ({
				memberType,
				memberNick: 'gym-actor-' + index,
				memberPhone: 'gym-phone-' + index,
				memberPassword: 'fixture-only',
			})),
		);
	});
	async function gql(
		query: string,
		variables: Record<string, unknown>,
		actor: Member | null = admin,
		token?: string,
	): Promise<Result> {
		const req = request(app.getHttpServer() as Server)
			.post('/graphql')
			.set('Apollo-Require-Preflight', 'true');
		if (actor || token) req.set('Authorization', 'Bearer ' + (token ?? (await fixtureAccessToken(actor!, app))));
		return (await req.send({ query, variables })).body as Result;
	}
	const input = (extra: object = {}) => ({
		gymName: ' Owned Gym ',
		gymLocation: GymLocation.SEOUL,
		gymAddress: ' Owned Seoul address ',
		gymImages: [baseImage],
		...extra,
	});
	const seed = (extra: object = {}) => gyms.create(input(extra));
	async function edit(record: AdminGym, extra: object = {}) {
		return gql(update, { input: { _id: String(record._id), expectedRevision: record.gymRevision, ...extra } });
	}
	async function upload(
		actor: Member | null = admin,
		bytes = png,
		filename = 'gym.png',
		mime = 'image/png',
		target = 'gym',
	) {
		const req = request(app.getHttpServer() as Server)
			.post('/graphql')
			.set('Apollo-Require-Preflight', 'true');
		if (actor) req.set('Authorization', 'Bearer ' + (await fixtureAccessToken(actor, app)));
		return (
			await req
				.field(
					'operations',
					JSON.stringify({
						query: 'mutation($files:[Upload!]!,$target:String!){imagesUploader(files:$files,target:$target)}',
						variables: { files: [null], target },
					}),
				)
				.field('map', JSON.stringify({ 0: ['variables.files.0'] }))
				.attach('0', bytes, { filename, contentType: mime })
		).body as Result;
	}
	it.each(['guest', 'USER', 'TRAINER', 'BLOCK', 'DELETE'])(
		'denies %s on every admin endpoint and preserves storage',
		async (kind) => {
			const record = await seed();
			const actor = kind === 'guest' ? null : kind === 'USER' ? user : kind === 'TRAINER' ? trainer : admin;
			if (kind === 'BLOCK' || kind === 'DELETE') await members.updateOne({ _id: admin._id }, { memberStatus: kind });
			const before = JSON.stringify(await gyms.find({}).lean());
			for (const [query, variables] of [
				[adminList, { input: inquiry }],
				[adminDetail, { gymId: String(record._id) }],
				[create, { input: input() }],
				[update, { input: { _id: String(record._id), expectedRevision: 0, gymName: 'Forbidden change' } }],
			] as const)
				expect((await gql(query, variables, actor)).errors).toBeDefined();
			if (actor) {
				await expect(service.createGym(actor._id, input())).rejects.toThrow('active ADMIN');
				await expect(service.getAllGymsByAdmin(actor._id, inquiry)).rejects.toThrow('active ADMIN');
				await expect(service.getGymByAdmin(actor._id, String(record._id))).rejects.toThrow('active ADMIN');
				await expect(
					service.updateGymByAdmin(actor._id, { _id: String(record._id), expectedRevision: 0 }),
				).rejects.toThrow('active ADMIN');
			}
			expect(JSON.stringify(await gyms.find({}).lean())).toBe(before);
		},
	);
	it('reloads the current role instead of trusting a formerly ADMIN credential', async () => {
		const token = await fixtureAccessToken(admin, app);
		await members.updateOne({ _id: admin._id }, { memberType: MemberType.USER });
		expect((await gql(create, { input: input() }, null, token)).errors).toBeDefined();
		expect(await gyms.countDocuments()).toBe(0);
	});
	it('creates only PAUSED, projects admin detail, and canonicalizes the supplied week', async () => {
		const openingHours = trainerScheduleWeekdays.map((dayOfWeek) => ({ dayOfWeek, isClosed: true })).reverse();
		const result = await gql(create, {
			input: input({ openingHours, gymDesc: ' Gym description ', gymPhone: ' 02-1234-5678 ' }),
		});
		expect(result.errors).toBeUndefined();
		const record = result.data!.createGym!;
		expect(record).toMatchObject({
			gymName: 'Owned Gym',
			gymAddress: 'Owned Seoul address',
			gymStatus: GymStatus.PAUSED,
			gymRevision: 0,
			deletedAt: null,
			gymPhone: '02-1234-5678',
			gymDesc: 'Gym description',
			amenities: [],
		});
		expect(record.openingHours!.map((day) => day.dayOfWeek)).toEqual(trainerScheduleWeekdays);
		expect((await gql(adminDetail, { gymId: String(record._id) })).data!.getGymByAdmin).toEqual(record);
	});
	it.each(['gymStatus', 'gymRevision', 'deletedAt', 'createdAt', 'updatedAt', '__v'])(
		'rejects create server-field injection: %s',
		async (field) => {
			expect((await gql(create, { input: input({ [field]: 'injected' }) })).errors).toBeDefined();
			await expect(service.createGym(admin._id, dependency(input({ [field]: 'injected' })))).rejects.toThrow(
				'input fields',
			);
			expect(await gyms.countDocuments()).toBe(0);
		},
	);
	it('exposes public ACTIVE only, hides admin/internal fields at schema and service boundaries', async () => {
		const active = await seed({ gymStatus: GymStatus.ACTIVE });
		await seed({ gymStatus: GymStatus.PAUSED });
		await seed({ gymStatus: GymStatus.DELETE, deletedAt: new Date() });
		const result = await gql(list, { input: inquiry }, null);
		expect(result.errors).toBeUndefined();
		expect(result.data!.getGyms!.metaCounter).toEqual([{ total: 1 }]);
		expect(String(result.data!.getGyms!.list[0]._id)).toBe(String(active._id));
		expect((await gql(detail, { gymId: String(active._id) }, null)).errors).toBeUndefined();
		const direct = await service.getGym(String(active._id));
		for (const field of ['gymStatus', 'gymRevision', 'deletedAt', '__v']) expect(direct).not.toHaveProperty(field);
		const schema = app.get(GraphQLSchemaHost).schema;
		const fields = (schema.getType('Gym') as GraphQLObjectType).getFields();
		for (const field of ['gymStatus', 'gymRevision', 'deletedAt', '__v']) expect(fields[field]).toBeUndefined();
		expect((schema.getType('GymInput') as GraphQLInputObjectType).getFields().gymStatus).toBeUndefined();
		expect(schema.getMutationType()!.getFields().removeGymByAdmin).toBeUndefined();
		expect((await gql(adminList, { input: inquiry })).data!.getAllGymsByAdmin!.metaCounter).toEqual([{ total: 3 }]);
	});
	it.each([GymStatus.PAUSED, GymStatus.DELETE])(
		'public %s detail is NotFound; admin detail remains accessible',
		async (gymStatus) => {
			const record = await seed({ gymStatus });
			expect((await gql(detail, { gymId: String(record._id) }, null)).errors?.[0].message).toBe('Gym not found');
			expect((await gql(adminDetail, { gymId: String(record._id) })).errors).toBeUndefined();
		},
	);
	it('rejects malformed/missing arguments and distinguishes valid nonexistent IDs', async () => {
		for (const query of [detail, adminDetail]) {
			expect((await gql(query, { gymId: '../bad' })).errors?.[0].message).toBe('Invalid identifier');
			expect((await gql(query, { gymId: String(new Types.ObjectId()) })).errors?.[0].message).toBe('Gym not found');
			expect((await gql(query, {})).errors).toBeDefined();
		}
	});
	it('returns exact empty results for both lists and out-of-range pages', async () => {
		expect((await gql(list, { input: inquiry }, null)).data!.getGyms).toEqual({
			list: [],
			metaCounter: [{ total: 0 }],
		});
		expect((await gql(adminList, { input: inquiry })).data!.getAllGymsByAdmin).toEqual({
			list: [],
			metaCounter: [{ total: 0 }],
		});
		await seed({ gymStatus: GymStatus.ACTIVE });
		expect((await gql(list, { input: { ...inquiry, page: 2, limit: 1 } }, null)).data!.getGyms).toEqual({
			list: [],
			metaCounter: [{ total: 1 }],
		});
	});
	it('matches literal escaped names, location OR, amenities ALL and filter groups AND before pagination', async () => {
		const date = new Date('2026-01-01');
		const first = await seed({
			gymName: 'Iron .* Gym',
			gymStatus: GymStatus.ACTIVE,
			amenities: ['WIFI', 'SHOWER'],
			createdAt: date,
		});
		const second = await seed({
			gymName: 'Iron .* Busan',
			gymLocation: GymLocation.BUSAN,
			gymStatus: GymStatus.ACTIVE,
			amenities: ['WIFI', 'SHOWER'],
			createdAt: date,
		});
		await seed({
			gymName: 'Iron Ordinary',
			gymLocation: GymLocation.BUSAN,
			gymStatus: GymStatus.ACTIVE,
			amenities: ['WIFI'],
			createdAt: date,
		});
		await seed({
			gymName: 'Iron .* Hidden',
			gymStatus: GymStatus.PAUSED,
			amenities: ['WIFI', 'SHOWER'],
			createdAt: date,
		});
		const search = { text: '.*', locationList: ['SEOUL', 'BUSAN'], amenities: ['WIFI', 'SHOWER'] };
		const result = await gql(list, { input: { page: 1, limit: 1, search } }, null);
		expect(result.errors).toBeUndefined();
		expect(result.data!.getGyms!.metaCounter).toEqual([{ total: 2 }]);
		expect(String(result.data!.getGyms!.list[0]._id)).toBe(String(second._id));
		expect(String((await gql(list, { input: { page: 2, limit: 1, search } }, null)).data!.getGyms!.list[0]._id)).toBe(
			String(first._id),
		);
		expect(
			(await gql(list, { input: { ...inquiry, search: { ...search, locationList: ['DAEGU'] } } }, null)).data!.getGyms!
				.metaCounter,
		).toEqual([{ total: 0 }]);
		expect(
			(await gql(list, { input: { ...inquiry, search: { text: 'IRON', locationList: [], amenities: [] } } }, null))
				.data!.getGyms!.metaCounter,
		).toEqual([{ total: 3 }]);
		expect(
			(await gql(adminList, { input: { ...inquiry, search: { gymStatus: GymStatus.PAUSED } } })).data!
				.getAllGymsByAdmin!.metaCounter,
		).toEqual([{ total: 1 }]);
	});
	it('supports the two sort fields in both directions with stable ID ties', async () => {
		const first = await seed({
			gymStatus: GymStatus.ACTIVE,
			createdAt: new Date('2026-01-01'),
			updatedAt: new Date('2026-01-01'),
		});
		await seed({ gymStatus: GymStatus.ACTIVE, createdAt: new Date('2026-02-01'), updatedAt: new Date('2026-02-01') });
		for (const sort of ['createdAt', 'updatedAt']) {
			const records = (await gql(list, { input: { ...inquiry, sort, direction: 'ASC' } }, null)).data!.getGyms!.list;
			expect(String(records[0]._id)).toBe(String(first._id));
			expect(
				(await gql(list, { input: { ...inquiry, sort, direction: 'DESC' } }, null)).data!.getGyms!.list.map(
					(record) => record._id,
				),
			).toEqual(records.map((record) => record._id).reverse());
		}
	});
	it.each([
		{ page: 0 },
		{ limit: 101 },
		{ sort: 'gymName' },
		{ direction: 'UNKNOWN' },
		{ search: null },
		{ search: { text: 'x'.repeat(101) } },
		{ search: { locationList: ['SEOUL', 'SEOUL'] } },
		{ search: { amenities: ['WIFI', 'WIFI'] } },
		{ search: { gymStatus: 'PAUSED' } },
	])('rejects malformed or injected public inquiry %#', async (patch) => {
		expect((await gql(list, { input: { ...inquiry, ...patch } }, null)).errors).toBeDefined();
	});
	it('increments exactly once on normal and accepted no-op updates; omitted values survive and nullable values clear', async () => {
		let record: AdminGym = await seed({
			gymDesc: 'Description',
			gymPhone: '02-1234-5678',
			amenities: ['WIFI'],
			openingHours: trainerScheduleWeekdays.map((dayOfWeek) => ({
				dayOfWeek,
				isClosed: false,
				openTime: '09:00',
				closeTime: '21:00',
			})),
		});
		let result = await edit(record, { gymName: ' New name ' });
		expect(result.errors).toBeUndefined();
		record = result.data!.updateGymByAdmin!;
		expect(record).toMatchObject({
			gymName: 'New name',
			gymRevision: 1,
			gymDesc: 'Description',
			gymPhone: '02-1234-5678',
			amenities: ['WIFI'],
		});
		result = await edit(record);
		expect(result.data!.updateGymByAdmin!.gymRevision).toBe(2);
		result = await edit(result.data!.updateGymByAdmin!, {
			gymDesc: null,
			gymPhone: null,
			openingHours: null,
			amenities: [],
		});
		expect(result.data!.updateGymByAdmin).toMatchObject({
			gymRevision: 3,
			gymDesc: null,
			gymPhone: null,
			openingHours: null,
			amenities: [],
			deletedAt: null,
		});
	});
	it('requires expectedRevision, rejects stale writes and protects required/server fields atomically', async () => {
		const record = await seed();
		for (const patch of [
			{ expectedRevision: undefined },
			{ expectedRevision: null },
			{ expectedRevision: -1 },
			{ expectedRevision: 0.5 },
			{ expectedRevision: 2147483647 },
			{ gymName: null },
			{ gymAddress: null },
			{ gymLocation: null },
			{ amenities: null },
			{ gymImages: [] },
			{ gymImages: null },
			{ gymStatus: null },
			{ deletedAt: new Date().toISOString() },
			{ gymRevision: 999 },
			{ __v: 999 },
		]) {
			expect((await edit(record, patch)).errors).toBeDefined();
			expect((await gyms.findById(record._id).lean())!.gymRevision).toBe(0);
		}
		expect((await edit(record, { expectedRevision: 1 })).errors?.[0].message).toContain('Gym has changed');
	});
	it('allows one concurrent edit and rejects the stale competitor without losing the winning revision', async () => {
		const record = await seed();
		const results = await Promise.all([
			edit(record, { gymName: 'First update' }),
			edit(record, { gymName: 'Second update' }),
		]);
		expect(results.filter((result) => !result.errors)).toHaveLength(1);
		expect(results.filter((result) => result.errors)).toHaveLength(1);
		expect((await gyms.findById(record._id).lean())!.gymRevision).toBe(1);
	});
	it.each([GymStatus.ACTIVE, GymStatus.PAUSED])(
		'supports lifecycle ending at DELETE from %s without physical deletion',
		async (initial) => {
			let record: AdminGym = await seed({ gymStatus: initial });
			for (const gymStatus of [
				initial === GymStatus.ACTIVE ? GymStatus.PAUSED : GymStatus.ACTIVE,
				initial,
				GymStatus.DELETE,
			]) {
				const result = await edit(record, { gymStatus });
				expect(result.errors).toBeUndefined();
				expect(result.data!.updateGymByAdmin!.gymRevision).toBe(record.gymRevision + 1);
				record = result.data!.updateGymByAdmin!;
				expect(record.deletedAt !== null).toBe(gymStatus === GymStatus.DELETE);
			}
			for (const gymStatus of [GymStatus.ACTIVE, GymStatus.PAUSED, GymStatus.DELETE])
				expect((await edit(record, { gymStatus })).errors?.[0].message).toBe('Editable Gym not found');
			expect(await gyms.countDocuments()).toBe(1);
		},
	);
	it('rejects invalid weekly hours without persisting any partial changes', async () => {
		const record = await seed();
		const openingHours = trainerScheduleWeekdays.map((dayOfWeek) => ({
			dayOfWeek,
			isClosed: false,
			openTime: '22:00',
			closeTime: '06:00',
		}));
		expect((await edit(record, { gymName: 'Must not persist', openingHours })).errors).toBeDefined();
		expect((await gyms.findById(record._id).lean())!.gymName).toBe('Owned Gym');
	});
	it('requires existing safe Gym image paths and preserves old files through replacement and soft deletion', async () => {
		const record = await seed();
		const original = await readFile(path.join(owned, 'gym', path.basename(baseImage)));
		for (const gymImages of [
			['https://external.test/a.png'],
			['uploads/gym/../a.png'],
			[baseImage, baseImage],
			['uploads/gym/10000000-0000-4000-8000-000000000001.png'],
		])
			expect((await edit(record, { gymImages })).errors).toBeDefined();
		const uploaded = await upload();
		expect(uploaded.errors).toBeUndefined();
		const replaced = await edit(record, { gymImages: uploaded.data!.imagesUploader });
		expect(replaced.errors).toBeUndefined();
		expect((await edit(replaced.data!.updateGymByAdmin!, { gymStatus: GymStatus.DELETE })).errors).toBeUndefined();
		expect(await readFile(path.join(owned, 'gym', path.basename(baseImage)))).toEqual(original);
	});
	it('permits ADMIN multipart Gym uploads and public image serving with nosniff', async () => {
		const result = await upload();
		expect(result.errors).toBeUndefined();
		const image = result.data!.imagesUploader![0];
		expect(image).toMatch(/^uploads\/gym\/[a-f0-9-]+\.png$/);
		const response = await request(app.getHttpServer() as Server).get('/' + image);
		expect(response.status).toBe(200);
		expect(response.headers['x-content-type-options']).toBe('nosniff');
		expect((await gql(create, { input: input({ gymImages: [image] }) })).errors).toBeUndefined();
		expect(await readdir(path.join(owned, '.tmp'))).toEqual([]);
	});
	it.each(['guest', 'USER', 'TRAINER', 'BLOCK'])('rejects %s Gym uploads without publishing files', async (kind) => {
		const before = await readdir(path.join(owned, 'gym'));
		if (kind === 'BLOCK') await members.updateOne({ _id: admin._id }, { memberStatus: MemberStatus.BLOCK });
		const actor = kind === 'guest' ? null : kind === 'USER' ? user : kind === 'TRAINER' ? trainer : admin;
		expect((await upload(actor)).errors).toBeDefined();
		expect(await readdir(path.join(owned, 'gym'))).toEqual(before);
	});
	it.each([
		['invalid MIME', 'gym.png', 'application/octet-stream', 'png'],
		['extension mismatch', 'gym.jpg', 'image/png', 'png'],
		['SVG', 'gym.svg', 'image/svg+xml', '<svg/>'],
		['GIF', 'gym.gif', 'image/gif', 'GIF89a'],
		['corrupt content', 'gym.png', 'image/png', 'not an image'],
	])('rejects %s through the shared Gym upload boundary', async (_name, filename, mime, content) => {
		const before = await readdir(path.join(owned, 'gym'));
		expect((await upload(admin, content === 'png' ? png : Buffer.from(content), filename, mime)).errors).toBeDefined();
		expect(await readdir(path.join(owned, 'gym'))).toEqual(before);
		expect(await readdir(path.join(owned, '.tmp'))).toEqual([]);
	});
	it('creates only the approved nonunique Gym performance index', async () => {
		const indexes = await gyms.collection.indexes();
		expect(indexes.map((index) => index.key)).toEqual([{ _id: 1 }, { gymStatus: 1, createdAt: -1, _id: -1 }]);
		expect(indexes[1].unique).not.toBe(true);
	});
});
