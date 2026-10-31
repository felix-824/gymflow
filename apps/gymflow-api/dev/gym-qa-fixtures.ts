import 'reflect-metadata';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync, openSync, closeSync, unlinkSync } from 'node:fs';
import { readFile, lstat } from 'node:fs/promises';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import { isDeepStrictEqual } from 'node:util';
import { Module } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { getConnectionToken, getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Connection, Model, mongo, Types } from 'mongoose';
import { config as loadEnv } from 'dotenv';
import { ComponentsModule } from '../src/components/components.module';
import { GymService } from '../src/components/gym/gym.service';
import { ProgramService } from '../src/components/program/program.service';
import { AuthService } from '../src/components/auth/auth.service';
import { AdminGym } from '../src/libs/dto/gym/gym';
import { GymInput } from '../src/libs/dto/gym/gym.input';
import { ProgramInput } from '../src/libs/dto/program/program.input';
import { Member } from '../src/libs/dto/member/member';
import { MemberStatus, MemberType } from '../src/libs/enums/member.enum';
import { GymAmenity as A, GymLocation as L, GymStatus, GYM_IMAGE_PATH } from '../src/libs/enums/gym.enum';
import { ProgramCategory as C, ProgramLocation, ProgramType as T } from '../src/libs/enums/program.enum';
import { trainerScheduleWeekdays } from '../src/libs/enums/trainer-schedule.enum';
import { normalizeGym } from '../src/libs/gym.validation';
import { assertProgram } from '../src/libs/program.validation';
import { saveUploadedImages } from '../src/libs/upload';
import { uploadRoot } from '../src/libs/upload-storage';

export const fixtureMarker = 'Fictional GymFlow development venue.';
const memberMarker = 'Isolated GymFlow G4F development identity.';
export function fixtureIdentity(key: string): string {
	return createHash('sha256')
		.update('gymflow-g4f-v1:' + key)
		.digest('hex')
		.slice(0, 24);
}
export function fixtureRequestId(key: string): string {
	const value = createHash('sha256')
		.update('gymflow-g4f-v1:program:' + key)
		.digest('hex');
	return `${value.slice(0, 8)}-${value.slice(8, 12)}-4${value.slice(13, 16)}-8${value.slice(17, 20)}-${value.slice(20, 32)}`;
}
export function requireDevelopmentTarget(env: NodeJS.ProcessEnv): string {
	try {
		if (env.NODE_ENV === 'production' || !env.MONGO_DEV) throw new Error();
		const development = new mongo.MongoClient(env.MONGO_DEV).options.dbName;
		const production = env.MONGO_PROD ? new mongo.MongoClient(env.MONGO_PROD).options.dbName : undefined;
		if (development !== 'GymFlow_dev' || production === development) throw new Error();
		return env.MONGO_DEV;
	} catch {
		throw new Error('QA fixtures require a non-production GymFlow_dev target isolated from production.');
	}
}
export function openingHours(): NonNullable<GymInput['openingHours']> {
	return trainerScheduleWeekdays.map((dayOfWeek, index) => ({
		dayOfWeek,
		isClosed: index === 6,
		openTime: index === 6 ? null : index === 5 ? '08:00' : '06:00',
		closeTime: index === 6 ? null : index === 5 ? '20:00' : '23:00',
	}));
}
export interface FixtureGym {
	key: string;
	status: GymStatus;
	input: GymInput;
}
export function gymPlan(images: string[]): FixtureGym[] {
	const rows = [
		[
			'aerin',
			'Aerin Movement Seongsu',
			L.SEOUL,
			'서울특별시 성동구 성수이로 24, 3층',
			[A.PARKING, A.SHOWER, A.LOCKER, A.WIFI, A.TOWEL],
			'A calm training space for considered strength work, small-group movement and steady progress.',
			5,
		],
		[
			'naru',
			'Naru Strength Yeonnam',
			L.SEOUL,
			'서울특별시 마포구 동교로 241, 2층',
			[A.PARKING, A.SHOWER],
			'Focused personal training and approachable strength sessions in a bright neighbourhood studio.',
			2,
		],
		[
			'onmul',
			'Onmul Pilates Bundang',
			L.GYEONGGI,
			'경기도 성남시 분당구 정자일로 72, 4층',
			[A.SHOWER, A.LOCKER, A.WIFI],
			'Thoughtful movement practice with room to slow down and develop confidence through consistency.',
			3,
		],
		[
			'sori',
			'Sori Balance Songdo',
			L.INCHEON,
			'인천광역시 연수구 센트럴로 118, 2층',
			[A.PARKING, A.LOCKER, A.WIFI],
			'A welcoming setting for mobility, balance and strength practice at an unhurried pace.',
			1,
		],
		[
			'haeon',
			'Haeon Training Suyeong',
			L.BUSAN,
			'부산광역시 수영구 광안해변로 84, 3층',
			[A.SHOWER, A.LOCKER, A.SAUNA, A.TOWEL],
			'Small-group training with clear coaching and practical progressions for everyday movement.',
			4,
		],
		[
			'yeoul',
			'Yeoul Movement Gijang',
			L.BUSAN,
			'부산광역시 기장군 기장읍 차성로 66, 2층',
			[A.PARKING, A.WIFI],
			'A new neighbourhood movement space preparing its first programme of guided sessions.',
			1,
		],
		[
			'moru',
			'Moru Strength Pangyo',
			L.GYEONGGI,
			'경기도 성남시 분당구 판교역로 45, 3층',
			[A.SHOWER, A.LOCKER],
			'A compact strength studio taking a planned break before its next season of sessions.',
			2,
		],
	] as const;
	return rows.map(([key, gymName, gymLocation, gymAddress, amenities, description, count], index) => ({
		key,
		status: index === 6 ? GymStatus.PAUSED : GymStatus.ACTIVE,
		input: normalizeGym({
			gymName,
			gymLocation,
			gymAddress,
			amenities: [...amenities],
			gymDesc: `${description} ${fixtureMarker}`,
			gymImages: images.slice(0, count),
			gymPhone: index === 0 ? '02-000-4101' : null,
			openingHours: index === 5 ? null : openingHours(),
		}),
	}));
}
export function programPlan(
	gyms: Map<string, { id: string; input: GymInput }>,
	images: string[],
): { key: string; trainer: number; input: ProgramInput }[] {
	const primary = gyms.get('aerin')!;
	const secondary = gyms.get('naru')!;
	const rows = [
		['foundations', 0, T.PT_1ON1, C.MUSCLE_GAIN, 'Strength Foundations', primary, 70000, 1],
		['pilates', 1, T.GROUP_CLASS, C.PILATES, 'Controlled Movement Pilates', primary, 35000, 6],
		['strength', 0, T.GROUP_CLASS, C.CARDIO, 'Small Group Strength Circuit', primary, 30000, 8],
		['mobility', 1, T.PT_1ON1, C.REHAB, 'Mobility and Movement Practice', secondary, 65000, 1],
		['online', 0, T.ONLINE, C.YOGA, 'Evening Mobility Online', null, 18000, 8],
	] as const;
	return rows.map(([key, trainer, programType, programCategory, programName, venue, programPrice, programCapacity]) => {
		const input: ProgramInput = {
			createRequestId: fixtureRequestId(key),
			programName,
			programType,
			programCategory,
			programPrice,
			programCapacity,
			programDuration: 50,
			programImages: [images[trainer]],
			programDesc: 'A fictional GymFlow development session with guided practice and clear, adaptable progressions.',
			programLocation: venue ? (venue.input.gymLocation as unknown as ProgramLocation) : ProgramLocation.ONLINE,
			programAddress: venue?.input.gymAddress,
			gymId: venue?.id ?? null,
		};
		assertProgram(input);
		return { key, trainer, input };
	});
}
export async function keepOwned<T>(
	existing: T | null,
	owns: (value: T) => boolean,
	create: () => Promise<T>,
): Promise<T> {
	if (!existing) return create();
	if (!owns(existing)) throw new Error('QA fixture identity collision or edited fixture; existing record preserved.');
	return existing;
}
const sources = [
	'auth/desktop-training.jpg',
	'fiber/strength-dumbbells.webp',
	'fiber/strength-barbell.webp',
	'fiber/pilates-studio.webp',
	'fiber/pilates-reformer.webp',
];
async function fixtureImages(assetRoot: string): Promise<{ gym: string[]; program: string[] }> {
	const root = uploadRoot();
	const manifestPath = path.resolve('.tmp/g4f-qa-images.json');
	const buffers = await Promise.all(sources.map((file) => readFile(path.join(assetRoot, file))));
	const digests = buffers.map((buffer) => createHash('sha256').update(buffer).digest('hex'));
	if (existsSync(manifestPath)) {
		const saved = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
			digests: string[];
			gym: string[];
			program: string[];
		};
		if (!isDeepStrictEqual(saved.digests, digests) || saved.gym.length !== 5 || saved.program.length !== 2)
			throw new Error('QA image manifest changed; existing assets preserved.');
		for (const image of [...saved.gym, ...saved.program]) {
			if (
				!/^uploads\/(gym|program)\/[a-f\d-]+\.(jpg|png|webp)$/.test(image) ||
				!(await lstat(path.join(root, image.slice(8)))).isFile()
			)
				throw new Error('QA image asset missing or unsafe.');
		}
		return saved;
	}
	const upload = (indexes: number[], target: string) =>
		saveUploadedImages(
			indexes.map((index) => ({
				filename: path.basename(sources[index]),
				mimetype: index === 0 ? 'image/jpeg' : 'image/webp',
				encoding: '7bit',
				createReadStream: () => Readable.from([buffers[index]]),
			})),
			target,
			MemberType.ADMIN,
		);
	const gym = await upload([0, 1, 2, 3, 4], 'gym');
	const program = await upload([1, 3], 'program');
	if (!gym.every((image) => GYM_IMAGE_PATH.test(image))) throw new Error('QA image validation failed.');
	writeFileSync(manifestPath, JSON.stringify({ digests, gym, program }, null, 2), { flag: 'wx' });
	return { gym, program };
}
export async function prepareFixtures(
	store: {
		gym: (fixture: FixtureGym) => Promise<string>;
		program: (trainer: number, input: ProgramInput) => Promise<string>;
	},
	images: { gym: string[]; program: string[] },
): Promise<{ gyms: Record<string, string>; programs: string[] }> {
	const venues = new Map<string, { id: string; input: GymInput }>();
	for (const fixture of gymPlan(images.gym))
		venues.set(fixture.key, { id: await store.gym(fixture), input: fixture.input });
	const programs: string[] = [];
	for (const fixture of programPlan(venues, images.program))
		programs.push(await store.program(fixture.trainer, fixture.input));
	return { gyms: Object.fromEntries([...venues].map(([key, value]) => [key, value.id])), programs };
}

async function main(): Promise<void> {
	if (!process.argv.includes('--apply'))
		throw new Error(
			'Run explicitly with --apply from the backend root; optional --asset-root points to existing project fitness images.',
		);
	loadEnv({ path: path.resolve('.env') });
	const uri = requireDevelopmentTarget(process.env);
	mkdirSync('.tmp', { recursive: true });
	const lockPath = path.resolve('.tmp/g4f-qa-fixtures.lock');
	const lock = openSync(lockPath, 'wx');
	let app: TestingModule | undefined;
	try {
		@Module({
			imports: [
				ConfigModule.forRoot({ ignoreEnvFile: true }),
				MongooseModule.forRoot(uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 15000 }),
				ComponentsModule,
			],
		})
		class QaFixtureModule {}
		// Compile providers without application init hooks: fixture preparation must not run legacy backfills.
		app = await Test.createTestingModule({ imports: [QaFixtureModule] }).compile();
		const connection = app.get<Connection>(getConnectionToken());
		if (connection.name !== 'GymFlow_dev') throw new Error('Connected QA database target is not GymFlow_dev.');
		// Preserve the service's unique creation-receipt guarantee without invoking its unrelated rollout backfill.
		await connection.model('ProgramCreateRequest').createIndexes();
		const members = app.get<Model<Member>>(getModelToken('Member'));
		const gyms = app.get<Model<AdminGym>>(getModelToken('Gym'));
		const auth = app.get(AuthService);
		const gymService = app.get(GymService);
		const programService = app.get(ProgramService);
		const counts = {
			membersCreated: 0,
			membersReused: 0,
			gymsCreated: 0,
			gymsReused: 0,
			programsCreated: 0,
			programsReused: 0,
		};
		const owners: Types.ObjectId[] = [];
		for (const [index, name] of ['G4F Fixture Operator', 'Haneul Seo', 'Jiwon Baek'].entries()) {
			const _id = new Types.ObjectId(fixtureIdentity('member:' + index));
			const memberNick = ['g4f_fixture_operator', 'g4f_haneul', 'g4f_jiwon'][index];
			const memberPhone = `0004000000${index}`;
			const memberType = index === 0 ? MemberType.ADMIN : MemberType.TRAINER;
			const existing = await members.findById(_id).lean().exec();
			const member = await keepOwned(
				existing,
				(value) =>
					value.memberNick === memberNick &&
					value.memberPhone === memberPhone &&
					value.memberType === memberType &&
					value.memberStatus === MemberStatus.ACTIVE &&
					value.memberDesc === memberMarker,
				async () => {
					if (await members.exists({ $or: [{ memberNick }, { memberPhone }] }).exec())
						throw new Error('QA member natural identity is already in use; existing account preserved.');
					const created = await members.create({
						_id,
						memberNick,
						memberPhone,
						memberFullName: name,
						memberType,
						memberStatus: MemberStatus.ACTIVE,
						memberDesc: memberMarker,
						memberPassword: await auth.hashPassword(randomBytes(48).toString('base64url')),
					});
					counts.membersCreated++;
					return created.toObject();
				},
			);
			if (existing) counts.membersReused++;
			owners.push(member._id);
		}
		const assetFlag = process.argv.indexOf('--asset-root');
		const images = await fixtureImages(
			path.resolve(assetFlag >= 0 ? process.argv[assetFlag + 1] : '../gymflow-next/public/img'),
		);
		const result = await prepareFixtures(
			{
				gym: async (fixture) => {
					const existing = await gyms.findOne({ gymName: fixture.input.gymName }).lean().exec();
					let venue = await keepOwned(
						existing,
						(value) =>
							isDeepStrictEqual(normalizeGym(value), fixture.input) &&
							[GymStatus.PAUSED, fixture.status].includes(value.gymStatus),
						async () => {
							const created = await gymService.createGym(owners[0], fixture.input);
							counts.gymsCreated++;
							return created;
						},
					);
					if (existing) counts.gymsReused++;
					if (venue.gymStatus === GymStatus.PAUSED && fixture.status === GymStatus.ACTIVE)
						venue = await gymService.updateGymByAdmin(owners[0], {
							_id: venue._id.toString(),
							expectedRevision: venue.gymRevision,
							gymStatus: GymStatus.ACTIVE,
						});
					return venue._id.toString();
				},
				program: async (trainer, input) => {
					const memberId = owners[trainer + 1];
					const exists = await connection
						.collection('programCreateRequests')
						.findOne({ memberId, createRequestId: input.createRequestId }, { projection: { _id: 1 } });
					const program = await programService.createProgram(memberId, input);
					if (exists) counts.programsReused++;
					else counts.programsCreated++;
					return program._id.toString();
				},
			},
			images,
		);
		console.log(
			JSON.stringify({
				database: connection.name,
				counts,
				fixtureGyms: 7,
				activeGyms: 6,
				pausedGyms: 1,
				fixtureTrainers: 2,
				fixturePrograms: result.programs.length,
				primaryGymId: result.gyms.aerin,
				emptyGymId: result.gyms.yeoul,
				pausedGymId: result.gyms.moru,
				primaryImageCount: images.gym.length,
			}),
		);
	} finally {
		await app?.close();
		closeSync(lock);
		unlinkSync(lockPath);
	}
}
if (require.main === module) {
	void main().catch(() => {
		console.error(
			'G4F fixture preparation failed; existing unrelated records preserved. Secret diagnostics suppressed.',
		);
		process.exitCode = 1;
	});
}
