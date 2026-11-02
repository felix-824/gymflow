/** Explicit fictional development approvals, not migrated verification evidence. Preview by default. */
import 'reflect-metadata';
import { openSync, closeSync, unlinkSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { config as loadEnv } from 'dotenv';
import { Connection, createConnection, mongo, Types } from 'mongoose';
import MemberSchema from '../src/schemas/Member.model';
import GymSchema from '../src/schemas/Gym.model';
import ProgramSchema from '../src/schemas/Program.model';
import TrainerGymAccessSchema from '../src/schemas/TrainerGymAccess.model';
import { Member } from '../src/libs/dto/member/member';
import { Gym } from '../src/libs/dto/gym/gym';
import { Program } from '../src/libs/dto/program/program';
import { ProgramType } from '../src/libs/enums/program.enum';
import { TrainerGymAccess } from '../src/libs/dto/trainer-gym-access/trainer-gym-access';
import {
	TrainerGymAccessStatus as Status,
	TrainerGymRelationshipType,
} from '../src/libs/enums/trainer-gym-access.enum';
import { TrainerGymAccessService } from '../src/components/trainer-gym-access/trainer-gym-access.service';
import { TrainerGymAccessAdminService } from '../src/components/trainer-gym-access/trainer-gym-access-admin.service';
import { criticalMongoIndexes } from '../src/database/mongo-readiness';
import { fixtureIdentity, fixtureRequestId, fixtureMarker, gymPlan, programPlan } from './gym-qa-fixtures';
import { demoId, demoTrainers } from './home-trainer-demo';
import { gymDemoPlans, gymDemoProgram } from './gym-detail-demo';

export const qaAccessMarker = 'DEVELOPMENT / QA DEMO: TG-B4';
// Inspected current development reviewer. The old G4F operator is a USER and is never promoted/reused as Admin.
export const qaAccessReviewerId = new Types.ObjectId('6ae6e5a9f321162ff6f180e9');
export const qaRejectionReason =
	qaAccessMarker + ' intentionally rejected for UI workflow QA; not verification evidence.';
export const qaRevocationReason =
	qaAccessMarker + ' intentionally revoked for UI workflow QA; not verification evidence.';
export const qaAccessNote = (key: string) =>
	qaAccessMarker + ' ' + key + '. Fictional facility permission, not real-world verification evidence.';

class QaAccessError extends Error {}
const fail = (message: string): never => {
	throw new QaAccessError(message);
};
type Row = Record<string, unknown> & { _id: Types.ObjectId };
interface Plan {
	key: string;
	trainerId: Types.ObjectId;
	gymId: Types.ObjectId;
	desired: Status;
	purpose: string;
}
interface Action extends Plan {
	currentId?: Types.ObjectId;
	currentStatus?: Status;
	create: boolean;
	steps: Status[];
}

export function requireQaAccessTarget(env: NodeJS.ProcessEnv): string {
	try {
		if (
			env.NODE_ENV?.trim().toLowerCase() === 'production' ||
			!env.MONGO_DEV ||
			env.MONGO_DEV !== env.MONGO_DEV.trim() ||
			env.MONGO_DEV === env.MONGO_PROD
		)
			throw new Error();
		// Parse development only; never construct or connect a production client.
		const options = new mongo.MongoClient(env.MONGO_DEV).options;
		if (options.dbName !== 'GymFlow_dev' || options.readPreference.mode !== 'primary' || options.writeConcern?.w === 0)
			throw new Error();
		return env.MONGO_DEV;
	} catch {
		return fail('QA access fixture requires an explicit non-production GymFlow_dev target.');
	}
}
export function assertQaAccessConnection(connection: Connection, env: NodeJS.ProcessEnv): void {
	requireQaAccessTarget(env);
	if (connection.name !== 'GymFlow_dev' || connection.db?.databaseName !== 'GymFlow_dev')
		fail('Connected database must be exactly GymFlow_dev.');
}

function models(connection: Connection) {
	return {
		accesses: connection.models.TrainerGymAccess
			? connection.model<TrainerGymAccess>('TrainerGymAccess')
			: connection.model<TrainerGymAccess>('TrainerGymAccess', TrainerGymAccessSchema),
		members: connection.models.Member
			? connection.model<Member>('Member')
			: connection.model<Member>('Member', MemberSchema),
		gyms: connection.models.Gym ? connection.model<Gym>('Gym') : connection.model<Gym>('Gym', GymSchema),
	};
}
function equal(actual: unknown, expected: unknown, label: string) {
	if (!isDeepStrictEqual(actual, expected)) fail('Unexpected development fixture ' + label + '; preserved.');
}

async function indexState(connection: Connection) {
	const missingAccess: { key: Record<string, 1 | -1>; options: mongo.CreateIndexesOptions }[] = [];
	const ready: string[] = [];
	const required: { collection: string; key: Record<string, 1 | -1>; options: mongo.CreateIndexesOptions }[] = [
		...criticalMongoIndexes.filter((index) => index.collection !== 'trainerGymAccesses'),
		...TrainerGymAccessSchema.indexes().map(([key, options]) => ({
			collection: 'trainerGymAccesses',
			key: key as Record<string, 1 | -1>,
			options: {
				...(options.unique ? { unique: true } : {}),
				...(options.partialFilterExpression ? { partialFilterExpression: options.partialFilterExpression } : {}),
			} satisfies mongo.CreateIndexesOptions,
		})),
	];
	for (const index of required) {
		let existing: mongo.IndexDescriptionInfo[] = [];
		try {
			existing = (await connection
				.db!.collection(index.collection)
				.listIndexes()
				.toArray()) as mongo.IndexDescriptionInfo[];
		} catch (error) {
			if (!(error instanceof mongo.MongoServerError) || error.code !== 26) throw error;
		}
		const sameKeys = existing.filter(
			(value) => JSON.stringify(Object.entries(value.key)) === JSON.stringify(Object.entries(index.key)),
		);
		const compatible = sameKeys.find(
			(value) =>
				Boolean(value.unique) === Boolean(index.options.unique) &&
				Boolean(value.sparse) === Boolean(index.options.sparse) &&
				value.expireAfterSeconds === index.options.expireAfterSeconds &&
				isDeepStrictEqual(value.partialFilterExpression, index.options.partialFilterExpression) &&
				(!value.collation || value.collation.locale === 'simple'),
		);
		if (sameKeys.length && !compatible)
			fail('Incompatible development index on ' + index.collection + '; no repair attempted.');
		if (compatible) ready.push(index.collection + ':' + compatible.name);
		else if (index.collection === 'trainerGymAccesses') missingAccess.push({ key: index.key, options: index.options });
		else fail('Missing existing critical development index on ' + index.collection + '; operator review required.');
	}
	return { criticalCount: criticalMongoIndexes.length, ready, missingAccess };
}

async function provenance(
	connection: Connection,
): Promise<{ plans: Plan[]; programIds: string[]; linkedPrograms: number; onlinePrograms: number }> {
	const db = connection.db!;
	const gyms = await db.collection<Row>('gyms').find().toArray();
	const definitions = gymPlan(['uploads/gym/10000000-0000-4000-8000-000000000001.jpg']);
	equal(gyms.length, definitions.length, 'Gym count');
	const venues = new Map<string, { id: string; input: (typeof definitions)[number]['input'] }>();
	for (const definition of definitions) {
		const matches = gyms.filter((gym) => gym.gymName === definition.input.gymName);
		if (matches.length !== 1) fail('Expected unique fictional Gym unavailable.');
		const row = matches[0];
		const stable = gymDemoPlans.find((gym) => gym.gymName === definition.input.gymName);
		if (stable) equal(row._id, stable._id, 'Gym identity');
		for (const field of ['gymLocation', 'gymAddress'] as const) equal(row[field], definition.input[field], field);
		equal(row.gymStatus, definition.status, 'Gym lifecycle');
		if (typeof row.gymDesc !== 'string' || !row.gymDesc.includes(fixtureMarker))
			fail('Unverified fictional Gym marker.');
		venues.set(definition.key, { id: String(row._id), input: definition.input });
	}
	const members = await db.collection<Row>('members').find().toArray();
	const reviewer = members.find((row) => row._id.equals(qaAccessReviewerId));
	if (
		!reviewer ||
		reviewer.memberNick !== 'Admin' ||
		reviewer.memberType !== 'ADMIN' ||
		reviewer.memberStatus !== 'ACTIVE'
	)
		fail('Expected current ACTIVE development Admin unavailable; no role changes permitted.');
	const g4fOwners = [new Types.ObjectId(fixtureIdentity('member:1')), new Types.ObjectId(fixtureIdentity('member:2'))];
	for (const [index, id] of g4fOwners.entries()) {
		const member = members.find((row) => row._id.equals(id));
		if (
			!member ||
			member.memberNick !== ['g4f_haneul', 'g4f_jiwon'][index] ||
			member.memberDesc !== 'Isolated GymFlow G4F development identity.' ||
			member.memberType !== 'TRAINER' ||
			member.memberStatus !== 'ACTIVE'
		)
			fail('Unverified G4F Trainer identity.');
	}
	for (const definition of demoTrainers) {
		const member = members.find((row) => row._id.equals(demoId('member:' + definition.key)));
		if (
			!member ||
			member.memberNick !== definition.key.replaceAll('-', '_') ||
			member.memberFullName !== definition.name ||
			member.memberDesc !== definition.bio ||
			member.memberType !== 'TRAINER' ||
			member.memberStatus !== 'ACTIVE'
		)
			fail('Unverified Home demo Trainer identity.');
	}
	const specs: {
		id: Types.ObjectId;
		memberId: Types.ObjectId;
		gymId: string | null;
		name: string;
		type: string;
		desc: string;
	}[] = [];
	for (const definition of programPlan(venues, ['uploads/program/qa-one.jpg', 'uploads/program/qa-two.jpg'])) {
		const memberId = g4fOwners[definition.trainer];
		const receipts = await db
			.collection<{ programId: Types.ObjectId }>('programCreateRequests')
			.find({ memberId, createRequestId: fixtureRequestId(definition.key) })
			.toArray();
		if (receipts.length !== 1) fail('G4F creation receipt provenance unavailable.');
		specs.push({
			id: receipts[0].programId,
			memberId,
			gymId: definition.input.gymId ?? null,
			name: definition.input.programName,
			type: definition.input.programType,
			desc: definition.input.programDesc!,
		});
	}
	for (const definition of demoTrainers)
		specs.push({
			id: demoId('program:' + definition.key),
			memberId: demoId('member:' + definition.key),
			gymId: definition.type === ProgramType.ONLINE ? null : venues.get('aerin')!.id,
			name: definition.program,
			type: definition.type,
			desc: definition.bio,
		});
	const detail = gymDemoProgram();
	specs.push({
		id: detail._id,
		memberId: detail.memberId,
		gymId: String(detail.gymId),
		name: detail.programName,
		type: detail.programType,
		desc: detail.programDesc,
	});
	const programs = await db.collection<Row>('programs').find().toArray();
	equal(programs.map((row) => String(row._id)).sort(), specs.map((row) => String(row.id)).sort(), 'Program set');
	const ProgramValidation = connection.models.Tgb4ProgramValidation
		? connection.model<Program>('Tgb4ProgramValidation')
		: connection.model<Program>('Tgb4ProgramValidation', ProgramSchema);
	const pairs = new Map<string, Plan>();
	for (const spec of specs) {
		const row = programs.find((program) => program._id.equals(spec.id))!;
		equal(row.memberId, spec.memberId, 'Program owner');
		equal(row.programName, spec.name, 'Program name');
		equal(row.programType, spec.type, 'Program type');
		equal(row.programDesc, spec.desc, 'Program marker');
		equal(row.programStatus, 'ACTIVE', 'Program lifecycle');
		equal(
			row.gymId == null
				? null
				: row.gymId instanceof Types.ObjectId
					? row.gymId.toHexString()
					: fail('Unexpected stored Program Gym identity.'),
			spec.gymId,
			'Program venue',
		);
		if (!Number.isSafeInteger(row.programRevision))
			fail('Program startup backfill would be required; cutover blocked.');
		await new ProgramValidation(row).validate();
		if (spec.gymId) {
			const gym = gyms.find((value) => String(value._id) === spec.gymId)!;
			equal(row.programLocation, gym.gymLocation, 'Program/Gym location');
			equal(row.programAddress, gym.gymAddress, 'Program/Gym address');
			const key = String(spec.memberId) + ':' + spec.gymId;
			pairs.set(key, {
				key,
				trainerId: spec.memberId,
				gymId: gym._id,
				desired: Status.APPROVED,
				purpose: 'verified existing fictional Program authorization',
			});
		}
	}
	for (const id of [...g4fOwners, ...demoTrainers.map((row) => demoId('member:' + row.key))])
		equal(
			members.find((row) => row._id.equals(id))!.memberPrograms,
			programs.filter((row) => isDeepStrictEqual(row.memberId, id) && row.programStatus === 'ACTIVE').length,
			'Trainer Program counter',
		);
	const plans = [...pairs.values()].sort((left, right) => left.key.localeCompare(right.key));
	for (const [key, desired] of [
		['yeoul', Status.APPROVED],
		['onmul', Status.PENDING],
		['sori', Status.REJECTED],
		['haeon', Status.REVOKED],
	] as const)
		plans.push({
			key: 'ui:' + key,
			trainerId: g4fOwners[1],
			gymId: new Types.ObjectId(venues.get(key)!.id),
			desired,
			purpose:
				key === 'yeoul'
					? 'approved access alone must not derive a Trainer without Programs'
					: 'separate fictional UI lifecycle example',
		});
	return {
		plans,
		programIds: specs.map((row) => String(row.id)),
		linkedPrograms: specs.filter((row) => row.gymId).length,
		onlinePrograms: specs.filter((row) => row.type === 'ONLINE').length,
	};
}

function planAction(plan: Plan, history: TrainerGymAccess[]): Action {
	for (const row of history) {
		if (
			row.requestNote !== qaAccessNote(plan.key) ||
			row.relationshipType !== TrainerGymRelationshipType.FACILITY_PERMISSION ||
			(row.reviewedBy && !row.reviewedBy.equals(qaAccessReviewerId)) ||
			(row.revokedBy && !row.revokedBy.equals(qaAccessReviewerId)) ||
			(row.rejectionReason && !row.rejectionReason.startsWith(qaAccessMarker)) ||
			(row.revocationReason && !row.revocationReason.startsWith(qaAccessMarker))
		)
			fail('Unexpected manual/non-fixture access history; preserved.');
		if (row.status !== Status.PENDING && (!row.reviewedBy || !row.reviewedAt))
			fail('Inconsistent fixture review history.');
		if (
			row.status === Status.PENDING &&
			(row.reviewedBy ||
				row.reviewedAt ||
				row.rejectionReason ||
				row.revokedBy ||
				row.revokedAt ||
				row.revocationReason)
		)
			fail('Inconsistent fixture pending history.');
		if (row.status === Status.REJECTED && !row.rejectionReason) fail('Inconsistent fixture rejection history.');
		if (row.status !== Status.REVOKED && (row.revokedBy || row.revokedAt || row.revocationReason))
			fail('Inconsistent fixture revocation metadata.');
		if ([Status.APPROVED, Status.REVOKED].includes(row.status) && row.rejectionReason)
			fail('Inconsistent fixture approval metadata.');
		if (row.status === Status.REVOKED && (!row.revokedBy || !row.revokedAt || !row.revocationReason))
			fail('Inconsistent fixture revocation history.');
		if (row.previousAccessId && !history.some((value) => value._id.equals(row.previousAccessId)))
			fail('Cross-pair fixture history linkage.');
	}
	const current = history[0];
	const action: Action = { ...plan, currentId: current?._id, currentStatus: current?.status, create: false, steps: [] };
	if (current?.status === plan.desired) return action;
	if (current?.status === Status.APPROVED) {
		if (plan.desired !== Status.REVOKED) fail('Fixture intent conflicts with existing approved workflow; preserved.');
		action.steps = [Status.REVOKED];
		return action;
	}
	action.create = !current || [Status.REJECTED, Status.REVOKED].includes(current.status);
	action.steps =
		plan.desired === Status.PENDING
			? []
			: plan.desired === Status.REJECTED
				? [Status.REJECTED]
				: plan.desired === Status.REVOKED
					? [Status.APPROVED, Status.REVOKED]
					: [Status.APPROVED];
	return action;
}

export async function inspectQaAccessFixture(connection: Connection, env: NodeJS.ProcessEnv) {
	assertQaAccessConnection(connection, env);
	const hello = (await connection.db!.command({ hello: 1 })) as {
		setName?: string;
		msg?: string;
		logicalSessionTimeoutMinutes?: number;
		isWritablePrimary?: boolean;
	};
	if ((!hello.setName && hello.msg !== 'isdbgrid') || !hello.logicalSessionTimeoutMinutes || !hello.isWritablePrimary)
		fail('QA workflow requires a transaction-capable writable topology before any index/data write.');
	const source = await provenance(connection);
	const { accesses } = models(connection);
	const all = await accesses.find().sort({ createdAt: -1, _id: -1 }).lean().exec();
	for (const row of all) await new accesses(row).validate();
	for (const row of all)
		if (!source.plans.some((plan) => plan.trainerId.equals(row.trainerId) && plan.gymId.equals(row.gymId)))
			fail('Unexpected access pair outside the explicit QA plan; preserved.');
	const actions = source.plans.map((plan) => {
		const history = all.filter((row) => plan.trainerId.equals(row.trainerId) && plan.gymId.equals(row.gymId));
		if (history.filter((row) => [Status.PENDING, Status.APPROVED].includes(row.status)).length > 1)
			fail('Duplicate operational QA pair; no index/data repair attempted.');
		return planAction(plan, history);
	});
	return {
		database: 'GymFlow_dev',
		...source,
		actions,
		indexes: await indexState(connection),
		reviewerId: qaAccessReviewerId,
	};
}

export async function applyQaAccessFixture(connection: Connection, env: NodeJS.ProcessEnv, apply = false) {
	const preview = await inspectQaAccessFixture(connection, env);
	const counts = { created: 0, reviewed: 0, revoked: 0, reused: 0 };
	if (!apply) return { ...preview, applied: false, counts, indexesCreated: [] as string[] };
	assertQaAccessConnection(connection, env);
	const indexesCreated: string[] = [];
	for (const index of preview.indexes.missingAccess) {
		indexesCreated.push(await connection.db!.collection('trainerGymAccesses').createIndex(index.key, index.options));
	}
	const { accesses, members, gyms } = models(connection);
	const owner = new TrainerGymAccessService(accesses, members, gyms),
		admin = new TrainerGymAccessAdminService(accesses, members, gyms);
	for (const action of preview.actions) {
		assertQaAccessConnection(connection, env);
		const latest = await accesses
			.findOne({ trainerId: action.trainerId, gymId: action.gymId })
			.sort({ createdAt: -1, _id: -1 })
			.lean()
			.exec();
		if (String(latest?._id) !== String(action.currentId) || latest?.status !== action.currentStatus)
			fail('Concurrent access history change; stop and inspect before rerunning.');
		if (!action.create && !action.steps.length) {
			counts.reused++;
			continue;
		}
		let record = latest;
		if (action.create) {
			const created = await owner.submitTrainerGymAccess(action.trainerId, {
				gymId: String(action.gymId),
				relationshipType: TrainerGymRelationshipType.FACILITY_PERMISSION,
				requestNote: qaAccessNote(action.key),
				...(latest ? { previousAccessId: String(latest._id) } : {}),
			});
			record = await accesses.findById(created._id).lean().exec();
			counts.created++;
		}
		if (!record) fail('Expected fixture request unavailable.');
		for (const decision of action.steps) {
			if (decision === Status.REVOKED) {
				await admin.revokeTrainerGymAccess(qaAccessReviewerId, {
					accessId: String(record!._id),
					revocationReason: qaRevocationReason,
				});
				counts.revoked++;
			} else {
				await admin.reviewTrainerGymAccess(qaAccessReviewerId, {
					accessId: String(record!._id),
					decision,
					...(decision === Status.REJECTED ? { rejectionReason: qaRejectionReason } : {}),
				});
				counts.reviewed++;
			}
		}
	}
	const after = await inspectQaAccessFixture(connection, env);
	if (after.actions.some((action) => action.create || action.steps.length) || after.indexes.missingAccess.length)
		fail('QA fixture postcondition failed; inspect before rerunning.');
	return { ...after, applied: true, counts, indexesCreated };
}

export async function runQaAccessFixture(env: NodeJS.ProcessEnv, apply = false) {
	const uri = requireQaAccessTarget(env);
	const connection = await createConnection(uri, {
		autoIndex: false,
		autoCreate: false,
		serverSelectionTimeoutMS: 15000,
	}).asPromise();
	try {
		return await applyQaAccessFixture(connection, env, apply);
	} finally {
		await connection.close();
	}
}

if (require.main === module) {
	loadEnv();
	const flags = process.argv.slice(2);
	if (flags.some((flag) => flag !== '--apply')) fail('Only --apply is supported; omit for read-only preview.');
	requireQaAccessTarget(process.env);
	mkdirSync('.tmp', { recursive: true });
	const lockPath = resolve('.tmp/trainer-gym-access-qa.lock');
	const lock = openSync(lockPath, 'wx');
	void runQaAccessFixture(process.env, flags.includes('--apply'))
		.then((result) => console.log(JSON.stringify(result, null, 2)))
		.catch((error: unknown) => {
			console.error(
				error instanceof QaAccessError
					? error.message
					: 'QA access cutover failed; secret diagnostics suppressed. Stop and inspect any partial workflow before rerunning.',
			);
			process.exitCode = 1;
		})
		.finally(() => {
			closeSync(lock);
			unlinkSync(lockPath);
		});
}
