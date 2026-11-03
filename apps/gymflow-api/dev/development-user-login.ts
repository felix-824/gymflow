/** DEVELOPMENT / MANUAL QA ONLY. One fictional USER; never bootstrap the application. */
import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { config as loadEnv } from 'dotenv';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InternalServerErrorException } from '@nestjs/common';
import { validateSync } from 'class-validator';
import { Connection, createConnection, Model, mongo, Types } from 'mongoose';
import MemberSchema from '../src/schemas/Member.model';
import AuthSessionSchema from '../src/schemas/AuthSession.model';
import { Member } from '../src/libs/dto/member/member';
import { LoginInput, MemberInput } from '../src/libs/dto/member/member.input';
import { MemberAuthType, MemberStatus, MemberType } from '../src/libs/enums/member.enum';
import { Message } from '../src/libs/enums/common.enum';
import { AuthService } from '../src/components/auth/auth.service';
import { MemberService } from '../src/components/member/member.service';
import { assertQaAccessConnection, requireQaAccessTarget } from './trainer-gym-access-qa';

type QaUserAuthSession = ConstructorParameters<typeof AuthService>[2] extends Model<infer Row> ? Row : never;

export const qaLoginUser = {
	_id: new Types.ObjectId(createHash('sha256').update('gymflow-development-user-login-v1').digest('hex').slice(0, 24)),
	memberNick: 'g4f_userqa',
	memberPhone: '00040000999',
	memberFullName: 'GymFlow QA User',
	memberDesc: 'DEVELOPMENT / QA ONLY: fictional USER for manual Reservation QA. Never use outside GymFlow_dev.',
	memberAuthType: MemberAuthType.PHONE,
	memberType: MemberType.USER,
	memberStatus: MemberStatus.ACTIVE,
} as const;
// Approved fictional credential, confined to development helper/documentation scope.
export const qaUserPassword = 'GymUserQA26!';

class QaUserLoginError extends Error {}
function fail(message: string): never {
	throw new QaUserLoginError(message);
}

export function requireQaUserTarget(env: NodeJS.ProcessEnv): string {
	return requireQaAccessTarget(env); // Parses MONGO_DEV only; never constructs a production client.
}

export function assertQaUserConnection(connection: Connection, env: NodeJS.ProcessEnv): void {
	assertQaAccessConnection(connection, env);
}

export function assertQaUserIdentity(
	member: mongo.Document | null,
): asserts member is mongo.Document & { memberPassword: string } {
	if (
		!member ||
		String(member._id) !== String(qaLoginUser._id) ||
		Object.entries(qaLoginUser).some(([key, value]) => key !== '_id' && member[key] !== value) ||
		typeof member.memberPassword !== 'string' ||
		!/^\$2[aby]\$\d{2}\$/.test(member.memberPassword)
	)
		fail('Unexpected QA USER identity, role or credential; existing accounts preserved.');
}

// Includes all existing credentials, sessions, documents and index metadata. Only the new QA row is omitted.
// Digests never expose rows, tokens or password hashes.
export async function qaUserPreservation(connection: Connection, env: NodeJS.ProcessEnv): Promise<string> {
	assertQaUserConnection(connection, env);
	const digest = createHash('sha256');
	const collections = (await connection.db!.listCollections().toArray()).sort((a, b) => a.name.localeCompare(b.name));
	for (const collection of collections) {
		digest.update(mongo.BSON.serialize(collection));
		const source = connection.db!.collection(collection.name);
		const indexes = (await source.listIndexes().toArray()) as mongo.IndexDescriptionInfo[];
		indexes.sort((a, b) => String(a.name).localeCompare(String(b.name)));
		for (const index of indexes) digest.update(mongo.BSON.serialize(index));
		const filter = collection.name === 'members' ? { _id: { $ne: qaLoginUser._id } } : {};
		for await (const row of source.find(filter).sort({ _id: 1 })) digest.update(mongo.BSON.serialize(row));
	}
	return digest.digest('hex');
}

function qaUserInput(): LoginInput {
	const input = Object.assign(new LoginInput(), {
		memberNick: qaLoginUser.memberNick,
		memberPassword: qaUserPassword,
	});
	const signup = Object.assign(new MemberInput(), {
		...input,
		memberPhone: qaLoginUser.memberPhone,
		memberAuthType: qaLoginUser.memberAuthType,
		memberType: MemberType.USER,
	});
	if (validateSync(input).length || validateSync(signup).length)
		fail('QA credential does not satisfy current signup/login input rules.');
	return input;
}

export async function prepareQaUserLogin(connection: Connection, env: NodeJS.ProcessEnv, apply = false) {
	assertQaUserConnection(connection, env);
	const input = qaUserInput();
	const collection = connection.db!.collection('members');
	const indexes = (await collection.listIndexes().toArray()) as mongo.IndexDescriptionInfo[];
	for (const field of ['memberNick', 'memberPhone']) {
		if (
			!indexes.some(
				(index) =>
					index.unique &&
					Object.keys(index.key).length === 1 &&
					index.key[field] === 1 &&
					!index.partialFilterExpression &&
					(!index.collation || index.collation.locale === 'simple'),
			)
		)
			fail('Existing unique Member nickname/phone indexes required; no index repair attempted.');
	}
	const before = await qaUserPreservation(connection, env);
	const matches = await collection
		.find({
			$or: [{ _id: qaLoginUser._id }, { memberNick: qaLoginUser.memberNick }, { memberPhone: qaLoginUser.memberPhone }],
		})
		.toArray();
	if (matches.length > 1) fail('QA USER nickname/phone/ID collision; existing accounts preserved.');
	const existing = matches[0] ?? null;
	if (existing) assertQaUserIdentity(existing);
	const existingBytes = existing ? Buffer.from(mongo.BSON.serialize(existing)) : null;
	const members = connection.models.Member
		? connection.model<Member>('Member')
		: connection.model<Member>('Member', MemberSchema);
	const sessions = connection.models.AuthSession
		? connection.model<QaUserAuthSession>('AuthSession')
		: connection.model<QaUserAuthSession>('AuthSession', AuthSessionSchema);
	const auth = new AuthService(new JwtService(), members, sessions, new ConfigService(env));
	if (existing && !(await auth.comparePasswords(qaUserPassword, existing.memberPassword)))
		fail('Existing QA USER password differs; no password reset attempted.');
	let created = false;
	if (!existing && apply) {
		const hashed = await auth.hashPassword(qaUserPassword);
		if (!/^\$2[aby]\$\d{2}\$/.test(hashed) || !(await auth.comparePasswords(qaUserPassword, hashed)))
			fail('QA USER password hashing failed; no account created.');
		const draft = new members({ ...qaLoginUser, memberPassword: hashed });
		await draft.validate();
		assertQaUserConnection(connection, env);
		try {
			// Normal Member schema defaults/timestamps; no signup resolver, session or unrelated counters.
			await draft.save();
		} catch (error: unknown) {
			if (error instanceof mongo.MongoServerError && error.code === 11000)
				fail('QA USER identity collided during creation; inspect read-only before rerunning.');
			throw error;
		}
		created = true;
	}
	let verification: { login: boolean; wrongPasswordRejected: boolean; identity: boolean; userRole: boolean } | null =
		null;
	if (existing || created) {
		// The real credential path is MemberService.login -> AuthService.comparePasswords.
		// Do not invoke the GraphQL login resolver: it creates a persistent authSession.
		const service = new MemberService(members, undefined!, auth, undefined!, undefined!);
		const authenticated = await service.login(input);
		const identity = await service.getMyMember(authenticated._id);
		if (
			String(authenticated._id) !== String(qaLoginUser._id) ||
			String(identity._id) !== String(qaLoginUser._id) ||
			authenticated.memberType !== MemberType.USER ||
			identity.memberType !== MemberType.USER ||
			authenticated.memberStatus !== MemberStatus.ACTIVE ||
			identity.memberStatus !== MemberStatus.ACTIVE
		)
			fail('Credential/identity service did not resolve the expected ACTIVE USER.');
		let wrongPasswordRejected = false;
		try {
			await service.login({ memberNick: qaLoginUser.memberNick, memberPassword: 'WrongQA000!' });
		} catch (error: unknown) {
			wrongPasswordRejected =
				error instanceof InternalServerErrorException && error.message === String(Message.WRONG_PASSWORD);
		}
		if (!wrongPasswordRejected) fail('Wrong-password rejection was not confirmed.');
		verification = { login: true, wrongPasswordRejected, identity: true, userRole: true };
	}
	const afterMember = await collection.findOne({ _id: qaLoginUser._id });
	if (existing || created) assertQaUserIdentity(afterMember);
	if (existingBytes && (!afterMember || !existingBytes.equals(mongo.BSON.serialize(afterMember))))
		fail('Existing QA USER changed during verification; inspect concurrent activity. No restoration attempted.');
	if ((await qaUserPreservation(connection, env)) !== before)
		fail('Unrelated development data/indexes changed; inspect concurrent activity. No restoration attempted.');
	return {
		database: 'GymFlow_dev',
		memberId: String(qaLoginUser._id),
		loginIdentifier: qaLoginUser.memberNick,
		role: 'USER',
		status: 'ACTIVE',
		applied: apply,
		created: created ? 1 : 0,
		reused: existing ? 1 : 0,
		wouldCreate: !existing && !apply,
		preserved: true,
		sessionsCreated: 0,
		verification,
	};
}

export async function runQaUserLogin(env: NodeJS.ProcessEnv, apply = false) {
	const uri = requireQaUserTarget(env);
	qaUserInput();
	const connection = await createConnection(uri, {
		autoIndex: false,
		autoCreate: false,
		serverSelectionTimeoutMS: 15000,
	}).asPromise();
	try {
		return await prepareQaUserLogin(connection, env, apply);
	} finally {
		await connection.close();
	}
}

if (require.main === module) {
	loadEnv();
	const flags = process.argv.slice(2);
	if (flags.some((flag) => flag !== '--apply')) fail('Only --apply is supported; omit for a read-only preview.');
	void runQaUserLogin(process.env, flags.includes('--apply'))
		.then((result) => console.log(JSON.stringify(result, null, 2)))
		.catch((error: unknown) => {
			console.error(
				error instanceof QaUserLoginError
					? error.message
					: 'Development USER login setup failed; secret diagnostics suppressed.',
			);
			process.exitCode = 1;
		});
}
