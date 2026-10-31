/**
 * G6H development data only. Preview by default; --apply commits one transaction.
 * No application bootstrap, production connection, indexes or broad fixture replay.
 */
import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, readFile, unlink } from 'node:fs/promises';
import * as path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { config as loadEnv } from 'dotenv';
import { Connection, createConnection, Types } from 'mongoose';
import sharp from 'sharp';
import { assertDemoConnection, requireDemoTarget, verifyExistingDemo } from './home-trainer-demo';
import GymSchema from '../src/schemas/Gym.model';
import ProgramSchema from '../src/schemas/Program.model';
import { ProgramCategory, ProgramLocation, ProgramStatus, ProgramType } from '../src/libs/enums/program.enum';
import { uploadRoot } from '../src/libs/upload-storage';

const id = (value: string) => new Types.ObjectId(value);
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
type Row = {
	_id: Types.ObjectId;
	__v?: number;
	gymRevision?: number;
	memberPrograms?: number;
	gymImages?: string[];
	gymDesc?: string;
	memberImage?: string;
	programStatus?: string;
};
export const jiwonId = id('35967ff0df3e30b94b067009');
export const lucaId = id('107b8d89823e06dc2aad04f4');
export const naruId = id('6ae59271fa63c8fdc03e4106');
export const portrait = 'uploads/member/jesica.png';
const portraitDigest = 'f41ccd4c9a658c3ebee25d9474a19aa097c7f4d59e64ed73f54cfbb19bd45a85';
export const jiwonPrograms = ['6ae59274fa63c8fdc03e4148', '6ae59275fa63c8fdc03e415c'].map(id);
export const lucaOriginalProgram = id('1c3810017638fc02d4d8326e');
export const gymDemoProgramId = id(createHash('sha256').update('gymflow-g6h:naru-strength').digest('hex').slice(0, 24));

function gymImageName(source: string): string {
	const chars = createHash('sha256')
		.update('gymflow-g6h:' + source)
		.digest('hex')
		.slice(0, 32)
		.split('');
	chars[12] = '4';
	chars[16] = '8';
	const value = chars.join('');
	return (
		'uploads/gym/' +
		[value.slice(0, 8), value.slice(8, 12), value.slice(12, 16), value.slice(16, 20), value.slice(20)].join('-') +
		path.extname(source)
	);
}

export const gymDemoCopies = [
	{
		source: 'uploads/program/a449df9e-9a64-4ec3-837f-d3beaf52847f.png',
		digest: '57357e6b0672e1cb056ebef488025a2e21d9c88c42fbef721ef3df3d2386384a',
	},
	{
		source: 'uploads/program/92c3616b-f4db-4ce1-be90-eb385d514475.png',
		digest: '177fc1cdc17464daa9d4b8029070d62387c8e427531c7d5bd4c6075445243bb9',
	},
	{
		source: 'uploads/program/68ed1d3c-4edd-4271-8e3a-c081e36a7f96.png',
		digest: 'c238e186c449f7c9beb54c2ebef5057b1d4e3b2d25315c512f5acde4250d9d7e',
	},
	{
		source: 'uploads/article/831db832-6bca-43c6-84ab-54da3185a0d9.jpg',
		digest: '61bfb14b6f83e3dbdd07d60e8cbcf83c72f75858cdc072badeae3a7a9fee142c',
	},
	{
		source: 'uploads/program/740a6fc2-011a-4431-b9aa-5e00f56353c6.png',
		digest: 'b2a16cbcb792312caeb86dd6c0f8451a396b39b20ebedde1b529dfaf0fa51191',
	},
].map((asset) => ({ ...asset, destination: gymImageName(asset.source) }));

const originalImages = [
	'uploads/gym/e121fa1f-a576-4b87-b27d-9e6e3eaab42f.jpg',
	'uploads/gym/ff62d1d9-70e1-4f61-bbe3-62f8daa351d1.webp',
	'uploads/gym/7a9f454c-27d8-4d05-b7cd-72394fd007f7.webp',
	'uploads/gym/c2d32cf0-5ec6-4206-98ef-c25fb127ed6e.webp',
	'uploads/gym/fd4e7aef-e536-4f55-88de-7e6777984a4e.webp',
];
const copied = gymDemoCopies.map((asset) => asset.destination);
export const gymDemoPlans = [
	{
		_id: id('6ae59271fa63c8fdc03e40fc'),
		gymName: 'Aerin Movement Seongsu',
		gymLocation: 'SEOUL',
		gymAddress: '서울특별시 성동구 성수이로 24, 3층',
		before: originalImages.slice(0, 5),
		images: [originalImages[0]],
	},
	{
		_id: naruId,
		gymName: 'Naru Strength Yeonnam',
		gymLocation: 'SEOUL',
		gymAddress: '서울특별시 마포구 동교로 241, 2층',
		before: originalImages.slice(0, 2),
		images: copied.slice(0, 2),
	},
	{
		_id: id('6ae59272fa63c8fdc03e4110'),
		gymName: 'Onmul Pilates Bundang',
		gymLocation: 'GYEONGGI',
		gymAddress: '경기도 성남시 분당구 정자일로 72, 4층',
		before: originalImages.slice(0, 3),
		images: [copied[2]],
	},
	{
		_id: id('6ae59272fa63c8fdc03e411a'),
		gymName: 'Sori Balance Songdo',
		gymLocation: 'INCHEON',
		gymAddress: '인천광역시 연수구 센트럴로 118, 2층',
		before: originalImages.slice(0, 1),
		images: originalImages.slice(3, 5),
	},
	{
		_id: id('6ae59273fa63c8fdc03e4124'),
		gymName: 'Haeon Training Suyeong',
		gymLocation: 'BUSAN',
		gymAddress: '부산광역시 수영구 광안해변로 84, 3층',
		before: originalImages.slice(0, 4),
		images: [copied[3]],
	},
	{
		_id: id('6ae59273fa63c8fdc03e412e'),
		gymName: 'Yeoul Movement Gijang',
		gymLocation: 'BUSAN',
		gymAddress: '부산광역시 기장군 기장읍 차성로 66, 2층',
		before: originalImages.slice(0, 1),
		images: [copied[4]],
	},
];

export function gymDemoProgram() {
	return {
		_id: gymDemoProgramId,
		memberId: lucaId,
		gymId: naruId,
		programName: 'Personal Strength Practice at Naru',
		programType: ProgramType.PT_1ON1,
		programCategory: ProgramCategory.MUSCLE_GAIN,
		programStatus: ProgramStatus.ACTIVE,
		programLocation: ProgramLocation.SEOUL,
		programAddress: gymDemoPlans[1].gymAddress,
		programPrice: 65000,
		programDuration: 50,
		programCapacity: 1,
		programImages: [gymDemoCopies[0].source],
		programDesc:
			'Practice foundational strength with focused one-to-one coaching at Naru. Fictional GymFlow development offering.',
		programRevision: 0,
	};
}

export async function verifyGymDemoAssets(env: NodeJS.ProcessEnv): Promise<void> {
	const root = uploadRoot(env);
	for (const asset of [...gymDemoCopies, { source: portrait, digest: portraitDigest }]) {
		const bytes = await readFile(path.join(root, asset.source.slice('uploads/'.length)));
		const metadata = await sharp(bytes).metadata();
		if (hash(bytes) !== asset.digest || !metadata.width || !metadata.height)
			throw new Error('Approved local Gym demo asset missing or changed.');
	}
	for (const image of gymDemoPlans.flatMap((plan) => plan.images).filter((image) => !copied.includes(image))) {
		const metadata = await sharp(path.join(root, image.slice('uploads/'.length))).metadata();
		if (!metadata.width || !metadata.height) throw new Error('Existing Gym image unavailable.');
	}
	for (const asset of gymDemoCopies) {
		try {
			const bytes = await readFile(path.join(root, asset.destination.slice('uploads/'.length)));
			if (hash(bytes) !== asset.digest) throw new Error('Gym upload destination collision.');
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
		}
	}
}

// Only verified fixture identities and old/desired galleries are accepted.
export async function seedGymDemo(connection: Connection, env: NodeJS.ProcessEnv, apply = false) {
	assertDemoConnection(connection, env);
	const gyms = connection.db!.collection<Row>('gyms');
	const members = connection.db!.collection<Row>('members');
	const programs = connection.db!.collection<Row>('programs');
	const gymModel = connection.model('G6hGym', GymSchema);
	const programModel = connection.model('G6hProgram', ProgramSchema);
	const plan = gymDemoProgram();
	const programDocument = new programModel({ ...plan, createdAt: new Date(), updatedAt: new Date(), __v: 0 });
	await programDocument.validate();
	const result = {
		applied: apply,
		created: 0,
		updated: 0,
		reused: 0,
		plannedCreate: 0,
		plannedUpdate: 0,
		conflicted: 0,
		skipped: 0,
	};
	const session = await connection.startSession();
	try {
		session.startTransaction();
		const changes: Row[] = [];
		for (const gym of gymDemoPlans) {
			const row = await gyms.findOne({ _id: gym._id }, { session });
			if (
				!row ||
				!verifyExistingDemo(row, {
					gymName: gym.gymName,
					gymLocation: gym.gymLocation,
					gymAddress: gym.gymAddress,
					gymStatus: 'ACTIVE',
					deletedAt: null,
				}) ||
				typeof row.gymDesc !== 'string' ||
				!row.gymDesc.includes('Fictional GymFlow development venue.') ||
				!Number.isSafeInteger(row.__v) ||
				!Number.isSafeInteger(row.gymRevision)
			)
				throw new Error('Expected development Gym identity/version conflict.');
			await new gymModel({ ...row, gymImages: gym.images }).validate();
			if (isDeepStrictEqual(row.gymImages, gym.images)) result.reused++;
			else if (isDeepStrictEqual(row.gymImages, gym.before)) changes.push(row);
			else throw new Error('Gym gallery edited or collision; preserved.');
		}
		const jiwon = await members.findOne({ _id: jiwonId }, { session });
		const luca = await members.findOne({ _id: lucaId }, { session });
		if (!jiwon || !luca) throw new Error('Expected development trainers unavailable.');
		verifyExistingDemo(jiwon, {
			memberNick: 'g4f_jiwon',
			memberFullName: 'Jiwon Baek',
			memberType: 'TRAINER',
			memberStatus: 'ACTIVE',
			memberDesc: 'Isolated GymFlow G4F development identity.',
			memberPrograms: 2,
		});
		verifyExistingDemo(luca, {
			memberNick: 'luca_marin',
			memberFullName: 'Luca Marin',
			memberType: 'TRAINER',
			memberStatus: 'ACTIVE',
			memberImage: 'uploads/member/0d51cfb7-4da8-42cf-a1d3-5e7d6d87a015.png',
		});
		if (jiwon.memberImage !== '' && jiwon.memberImage !== portrait)
			throw new Error('Jiwon portrait precondition conflict.');
		const existing = await programs.findOne({ _id: plan._id }, { session });
		const reuse = verifyExistingDemo(existing, plan);
		const titleCollision = await programs.findOne(
			{ _id: { $ne: plan._id }, programName: plan.programName },
			{ session },
		);
		if (titleCollision) throw new Error('Program name collision.');
		for (const [owner, expectedIds] of [
			[jiwon, jiwonPrograms],
			[luca, [lucaOriginalProgram, ...(reuse ? [plan._id] : [])]],
		] as const) {
			const owned = await programs.find({ memberId: owner._id }, { session }).toArray();
			if (
				!isDeepStrictEqual(owned.map((row) => row._id.toString()).sort(), expectedIds.map(String).sort()) ||
				owned.some((row) => row.programStatus !== 'ACTIVE') ||
				owner.memberPrograms !== expectedIds.length
			)
				throw new Error('Trainer ownership/count conflict.');
		}
		const mobility = await programs.findOne({ _id: jiwonPrograms[1] }, { session });
		if (!mobility) throw new Error('Naru original offering unavailable.');
		verifyExistingDemo(mobility, {
			memberId: jiwonId,
			gymId: naruId,
			programName: 'Mobility and Movement Practice',
			programStatus: 'ACTIVE',
			programLocation: plan.programLocation,
			programAddress: plan.programAddress,
		});
		const originalLuca = await programs.findOne({ _id: lucaOriginalProgram }, { session });
		if (!originalLuca) throw new Error('Luca original offering unavailable.');
		verifyExistingDemo(originalLuca, {
			memberId: lucaId,
			gymId: gymDemoPlans[0]._id,
			programName: 'Everyday Strength Personal Training',
			programStatus: 'ACTIVE',
		});
		const naruPrograms = await programs.find({ gymId: naruId }, { session }).toArray();
		if (
			!isDeepStrictEqual(
				naruPrograms.map((row) => String(row._id)).sort(),
				[jiwonPrograms[1], ...(reuse ? [plan._id] : [])].map(String).sort(),
			)
		)
			throw new Error('Unexpected Naru relationships; preserved.');
		const enrichPortrait = jiwon.memberImage === '';
		result.plannedUpdate = changes.length + Number(enrichPortrait) + Number(!reuse);
		result.plannedCreate = Number(!reuse);
		result.reused += Number(!enrichPortrait) + Number(reuse) + Number(reuse);
		if (apply) {
			assertDemoConnection(connection, env);
			for (const row of changes) {
				const gym = gymDemoPlans.find((item) => item._id.equals(row._id))!;
				const updated = await gyms.updateOne(
					{ _id: row._id, __v: row.__v, gymRevision: row.gymRevision, gymImages: row.gymImages },
					{
						$set: { gymImages: gym.images, updatedAt: new Date() },
						$inc: { gymRevision: 1, __v: 1 },
					},
					{ session },
				);
				if (updated.modifiedCount !== 1) throw new Error('Concurrent Gym edit conflict.');
				result.updated++;
			}
			if (enrichPortrait) {
				const updated = await members.updateOne(
					{ _id: jiwonId, memberImage: '', memberType: 'TRAINER', memberStatus: 'ACTIVE' },
					{ $set: { memberImage: portrait } },
					{ session },
				);
				if (updated.modifiedCount !== 1) throw new Error('Concurrent Jiwon edit conflict.');
				result.updated++;
			}
			if (!reuse) {
				// Same Gym serialization fence as ProgramService; metadata revision only changes with the gallery.
				const fence = await gyms.updateOne(
					{ _id: naruId, gymStatus: 'ACTIVE', gymLocation: plan.programLocation, gymAddress: plan.programAddress },
					{ $inc: { __v: 1 } },
					{ session },
				);
				if (fence.modifiedCount !== 1) throw new Error('Concurrent Naru venue conflict.');
				await programs.insertOne(programDocument.toObject(), { session });
				const updated = await members.updateOne(
					{ _id: lucaId, memberType: 'TRAINER', memberStatus: 'ACTIVE', memberPrograms: 1 },
					{ $inc: { memberPrograms: 1 }, $set: { updatedAt: new Date() } },
					{ session },
				);
				if (updated.modifiedCount !== 1) throw new Error('Concurrent Luca edit conflict.');
				result.created++;
				result.updated++;
			}
			await session.commitTransaction();
		} else await session.abortTransaction();
		return {
			...result,
			programId: plan._id,
			gyms: gymDemoPlans.map((gym) => ({ _id: gym._id, gymName: gym.gymName, gymImages: gym.images })),
			portrait,
		};
	} catch (error) {
		if (session.inTransaction()) await session.abortTransaction();
		throw error;
	} finally {
		await session.endSession();
	}
}

export async function polishGymDemos(env: NodeJS.ProcessEnv, apply = false) {
	const uri = requireDemoTarget(env);
	await verifyGymDemoAssets(env);
	const connection = await createConnection(uri, {
		autoCreate: false,
		autoIndex: false,
		serverSelectionTimeoutMS: 15000,
	}).asPromise();
	const published: string[] = [];
	let databaseAttempted = false;
	try {
		assertDemoConnection(connection, env);
		const preview = await seedGymDemo(connection, env);
		if (!apply) return preview;
		// All preconditions checked before publishing. Exclusive immutable copies never overwrite uploads.
		const root = uploadRoot(env);
		for (const asset of gymDemoCopies) {
			assertDemoConnection(connection, env);
			const destination = path.join(root, asset.destination.slice('uploads/'.length));
			try {
				await copyFile(path.join(root, asset.source.slice('uploads/'.length)), destination, constants.COPYFILE_EXCL);
				published.push(destination);
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
			}
			if (hash(await readFile(destination)) !== asset.digest) throw new Error('Gym upload destination collision.');
		}
		await verifyGymDemoAssets(env);
		databaseAttempted = true;
		return {
			...(await seedGymDemo(connection, env, true)),
			assetsCreated: published.length,
			assetsReused: gymDemoCopies.length - published.length,
		};
	} finally {
		// Once a transaction was attempted, retain immutable assets even on an uncertain commit result.
		// This avoids broken references; any unreferenced copies are safe and recognized on rerun.
		if (!databaseAttempted) for (const file of published) await unlink(file);
		await connection.close();
	}
}

if (require.main === module) {
	loadEnv();
	const flags = process.argv.slice(2);
	if (flags.some((flag) => flag !== '--apply')) throw new Error('Only --apply is supported; omit for preview.');
	void polishGymDemos(process.env, flags.includes('--apply'))
		.then((result) => console.log(JSON.stringify(result, null, 2)))
		.catch(() => {
			console.error(
				'G6H refused or transaction failed; check target, assets, identities and relationship conflicts. No automatic retries. An uncertain commit requires read-only verification.',
			);
			process.exitCode = 1;
		});
}
