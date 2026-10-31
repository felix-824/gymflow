import { Connection, createConnection, mongo } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { assertDemoConnection, requireDemoTarget } from '../dev/home-trainer-demo';
import { communityArticlePlan, communityAuthor, communityDemoId, seedCommunity } from '../dev/community-demo';
import { BoardArticleStatus } from '../src/libs/enums/board-article.enum';
import { lookupMember } from '../src/libs/config';

describe('Community development target and content', () => {
	test.each(['production', ' Production '])('refuses environment %s', (NODE_ENV) => {
		expect(() => requireDemoTarget({ NODE_ENV, MONGO_DEV: 'mongodb://localhost/GymFlow_dev' })).toThrow();
	});
	test.each(['GymFlow', 'test', 'gymflow_dev', ''])('refuses database %s', (name) => {
		expect(() => requireDemoTarget({ MONGO_DEV: 'mongodb://localhost/' + name })).toThrow();
	});
	test('requires an explicit target isolated from production', () => {
		expect(() => requireDemoTarget({})).toThrow();
		expect(() =>
			requireDemoTarget({ MONGO_DEV: 'mongodb://localhost/GymFlow_dev', MONGO_PROD: 'mongodb://other/GymFlow_dev' }),
		).toThrow();
	});
	test('checks actual database independently', () => {
		expect(() =>
			assertDemoConnection({ name: 'GymFlow', db: { databaseName: 'GymFlow' } } as Connection, {
				MONGO_DEV: 'mongodb://localhost/GymFlow_dev',
			}),
		).toThrow();
	});
	test('IDs, dates, revisions, categories and original sample disclosure are deterministic', () => {
		expect(communityDemoId('author').equals(communityDemoId('author'))).toBe(true);
		const plan = communityArticlePlan();
		expect(new Set(plan.map((article) => article._id.toString())).size).toBe(4);
		expect(new Set(plan.map((article) => article.createdAt.toISOString())).size).toBe(4);
		expect(plan.map((article) => article.articleCategory)).toEqual(['NEWS', 'NEWS', 'FREE', 'TIP']);
		for (const article of plan) {
			expect(article.articleStatus).toBe(BoardArticleStatus.ACTIVE);
			expect(article.__v).toBe(0);
			expect(article.articleContent).toContain('not a member testimonial');
			expect(article.articleContent).not.toMatch(/<script|onerror=|javascript:/i);
			expect(article.articleImage).toMatch(/^uploads\/article\/.+\.(jpg|png)$/);
		}
	});
});

// The only database used by these tests is their owned disposable replica set.
describe('Community demo persistence and preservation', () => {
	let repl: MongoMemoryReplSet;
	let connection: Connection;
	let env: NodeJS.ProcessEnv;
	const collections = ['members', 'boardArticles', 'programs', 'gyms', 'reservations', 'comments', 'likes', 'views'];
	const snapshot = async (excludeDemos = false) => {
		const articles = communityArticlePlan().map((article) => article._id);
		return mongo.BSON.EJSON.stringify(
			await Promise.all(
				collections.map(async (name) => ({
					name,
					rows: await connection
						.db!.collection(name)
						.find({
							_id: {
								$nin: !excludeDemos
									? []
									: name === 'members'
										? [communityAuthor._id]
										: name === 'boardArticles'
											? articles
											: [],
							},
						})
						.sort({ _id: 1 })
						.toArray(),
				})),
			),
		);
	};
	beforeAll(async () => {
		repl = await MongoMemoryReplSet.create({
			binary: { version: '8.2.6', downloadDir: '.tmp/mongodb-binaries' },
			replSet: { count: 1 },
		});
		env = { NODE_ENV: 'test', MONGO_DEV: repl.getUri('GymFlow_dev') };
		connection = await createConnection(env.MONGO_DEV!, { autoCreate: false, autoIndex: false }).asPromise();
	}, 120000);
	beforeEach(async () => {
		await connection.db!.dropDatabase();
		for (const name of collections) await connection.db!.createCollection(name);
		await connection.db!.collection('members').createIndex({ memberNick: 1 }, { unique: true });
		await connection.db!.collection('members').createIndex({ memberPhone: 1 }, { unique: true });
		await connection
			.db!.collection('members')
			.insertOne({ memberNick: 'g5_qa_trainer', memberPhone: 'existing', memberArticles: 0 });
		for (const name of collections.filter((name) => name !== 'members'))
			await connection.db!.collection(name).insertOne({ preserved: true });
	});
	afterAll(async () => {
		await connection?.close();
		await repl?.stop();
	});
	test('preview performs no writes', async () => {
		const before = await snapshot();
		expect(await seedCommunity(connection, env)).toMatchObject({ applied: false, created: 0, authorsCreated: 0 });
		expect(await snapshot()).toBe(before);
	});
	test('creates only intended records, resolves public author and genuinely reuses without writes', async () => {
		const before = await snapshot();
		expect(await seedCommunity(connection, env, true)).toMatchObject({
			created: 4,
			authorsCreated: 1,
			reused: 0,
			conflicted: 0,
		});
		expect(await snapshot(true)).toBe(before);
		const stored = await connection
			.db!.collection<{
				articleCategory: string;
				__v: number;
				articleViews: number;
				articleLikes: number;
				articleComments: number;
			}>('boardArticles')
			.find({ memberId: communityAuthor._id })
			.sort({ createdAt: -1 })
			.toArray();
		expect(stored.map((article) => article.articleCategory)).toEqual(['TIP', 'FREE', 'NEWS', 'NEWS']);
		for (const article of stored) {
			expect(article.__v).toBe(0);
			expect([article.articleViews, article.articleLikes, article.articleComments]).toEqual([0, 0, 0]);
		}
		const author = await connection.db!.collection('members').findOne({ _id: communityAuthor._id });
		expect(author?.memberType).toBe('USER');
		expect(author?.memberStatus).toBe('ACTIVE');
		expect(author?.memberArticles).toBe(4);
		expect(author?.memberPassword).toMatch(/^\$2[aby]\$/);
		const publicRows = await connection
			.db!.collection('boardArticles')
			.aggregate([
				{ $match: { articleStatus: 'ACTIVE' } },
				{ $sort: { createdAt: -1 } },
				lookupMember,
				{ $unwind: '$memberData' },
			])
			.toArray();
		expect(publicRows).toHaveLength(4);
		expect(
			publicRows.every(
				(article) => (article.memberData as { memberNick: string }).memberNick === communityAuthor.memberNick,
			),
		).toBe(true);
		expect(publicRows.every((article) => !('memberPassword' in (article.memberData as object)))).toBe(true);
		const seeded = await snapshot();
		expect(await seedCommunity(connection, env, true)).toMatchObject({
			created: 0,
			authorsCreated: 0,
			reused: 4,
			authorsReused: 1,
			skipped: 0,
			conflicted: 0,
		});
		expect(await snapshot()).toBe(seeded);
	});
	test('author natural-key collision preserves all existing data', async () => {
		await connection
			.db!.collection('members')
			.insertOne({ memberNick: communityAuthor.memberNick, memberPhone: 'other' });
		const before = await snapshot();
		await expect(seedCommunity(connection, env, true)).rejects.toThrow('collision');
		expect(await snapshot()).toBe(before);
	});
	test('article ID collision preserves all existing data', async () => {
		await connection
			.db!.collection('boardArticles')
			.insertOne({ _id: communityArticlePlan()[2]._id, articleTitle: 'Unrelated existing content' });
		const before = await snapshot();
		await expect(seedCommunity(connection, env, true)).rejects.toThrow('collision');
		expect(await snapshot()).toBe(before);
	});
	test('same title at another ID is not duplicated', async () => {
		await connection
			.db!.collection('boardArticles')
			.insertOne({ articleTitle: communityArticlePlan()[1].articleTitle });
		const before = await snapshot();
		await expect(seedCommunity(connection, env, true)).rejects.toThrow('title collision');
		expect(await snapshot()).toBe(before);
	});
	test('edited demos fail closed without resetting revision or content', async () => {
		await seedCommunity(connection, env, true);
		await connection
			.db!.collection('boardArticles')
			.updateOne({ _id: communityArticlePlan()[0]._id }, { $set: { articleTitle: 'A locally edited story', __v: 1 } });
		const before = await snapshot();
		await expect(seedCommunity(connection, env, true)).rejects.toThrow('edited record');
		expect(await snapshot()).toBe(before);
	});
	test('legitimate engagement is preserved on reuse', async () => {
		await seedCommunity(connection, env, true);
		await connection
			.db!.collection('boardArticles')
			.updateOne({ _id: communityArticlePlan()[0]._id }, { $inc: { articleViews: 1 } });
		const before = await snapshot();
		expect(await seedCommunity(connection, env, true)).toMatchObject({ created: 0, reused: 4 });
		expect(await snapshot()).toBe(before);
	});
	test('a write failure rolls back the new author and every new article', async () => {
		await connection.db!.collection('boardArticles').createIndex({ memberId: 1 }, { unique: true });
		const before = await snapshot();
		await expect(seedCommunity(connection, env, true)).rejects.toThrow();
		expect(await snapshot()).toBe(before);
	});
	test('refuses an inconsistent existing author count', async () => {
		await seedCommunity(connection, env, true);
		await connection.db!.collection('members').updateOne({ _id: communityAuthor._id }, { $set: { memberArticles: 3 } });
		const before = await snapshot();
		await expect(seedCommunity(connection, env, true)).rejects.toThrow();
		expect(await snapshot()).toBe(before);
	});
	test('refuses production before any writes', async () => {
		const before = await snapshot();
		await expect(seedCommunity(connection, { ...env, NODE_ENV: 'production' }, true)).rejects.toThrow();
		expect(await snapshot()).toBe(before);
	});
});
