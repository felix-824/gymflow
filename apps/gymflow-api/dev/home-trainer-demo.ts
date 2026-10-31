/**
 * Development data only. Preview:
 * node -r ts-node/register apps/gymflow-api/dev/home-trainer-demo.ts
 * Add --apply to insert the four profiles and their Programs atomically.
 * Existing rows are verified and reused, never rewritten. No application bootstrap.
 */
import 'reflect-metadata';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { config as loadEnv } from 'dotenv';
import { Connection, createConnection, mongo, Types } from 'mongoose';
import * as bcrypt from 'bcryptjs';
import sharp from 'sharp';
import MemberSchema from '../src/schemas/Member.model';
import ProgramSchema from '../src/schemas/Program.model';
import { MemberStatus, MemberType } from '../src/libs/enums/member.enum';
import { ProgramCategory, ProgramLocation, ProgramStatus, ProgramType } from '../src/libs/enums/program.enum';
import { uploadRoot } from '../src/libs/upload-storage';

export function demoId(key: string): Types.ObjectId {
	return new Types.ObjectId(
		createHash('sha256')
			.update('gymflow-home-trainer-demo-v1:' + key)
			.digest('hex')
			.slice(0, 24),
	);
}

export function requireDemoTarget(env: NodeJS.ProcessEnv): string {
	try {
		if (env.NODE_ENV?.trim().toLowerCase() === 'production' || !env.MONGO_DEV) throw new Error();
		const development = new mongo.MongoClient(env.MONGO_DEV).options.dbName;
		const production = env.MONGO_PROD ? new mongo.MongoClient(env.MONGO_PROD).options.dbName : undefined;
		if (development !== 'GymFlow_dev' || development === production) throw new Error();
		return env.MONGO_DEV;
	} catch {
		throw new Error('Homepage demo requires a non-production GymFlow_dev target isolated from production.');
	}
}

export function assertDemoConnection(connection: Connection, env: NodeJS.ProcessEnv): void {
	requireDemoTarget(env);
	if (connection.name !== 'GymFlow_dev' || connection.db?.databaseName !== 'GymFlow_dev')
		throw new Error('Connected demo database must be exactly GymFlow_dev.');
}

// Modest, explicit development presentation ranks, not fabricated engagement.
// Batch reconciliation replaces these cached ranks with its normal formula.
export const demoTrainers = [
	{
		key: 'daniel-park',
		name: 'Daniel Park',
		bio: 'Build lasting strength with clear technique, thoughtful progressions and personal coaching.',
		portrait: '215139b3-d173-47ea-878e-19c09426afe5.png',
		digest: '1d8cdc2aa27d1419f724b5e3edaa9757fd2433ec0bdcfe70cb8b308737a57dc2',
		rank: 20,
		program: 'Personal Strength Coaching',
		category: ProgramCategory.MUSCLE_GAIN,
		type: ProgramType.PT_1ON1,
		price: 70000,
		capacity: 1,
	},
	{
		key: 'mina-han',
		name: 'Mina Han',
		bio: 'Find control and confidence through attentive Pilates sessions and balanced movement practice.',
		portrait: 'john.png',
		digest: '29ae3ec66a558432313897adb90f9b5ce4fd8f6384f21eca3dd71dd999926cd1',
		rank: 18,
		program: 'Small Group Pilates Practice',
		category: ProgramCategory.PILATES,
		type: ProgramType.GROUP_CLASS,
		price: 35000,
		capacity: 6,
	},
	{
		key: 'luca-marin',
		name: 'Luca Marin',
		bio: 'Develop practical strength with focused one-to-one sessions shaped around your starting point.',
		portrait: '0d51cfb7-4da8-42cf-a1d3-5e7d6d87a015.png',
		digest: '09d7217516eaac8e5c5a93e5b4d52290a801c7d3cae3cb52dd033303a6801010',
		rank: 16,
		program: 'Everyday Strength Personal Training',
		category: ProgramCategory.MUSCLE_GAIN,
		type: ProgramType.PT_1ON1,
		price: 65000,
		capacity: 1,
	},
	{
		key: 'marcus-reed',
		name: 'Marcus Reed',
		bio: 'Make conditioning approachable with adaptable, low-impact workouts and steady, sustainable progress.',
		portrait: '9e48b618-b4bc-4ea8-a318-e1c8203dd1b1.png',
		digest: '3ad21d434985f39b216ce78d9e3297e0cdb140eba8d98924e0091772dae08361',
		rank: 14,
		program: 'Low Impact Conditioning Online',
		category: ProgramCategory.CARDIO,
		type: ProgramType.ONLINE,
		price: 18000,
		capacity: 8,
	},
] as const;

const programImages = {
	strength: 'uploads/program/0d9c64ef-1d13-4c6e-9624-a4962cb6f964.webp',
	pilates: 'uploads/program/6723ff62-f8f9-42d4-a4a9-01d484ec5714.webp',
};
const venueId = new Types.ObjectId('6ae59271fa63c8fdc03e40fc');

export async function verifyDemoAssets(env: NodeJS.ProcessEnv): Promise<void> {
	const root = uploadRoot(env);
	for (const trainer of demoTrainers) {
		const buffer = await readFile(path.join(root, 'member', trainer.portrait));
		const metadata = await sharp(buffer).metadata();
		if (
			createHash('sha256').update(buffer).digest('hex') !== trainer.digest ||
			(metadata.width ?? 0) < 1000 ||
			(metadata.height ?? 0) < 1000
		)
			throw new Error('Existing demo portrait missing or changed; supply approved local assets before running.');
	}
	for (const image of Object.values(programImages)) {
		const metadata = await sharp(path.join(root, image.slice('uploads/'.length))).metadata();
		if (!metadata.width || !metadata.height) throw new Error('Existing demo Program image is unavailable.');
	}
}

export function verifyExistingDemo(
	existing: Record<string, unknown> | null,
	expected: Record<string, unknown>,
): boolean {
	if (!existing) return false;
	for (const [key, value] of Object.entries(expected)) {
		if (!isDeepStrictEqual(existing[key], value))
			throw new Error('Demo identity collision or edited record; existing data preserved.');
	}
	return true;
}

export async function repairHomeTrainers(env: NodeJS.ProcessEnv, apply = false) {
	const uri = requireDemoTarget(env);
	await verifyDemoAssets(env);
	const connection = await createConnection(uri, {
		autoCreate: false,
		autoIndex: false,
		serverSelectionTimeoutMS: 15000,
	}).asPromise();
	try {
		return await seedHomeTrainers(connection, env, apply);
	} finally {
		await connection.close();
	}
}

export async function seedHomeTrainers(connection: Connection, env: NodeJS.ProcessEnv, apply = false) {
	assertDemoConnection(connection, env);
	const members = connection.model('HomeDemoMember', MemberSchema);
	const programs = connection.model('HomeDemoProgram', ProgramSchema);
	const venue = await connection
		.db!.collection<{ gymLocation: ProgramLocation; gymAddress: string; gymStatus: string }>('gyms')
		.findOne({ _id: venueId, gymStatus: 'ACTIVE' });
	if (!venue || venue.gymLocation !== ProgramLocation.SEOUL || typeof venue.gymAddress !== 'string')
		throw new Error('Expected ACTIVE development venue is unavailable; existing data preserved.');
	const plans = demoTrainers.map((trainer, index) => {
		const member = {
			_id: demoId('member:' + trainer.key),
			memberNick: trainer.key.replaceAll('-', '_'),
			memberPhone: '0006000000' + index,
			memberFullName: trainer.name,
			memberType: MemberType.TRAINER,
			memberStatus: MemberStatus.ACTIVE,
			memberImage: 'uploads/member/' + trainer.portrait,
			memberDesc: trainer.bio,
			memberPrograms: 1,
			memberRank: trainer.rank,
		};
		const online = trainer.type === ProgramType.ONLINE;
		const program = {
			_id: demoId('program:' + trainer.key),
			memberId: member._id,
			programName: trainer.program,
			programType: trainer.type,
			programCategory: trainer.category,
			programStatus: ProgramStatus.ACTIVE,
			programLocation: online ? ProgramLocation.ONLINE : ProgramLocation.SEOUL,
			programAddress: online ? undefined : venue.gymAddress,
			gymId: online ? null : venueId,
			programPrice: trainer.price,
			programDuration: 50,
			programCapacity: trainer.capacity,
			programImages: [trainer.category === ProgramCategory.PILATES ? programImages.pilates : programImages.strength],
			programDesc: trainer.bio,
		};
		return { member, program };
	});
	// Validate using the actual schemas, without saving or application bootstrap.
	for (const { member, program } of plans) {
		await new members({ ...member, memberPassword: 'validation-only-not-persisted' }).validate();
		await new programs(program).validate();
	}
	const session = await connection.startSession();
	const result = { applied: apply, membersCreated: 0, programsCreated: 0, membersReused: 0, programsReused: 0 };
	try {
		// No retries: a conflict or failed invariant aborts all writes.
		session.startTransaction();
		for (const { member, program } of plans) {
			const existingMember = await members.findById(member._id).session(session).lean().exec();
			const existingProgram = await programs.findById(program._id).session(session).lean().exec();
			const reuseMember = verifyExistingDemo(existingMember, member);
			const reuseProgram = verifyExistingDemo(existingProgram, program);
			const collision = await members
				.exists({
					_id: { $ne: member._id },
					$or: [{ memberNick: member.memberNick }, { memberPhone: member.memberPhone }],
				})
				.session(session);
			if (collision) throw new Error('Demo nickname/phone belongs to another account; existing data preserved.');
			const ownedPrograms = await programs.countDocuments({ memberId: member._id }).session(session);
			if (ownedPrograms !== Number(reuseProgram)) throw new Error('Demo ownership changed; existing data preserved.');
			if (reuseMember) result.membersReused++;
			else if (apply) {
				const memberPassword = await bcrypt.hash(randomBytes(48).toString('base64url'), await bcrypt.genSalt());
				assertDemoConnection(connection, env);
				await members.create([{ ...member, memberPassword }], { session });
				result.membersCreated++;
			}
			if (reuseProgram) result.programsReused++;
			else if (apply) {
				assertDemoConnection(connection, env);
				await programs.create([program], { session });
				result.programsCreated++;
			}
		}
		if (apply) {
			assertDemoConnection(connection, env);
			await session.commitTransaction();
		} else await session.abortTransaction();
		return { ...result, trainers: plans.map(({ member, program }) => ({ ...member, programId: program._id })) };
	} catch (error) {
		if (session.inTransaction()) await session.abortTransaction();
		throw error;
	} finally {
		await session.endSession();
	}
}

if (require.main === module) {
	loadEnv();
	const flags = process.argv.slice(2);
	if (flags.some((flag) => flag !== '--apply'))
		throw new Error('Only --apply is supported; omit it for read-only preview.');
	void repairHomeTrainers(process.env, flags.includes('--apply'))
		.then((result) => console.log(JSON.stringify(result, null, 2)))
		.catch(() => {
			console.error(
				'Homepage demo refused or failed; check development guard, approved assets and identity invariants.',
			);
			process.exitCode = 1;
		});
}
