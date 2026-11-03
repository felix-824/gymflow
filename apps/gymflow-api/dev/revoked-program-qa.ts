/** Narrow fictional fixture. Preview by default; never reopens completed manual revocation. */
import 'reflect-metadata';
import { closeSync, mkdirSync, openSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { config as loadEnv } from 'dotenv';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { getConnectionToken, MongooseModule } from '@nestjs/mongoose';
import { Connection, mongo } from 'mongoose';
import { ComponentsModule } from '../src/components/components.module';
import { ProgramService } from '../src/components/program/program.service';
import { TrainerGymAccessService } from '../src/components/trainer-gym-access/trainer-gym-access.service';
import { TrainerGymAccessAdminService } from '../src/components/trainer-gym-access/trainer-gym-access-admin.service';
import { Member } from '../src/libs/dto/member/member';
import { AdminGym } from '../src/libs/dto/gym/gym';
import { Program } from '../src/libs/dto/program/program';
import { ProgramInput } from '../src/libs/dto/program/program.input';
import { ProgramCreateRequest } from '../src/libs/types/program-create-request';
import { TrainerGymAccess } from '../src/libs/dto/trainer-gym-access/trainer-gym-access';
import { ProgramCategory, ProgramLocation, ProgramStatus, ProgramType } from '../src/libs/enums/program.enum';
import { MemberStatus, MemberType } from '../src/libs/enums/member.enum';
import { GymStatus } from '../src/libs/enums/gym.enum';
import {
	TrainerGymAccessStatus as Status,
	TrainerGymRelationshipType,
} from '../src/libs/enums/trainer-gym-access.enum';
import { criticalMongoIndexes } from '../src/database/mongo-readiness';
import { fixtureIdentity, fixtureMarker, fixtureRequestId, gymPlan } from './gym-qa-fixtures';
import { assertQaAccessConnection, qaAccessReviewerId, requireQaAccessTarget } from './trainer-gym-access-qa';

export const revokedProgramName = 'Revoked Venue QA Program';
export const revokedProgramNote =
	'DEVELOPMENT / QA DEMO: revoked-venue-program-v1. Fictional facility permission for manual revocation QA; not employment verification.';
export const revokedProgramRequestId = fixtureRequestId('revoked-venue-program-v1');
const description =
	'DEVELOPMENT / QA DEMO ONLY: existing Haeon-linked Program for manual TrainerGymAccess revocation testing. Not a production offering.';
class RevokedProgramQaError extends Error {}
function fail(message: string): never {
	throw new RevokedProgramQaError(message);
}
const bson = (value: unknown) => mongo.BSON.EJSON.stringify(value, { relaxed: false });

// Read-only checks: no index creation, application bootstrap, backfill or broad fixture replay.
export async function inspectRevokedProgramFixture(connection: Connection, env: NodeJS.ProcessEnv) {
	assertQaAccessConnection(connection, env);
	const db = connection.db!;
	const hello = (await db.command({ hello: 1 })) as {
		setName?: string;
		msg?: string;
		isWritablePrimary?: boolean;
		logicalSessionTimeoutMinutes?: number;
	};
	if ((!hello.setName && hello.msg !== 'isdbgrid') || !hello.isWritablePrimary || !hello.logicalSessionTimeoutMinutes)
		fail('A writable transaction-capable development topology is required.');
	for (const required of criticalMongoIndexes) {
		const indexes = (await db.collection(required.collection).listIndexes().toArray()) as mongo.IndexDescriptionInfo[];
		if (
			!indexes.some(
				(index) =>
					isDeepStrictEqual(index.key, required.key) &&
					Boolean(index.unique) === Boolean(required.options.unique) &&
					Boolean(index.sparse) === Boolean(required.options.sparse) &&
					index.expireAfterSeconds === required.options.expireAfterSeconds &&
					isDeepStrictEqual(index.partialFilterExpression, required.options.partialFilterExpression) &&
					(!index.collation || index.collation.locale === 'simple'),
			)
		)
			fail('Missing/incompatible existing development index; no repair attempted.');
	}
	const members = connection.model<Member>('Member'),
		gyms = connection.model<AdminGym>('Gym');
	const programs = connection.model<Program>('Program'),
		accesses = connection.model<TrainerGymAccess>('TrainerGymAccess');
	const trainers = await members.find({ memberNick: 'g4f_jiwon' }).lean().exec();
	const trainer = trainers[0];
	if (
		trainers.length !== 1 ||
		String(trainer._id) !== fixtureIdentity('member:2') ||
		trainer.memberDesc !== 'Isolated GymFlow G4F development identity.' ||
		trainer.memberType !== MemberType.TRAINER ||
		trainer.memberStatus !== MemberStatus.ACTIVE
	)
		fail('Expected ACTIVE fictional Jiwon identity unavailable.');
	const reviewer = await members
		.findById(qaAccessReviewerId)
		.select('_id memberNick memberType memberStatus')
		.lean()
		.exec();
	if (
		!reviewer ||
		reviewer.memberNick !== 'Admin' ||
		reviewer.memberType !== MemberType.ADMIN ||
		reviewer.memberStatus !== MemberStatus.ACTIVE
	)
		fail('Expected ACTIVE development reviewer unavailable; no role changes permitted.');
	const definitions = gymPlan(['uploads/gym/10000000-0000-4000-8000-000000000001.jpg']);
	const definition = definitions.find((value) => value.key === 'haeon')!;
	const matches = await gyms.find({ gymName: definition.input.gymName }).lean().exec();
	const gym = matches[0];
	if (
		matches.length !== 1 ||
		gym.gymStatus !== GymStatus.ACTIVE ||
		gym.gymLocation !== definition.input.gymLocation ||
		gym.gymAddress !== definition.input.gymAddress ||
		!gym.gymDesc?.includes(fixtureMarker)
	)
		fail('Expected ACTIVE fictional Haeon venue unavailable.');
	const originals = await programs
		.find({
			memberId: trainer._id,
			programName: { $in: ['Controlled Movement Pilates', 'Mobility and Movement Practice'] },
		})
		.sort({ _id: 1 })
		.lean()
		.exec();
	if (
		originals.length !== 2 ||
		new Set(originals.map((row) => row.programName)).size !== 2 ||
		originals.some(
			(row) =>
				row.programStatus !== ProgramStatus.ACTIVE ||
				!row.gymId ||
				String(row.gymId) === String(gym._id) ||
				!Number.isInteger(row.programRevision),
		)
	)
		fail('Expected two original Jiwon Programs unavailable; preserved.');
	const images = originals.find((row) => row.programName === 'Controlled Movement Pilates')!.programImages;
	if (!images.length || images.some((image) => !image.startsWith('uploads/program/')))
		fail('Existing fictional Program images unavailable.');
	const input: ProgramInput = {
		createRequestId: revokedProgramRequestId,
		programName: revokedProgramName,
		programType: ProgramType.PT_1ON1,
		programCategory: ProgramCategory.REHAB,
		programLocation: ProgramLocation.BUSAN,
		programAddress: gym.gymAddress,
		gymId: String(gym._id),
		programPrice: 30000,
		programDuration: 50,
		programCapacity: 1,
		programImages: [images[0]],
		programDesc: description,
	};
	const history = await accesses
		.find({ trainerId: trainer._id, gymId: gym._id })
		.sort({ createdAt: -1, _id: -1 })
		.lean()
		.exec();
	for (const row of history) await new accesses(row).validate();
	const owned = history.filter((row) => row.requestNote === revokedProgramNote);
	if (owned.length > 1 || history.filter((row) => [Status.PENDING, Status.APPROVED].includes(row.status)).length > 1)
		fail('Duplicate fixture/operational access; no repair attempted.');
	const current: (typeof history)[number] | undefined = owned[0];
	if (current && current.relationshipType !== TrainerGymRelationshipType.FACILITY_PERMISSION)
		fail('Owned fixture relationship changed; preserved.');
	const previous = current ? history.find((row) => String(row._id) === String(current.previousAccessId)) : history[0];
	if (
		!previous ||
		previous.status !== Status.REVOKED ||
		!previous.reviewedAt ||
		!previous.revokedAt ||
		!previous.revokedBy ||
		!previous.revocationReason ||
		(current && String(history[0]._id) !== String(current._id))
	)
		fail('Expected latest revoked history changed; preserved.');
	if (current && ![Status.PENDING, Status.APPROVED, Status.REVOKED].includes(current.status))
		fail('Owned fixture was rejected; manual workflow preserved.');
	if (!current && history.some((row) => [Status.PENDING, Status.APPROVED].includes(row.status)))
		fail('Unrelated operational access exists; preserved.');
	const receipt = await connection
		.model<ProgramCreateRequest>('ProgramCreateRequest')
		.findOne({ memberId: trainer._id, createRequestId: revokedProgramRequestId })
		.lean()
		.exec();
	const named = await programs.find({ programName: revokedProgramName }).lean().exec();
	const program = named[0];
	if (
		named.length > 1 ||
		(program && (!receipt || String(receipt.programId) !== String(program._id))) ||
		(receipt && !program)
	)
		fail('QA Program/receipt collision; existing data preserved.');
	if (program) {
		for (const [key, value] of Object.entries(input)) {
			if (key === 'createRequestId') continue;
			if (!isDeepStrictEqual(key === 'gymId' ? String(program.gymId) : program[key as keyof Program], value))
				fail('QA Program draft changed; preserved.');
		}
		if (
			!current ||
			current.status === Status.PENDING ||
			String(program.memberId) !== String(trainer._id) ||
			program.programStatus !== ProgramStatus.ACTIVE ||
			!Number.isInteger(program.programRevision)
		)
			fail('QA Program lifecycle changed; preserved.');
	}
	if (current?.status === Status.REVOKED && !program)
		fail('Manual revocation occurred before Program setup; preserved.');
	return {
		trainer,
		gym,
		previous,
		current,
		program,
		input,
		originals,
		history,
		phase: current?.status === Status.REVOKED ? 'MANUAL_REVOKED' : 'READY_FOR_MANUAL_REVOKE',
	};
}

interface Services {
	owner: TrainerGymAccessService;
	moderation: TrainerGymAccessAdminService;
	catalog: ProgramService;
}
export async function prepareRevokedProgramFixture(
	connection: Connection,
	env: NodeJS.ProcessEnv,
	services: Services,
	apply = false,
) {
	const before = await inspectRevokedProgramFixture(connection, env);
	const counts = { requested: 0, approved: 0, programsCreated: 0 };
	if (apply && before.phase !== 'MANUAL_REVOKED') {
		let access: TrainerGymAccess | null | undefined = before.current;
		if (!access) {
			const created = await services.owner.submitTrainerGymAccess(before.trainer._id, {
				gymId: String(before.gym._id),
				previousAccessId: String(before.previous._id),
				relationshipType: TrainerGymRelationshipType.FACILITY_PERMISSION,
				requestNote: revokedProgramNote,
			});
			access =
				(await connection.model<TrainerGymAccess>('TrainerGymAccess').findById(created._id).lean().exec()) ?? undefined;
			counts.requested++;
		}
		if (!access) fail('Expected fixture request unavailable.');
		if (access.status === Status.PENDING) {
			await services.moderation.reviewTrainerGymAccess(qaAccessReviewerId, {
				accessId: String(access._id),
				decision: Status.APPROVED,
			});
			counts.approved++;
		}
		if (!before.program) {
			await services.catalog.createProgram(before.trainer._id, before.input);
			counts.programsCreated++;
		}
	}
	const after = await inspectRevokedProgramFixture(connection, env);
	if (
		bson(after.originals) !== bson(before.originals) ||
		bson(
			after.history.filter((row) =>
				before.history.some((old) => String(old._id) === String(row._id) && old.requestNote !== revokedProgramNote),
			),
		) !== bson(before.history.filter((row) => row.requestNote !== revokedProgramNote))
	)
		fail('Unrelated Program/history changed during setup; inspect without replaying.');
	let publiclyEligible = false,
		approvedGymAvailable = false;
	if (after.program) {
		const choices = await services.owner.getMyApprovedGyms(after.trainer._id, {
			page: 1,
			limit: 100,
			search: { text: after.gym.gymName },
		});
		approvedGymAvailable = choices.list.some((row) => String(row._id) === String(after.gym._id));
		try {
			await services.catalog.getProgram(null, after.program._id);
			publiclyEligible = true;
		} catch (error) {
			if (!(error instanceof Error) || error.message !== 'Program not found') throw error;
		}
	}
	if (
		apply &&
		(!after.program ||
			(after.phase === 'READY_FOR_MANUAL_REVOKE' &&
				(after.current?.status !== Status.APPROVED || !publiclyEligible || !approvedGymAvailable)))
	)
		fail('Pre-revocation postcondition failed; inspect without replaying.');
	return {
		database: 'GymFlow_dev',
		applied: apply,
		phase: after.phase,
		counts,
		trainerId: String(after.trainer._id),
		gymId: String(after.gym._id),
		previousAccessId: String(after.previous._id),
		accessId: after.current ? String(after.current._id) : null,
		accessStatus: after.current?.status ?? null,
		programId: after.program ? String(after.program._id) : null,
		programName: revokedProgramName,
		programStatus: after.program?.programStatus ?? null,
		programLocation: after.input.programLocation,
		programAddress: after.input.programAddress,
		approvedGymAvailable,
		publiclyEligible,
	};
}

export async function runRevokedProgramFixture(env: NodeJS.ProcessEnv, apply = false) {
	const uri = requireQaAccessTarget(env);
	let app: TestingModule | undefined;
	try {
		app = await Test.createTestingModule({
			imports: [
				ConfigModule.forRoot({ ignoreEnvFile: true }),
				MongooseModule.forRoot(uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 15000 }),
				ComponentsModule,
			],
		}).compile();
		// Never call init(): normal application rollout hooks/backfills are not fixture setup.
		return await prepareRevokedProgramFixture(
			app.get<Connection>(getConnectionToken()),
			env,
			{
				owner: app.get(TrainerGymAccessService),
				moderation: app.get(TrainerGymAccessAdminService),
				catalog: app.get(ProgramService),
			},
			apply,
		);
	} finally {
		await app?.close();
	}
}

if (require.main === module) {
	loadEnv();
	const flags = process.argv.slice(2);
	if (flags.some((flag) => flag !== '--apply')) fail('Only --apply is supported; omit for read-only preview.');
	requireQaAccessTarget(process.env);
	mkdirSync('.tmp', { recursive: true });
	// Share the broad fixture lock so the two workflows cannot overlap locally.
	const lockPath = resolve('.tmp/trainer-gym-access-qa.lock'),
		lock = openSync(lockPath, 'wx');
	void runRevokedProgramFixture(process.env, flags.includes('--apply'))
		.then((result) => console.log(JSON.stringify(result, null, 2)))
		.catch((error: unknown) => {
			console.error(
				error instanceof RevokedProgramQaError
					? error.message
					: 'Revoked Program QA fixture failed; private diagnostics suppressed. Inspect partial setup before retrying.',
			);
			process.exitCode = 1;
		})
		.finally(() => {
			closeSync(lock);
			unlinkSync(lockPath);
		});
}
