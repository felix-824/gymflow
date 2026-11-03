/** DEVELOPMENT / MANUAL QA ONLY. One fictional credential; never bootstrap the application. */
import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { config as loadEnv } from 'dotenv';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { validateSync } from 'class-validator';
import { Connection, createConnection, Model, mongo, Types } from 'mongoose';
import MemberSchema from '../src/schemas/Member.model';
import AuthSessionSchema from '../src/schemas/AuthSession.model';
import GymSchema from '../src/schemas/Gym.model';
import TrainerGymAccessSchema from '../src/schemas/TrainerGymAccess.model';
import { Member } from '../src/libs/dto/member/member';
import { LoginInput } from '../src/libs/dto/member/member.input';
import { MemberStatus, MemberType } from '../src/libs/enums/member.enum';
import { Gym } from '../src/libs/dto/gym/gym';
import { TrainerGymAccess } from '../src/libs/dto/trainer-gym-access/trainer-gym-access';
import { AuthService } from '../src/components/auth/auth.service';
import { MemberService } from '../src/components/member/member.service';
import { TrainerGymAccessService } from '../src/components/trainer-gym-access/trainer-gym-access.service';
import { fixtureIdentity } from './gym-qa-fixtures';
import { assertQaAccessConnection, requireQaAccessTarget } from './trainer-gym-access-qa';

export type QaLoginAuthSession = ConstructorParameters<typeof AuthService>[2] extends Model<infer Row> ? Row : never;

export const qaLoginTrainer = {
	_id: new Types.ObjectId(fixtureIdentity('member:2')),
	memberNick: 'g4f_jiwon',
	memberPhone: '00040000002',
	memberFullName: 'Jiwon Baek',
	memberDesc: 'Isolated GymFlow G4F development identity.',
	memberAuthType: 'PHONE',
	memberType: MemberType.TRAINER,
	memberStatus: MemberStatus.ACTIVE,
} as const;
// Fixed fictional fixture credential, confined to this guarded development-only module.
export const qaLoginPassword = 'GymQA2026!';

class QaLoginError extends Error {}
const fail = (message: string): never => {
	throw new QaLoginError(message);
};

export function requireQaLoginTarget(env: NodeJS.ProcessEnv): string {
	return requireQaAccessTarget(env); // Parses MONGO_DEV only; never constructs a production client.
}

export function assertQaLoginConnection(connection: Connection, env: NodeJS.ProcessEnv): void {
	assertQaAccessConnection(connection, env);
	if (connection.name !== 'GymFlow_dev' || connection.db?.databaseName !== 'GymFlow_dev')
		fail('Connected QA login database must be exactly GymFlow_dev.');
}

export function assertQaLoginTrainer(
	member: mongo.Document | null,
): asserts member is mongo.Document & { memberPassword: string } {
	if (
		!member ||
		String(member._id) !== String(qaLoginTrainer._id) ||
		Object.entries(qaLoginTrainer).some(([key, value]) => key !== '_id' && member[key] !== value) ||
		typeof member.memberPassword !== 'string' ||
		!/^\$2[aby]\$\d{2}\$/.test(member.memberPassword)
	)
		fail('Expected fictional ACTIVE Jiwon Trainer unavailable; no account changed.');
}

// Includes other Members' credentials, all sessions and every existing development collection.
// Only the selected password is omitted. No row, token, cookie or password hash is returned/logged.
export async function qaLoginPreservation(connection: Connection, env: NodeJS.ProcessEnv): Promise<string> {
	assertQaLoginConnection(connection, env);
	const digest = createHash('sha256');
	const names = (await connection.db!.listCollections({}, { nameOnly: true }).toArray())
		.map((collection) => collection.name)
		.sort();
	for (const name of names) {
		digest.update(name + '\0');
		const cursor = connection.db!.collection(name).find().sort({ _id: 1 });
		for await (const row of cursor) {
			const safe = { ...row };
			if (name === 'members' && String(row._id) === String(qaLoginTrainer._id)) delete safe.memberPassword;
			digest.update(mongo.BSON.serialize(safe));
		}
	}
	return digest.digest('hex');
}

export async function prepareQaTrainerLogin(connection: Connection, env: NodeJS.ProcessEnv, apply = false) {
	assertQaLoginConnection(connection, env);
	const input = Object.assign(new LoginInput(), {
		memberNick: qaLoginTrainer.memberNick,
		memberPassword: qaLoginPassword,
	});
	if (validateSync(input).length) fail('Development login credential does not satisfy current LoginInput rules.');
	const before = await qaLoginPreservation(connection, env);
	const collection = connection.db!.collection('members');
	const existing = await collection.findOne({ _id: qaLoginTrainer._id });
	assertQaLoginTrainer(existing);
	const members = connection.models.Member
		? connection.model<Member>('Member')
		: connection.model<Member>('Member', MemberSchema);
	const sessions = connection.models.AuthSession
		? connection.model<QaLoginAuthSession>('AuthSession')
		: connection.model<QaLoginAuthSession>('AuthSession', AuthSessionSchema);
	const auth = new AuthService(new JwtService(), members, sessions, new ConfigService(env));
	const alreadyUsable = await auth.comparePasswords(qaLoginPassword, existing.memberPassword);
	let changed = false;
	if (apply && !alreadyUsable) {
		const hashed = await auth.hashPassword(qaLoginPassword);
		if (hashed === qaLoginPassword || !(await auth.comparePasswords(qaLoginPassword, hashed)))
			fail('Development password hashing failed; no credential changed.');
		assertQaLoginConnection(connection, env);
		// Native compare-and-set changes only memberPassword: no timestamps, versions, hooks or session revocation.
		const updated = await collection.updateOne(
			{ ...qaLoginTrainer, memberPassword: existing.memberPassword },
			{ $set: { memberPassword: hashed } },
		);
		if (updated.matchedCount !== 1 || updated.modifiedCount !== 1)
			fail('Fixture identity/credential changed concurrently; reload before retrying.');
		changed = true;
	}
	let verification: {
		login: boolean;
		wrongPasswordRejected: boolean;
		identity: boolean;
		ownerAccessRead: boolean;
		accessCount: number;
		statuses: Record<string, number>;
	} | null = null;
	if (apply || alreadyUsable) {
		// Login uses only these two dependencies. Engagement dependencies are deliberately unavailable.
		// Calling the resolver would create an authSession, which this fixture must never do.
		const login = new MemberService(members, undefined!, auth, undefined!, undefined!);
		const authenticated = await login.login(input);
		if (
			String(authenticated._id) !== String(qaLoginTrainer._id) ||
			authenticated.memberType !== MemberType.TRAINER ||
			authenticated.memberStatus !== MemberStatus.ACTIVE
		)
			fail('Credential service did not return the expected ACTIVE TRAINER.');
		let wrongPasswordRejected = false;
		try {
			await login.login({ memberNick: qaLoginTrainer.memberNick, memberPassword: 'WrongQA000!' });
		} catch {
			wrongPasswordRejected = true;
		}
		if (!wrongPasswordRejected) fail('Wrong development password unexpectedly accepted.');
		const accesses = connection.models.TrainerGymAccess
			? connection.model<TrainerGymAccess>('TrainerGymAccess')
			: connection.model<TrainerGymAccess>('TrainerGymAccess', TrainerGymAccessSchema);
		const gyms = connection.models.Gym ? connection.model<Gym>('Gym') : connection.model<Gym>('Gym', GymSchema);
		const owner = new TrainerGymAccessService(accesses, members, gyms);
		let page = 1,
			count = 0,
			total = 0;
		const statuses: Record<string, number> = {};
		do {
			const result = await owner.getMyTrainerGymAccesses(authenticated._id, { page, limit: 100, search: {} });
			for (const row of result.list) statuses[row.status] = (statuses[row.status] ?? 0) + 1;
			count += result.list.length;
			total = result.metaCounter[0].total;
			if (!result.list.length && count < total) fail('Access history changed while checking the owner read.');
			page++;
		} while (count < total);
		verification = {
			login: true,
			wrongPasswordRejected,
			identity: true,
			ownerAccessRead: true,
			accessCount: count,
			statuses,
		};
	}
	if ((await qaLoginPreservation(connection, env)) !== before)
		fail(
			'Data outside the selected credential changed during verification; inspect concurrent activity. No restoration attempted.',
		);
	return {
		database: 'GymFlow_dev',
		trainer: 'Jiwon Baek',
		memberId: String(qaLoginTrainer._id),
		loginIdentifier: qaLoginTrainer.memberNick,
		role: 'TRAINER',
		status: 'ACTIVE',
		applied: apply,
		changed,
		alreadyUsable,
		wouldChange: !apply && !alreadyUsable,
		preserved: true,
		sessionsCreated: 0,
		verification,
	};
}

export async function runQaTrainerLogin(env: NodeJS.ProcessEnv, apply = false) {
	const uri = requireQaLoginTarget(env);
	const connection = await createConnection(uri, {
		autoIndex: false,
		autoCreate: false,
		serverSelectionTimeoutMS: 15000,
	}).asPromise();
	try {
		return await prepareQaTrainerLogin(connection, env, apply);
	} finally {
		await connection.close();
	}
}

if (require.main === module) {
	loadEnv();
	const flags = process.argv.slice(2);
	if (flags.some((flag) => flag !== '--apply')) fail('Only --apply is supported; omit for a read-only preview.');
	void runQaTrainerLogin(process.env, flags.includes('--apply'))
		.then((result) => console.log(JSON.stringify(result, null, 2)))
		.catch((error: unknown) => {
			console.error(
				error instanceof QaLoginError
					? error.message
					: 'Development QA login setup failed; secret diagnostics suppressed.',
			);
			process.exitCode = 1;
		});
}
