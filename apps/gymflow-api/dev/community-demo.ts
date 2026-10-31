/**
 * Development-only Community dataset. Preview is the default; --apply inserts.
 * Run from the backend root with node -r ts-node/register.
 */
import 'reflect-metadata';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { config as loadEnv } from 'dotenv';
import { Connection, createConnection, Types } from 'mongoose';
import * as bcrypt from 'bcryptjs';
import sharp from 'sharp';
import MemberSchema from '../src/schemas/Member.model';
import BoardArticleSchema from '../src/schemas/BoardArticle.model';
import { MemberStatus, MemberType } from '../src/libs/enums/member.enum';
import { BoardArticleCategory as Category, BoardArticleStatus } from '../src/libs/enums/board-article.enum';
import { uploadRoot } from '../src/libs/upload-storage';
import { assertDemoConnection, requireDemoTarget, verifyExistingDemo } from './home-trainer-demo';

export function communityDemoId(key: string): Types.ObjectId {
	return new Types.ObjectId(
		createHash('sha256')
			.update('gymflow-community-demo-v1:' + key)
			.digest('hex')
			.slice(0, 24),
	);
}

const sampleNote =
	'<p><em>Original editorial sample for the GymFlow development portfolio, not a member testimonial.</em></p>';

// Two NEWS + one FREE provide three Highlights without changing its two queries.
// The fourth TIP also exercises normal Community category filtering.
export const communityStories = [
	{
		key: 'sustainable-strength',
		category: Category.NEWS,
		title: 'A Practical Guide to Sustainable Strength',
		date: '2026-10-28T09:00:00.000Z',
		image: 'a930295d-08b0-45f1-8370-cac84a7c3eeb.jpg',
		digest: '100e79e03bd6836bb002cd4c854f53817d7a3a7f68abd93b4822a9c21751a2a2',
		body: '<p>A useful training routine begins with a place in your week, not an ambitious list of exercises. This new Movement Journal guide starts with a simple question: what can you return to consistently?</p><h2>Make room for practice</h2><p>Choose a manageable schedule and a few movements you want to learn. A trainer can help match the starting point to your experience and available equipment. Keep a short note of what you practised and what felt clear or unfamiliar.</p><h2>Let the routine evolve</h2><p>Review the plan after several sessions. Keep what fits your life, discuss uncertain movements with your trainer and adjust the workload rather than treating every missed session as a failure. The goal is a routine you can keep learning from.</p>',
	},
	{
		key: 'twelve-week-journal',
		category: Category.NEWS,
		title: 'What a Twelve-Week Training Log Can Teach',
		date: '2026-10-29T09:00:00.000Z',
		image: '265e7003-ae01-449f-a2b1-9095625b2c1c.jpg',
		digest: '8f1e16765b550a828c4236f531535de6089beeedf7e755bb279c76d6dbfb5508',
		body: '<p>Our latest journal template explores progress without a dramatic before-and-after claim. It is an invitation to notice patterns, not a report about a real member.</p><h2>Record more than numbers</h2><p>Alongside exercises and session dates, leave room for a brief reflection: which movement felt more familiar, what question would you ask your trainer, and how well did the session fit your day?</p><h2>Look back with context</h2><p>At the end of each four-week block, compare your notes rather than judging a single workout. A quieter week may reflect travel or a busy schedule. Use that context to discuss the next block with your trainer. No particular physical result or timeline is promised.</p>',
	},
	{
		key: 'finding-your-style',
		category: Category.FREE,
		title: 'Finding a Training Style That Fits Your Life',
		date: '2026-10-30T09:00:00.000Z',
		image: '1b328be5-e7b0-4afc-a27b-d79931e9be87.jpg',
		digest: '02ac5c5fe57e2b365b825eb64cbf015ff4e5e52c4b6abb272d7b66c7a58df8e3',
		body: '<p>Some people enjoy the focus of personal coaching. Others look forward to the shared rhythm of a small class or the convenience of joining online. There is room for different ways to begin.</p><h2>Start with your preferences</h2><p>Think about the setting in which you feel comfortable asking questions, the time you can realistically set aside and the kind of guidance you want. Read a Program description closely and ask the trainer what a typical session involves.</p><h2>A question for the community</h2><p>What makes a session easy to return to: a welcoming group, a clear plan, a familiar location or a flexible time? Sharing those preferences can be more useful than trying to find one training style that suits everyone.</p>',
	},
	{
		key: 'recovery-days',
		category: Category.TIP,
		title: 'Making Space for Recovery in Your Routine',
		date: '2026-10-31T09:00:00.000Z',
		image: 'a01909cc-1b2d-4907-9542-9b036243e19a.png',
		digest: '50dfc52f1c083d6a905bfaa3025f234802549ab74e6cb78439982ebe2d3c16e0',
		body: '<p>A training calendar can leave space between demanding sessions. A recovery day does not need to become another performance target.</p><h2>Keep the plan flexible</h2><p>You might choose a quiet walk, gentle movement you already know or simply time away from scheduled exercise. Discuss the balance of training and rest with your trainer, especially when your usual routine changes.</p><h2>Use your notes</h2><p>Record how a session felt and bring recurring concerns to the next conversation. This is general editorial content, not an individual training or medical plan. Persistent pain or unusual symptoms belong in a conversation with a qualified healthcare professional.</p>',
	},
] as const;

export const communityAuthor = {
	_id: communityDemoId('author'),
	memberNick: 'movement_journal',
	memberPhone: '00060010000',
	memberFullName: 'Movement Journal',
	memberType: MemberType.USER,
	memberStatus: MemberStatus.ACTIVE,
	memberDesc:
		'Fictional editorial author for original GymFlow development portfolio stories, not a real member or testimonial.',
	memberArticles: communityStories.length,
};

export function communityArticlePlan() {
	return communityStories.map((story) => ({
		_id: communityDemoId('article:' + story.key),
		memberId: communityAuthor._id,
		articleCategory: story.category,
		articleStatus: BoardArticleStatus.ACTIVE,
		articleTitle: story.title,
		articleContent: story.body + sampleNote,
		articleImage: 'uploads/article/' + story.image,
		createdAt: new Date(story.date),
		updatedAt: new Date(story.date),
		__v: 0,
	}));
}

export async function verifyCommunityAssets(env: NodeJS.ProcessEnv): Promise<void> {
	const root = uploadRoot(env);
	for (const story of communityStories) {
		const bytes = await readFile(path.join(root, 'article', story.image));
		const metadata = await sharp(bytes).metadata();
		if (
			createHash('sha256').update(bytes).digest('hex') !== story.digest ||
			(metadata.width ?? 0) < 640 ||
			(metadata.height ?? 0) < 420
		)
			throw new Error('Community image missing or changed; existing approved local assets are required.');
	}
}

export async function seedCommunity(connection: Connection, env: NodeJS.ProcessEnv, apply = false) {
	assertDemoConnection(connection, env);
	const members = connection.model('CommunityDemoMember', MemberSchema);
	const articles = connection.model('CommunityDemoArticle', BoardArticleSchema);
	const plan = communityArticlePlan();
	await new members({ ...communityAuthor, memberPassword: 'validation-only-not-persisted' }).validate();
	for (const article of plan) await new articles(article).validate();
	const result = {
		applied: apply,
		created: 0,
		reused: 0,
		authorsCreated: 0,
		authorsReused: 0,
		skipped: 0,
		conflicted: 0,
	};
	const session = await connection.startSession();
	try {
		session.startTransaction();
		const existingAuthor = await members.findById(communityAuthor._id).session(session).lean().exec();
		const reuseAuthor = verifyExistingDemo(existingAuthor, communityAuthor);
		const collision = await members
			.exists({
				_id: { $ne: communityAuthor._id },
				$or: [{ memberNick: communityAuthor.memberNick }, { memberPhone: communityAuthor.memberPhone }],
			})
			.session(session);
		if (collision) throw new Error('Community author nickname/phone collision; existing records preserved.');
		const ownedCount = await articles.countDocuments({ memberId: communityAuthor._id }).session(session);
		if (ownedCount !== (reuseAuthor ? plan.length : 0))
			throw new Error('Community demo author/article count conflict; existing records preserved.');
		for (const article of plan) {
			const existing = await articles.findById(article._id).session(session).lean().exec();
			const reused = verifyExistingDemo(existing, article);
			if (reused !== reuseAuthor)
				throw new Error('Incomplete Community demo identity set; existing records preserved.');
			const titleCollision = await articles
				.exists({ _id: { $ne: article._id }, articleTitle: article.articleTitle })
				.session(session);
			if (titleCollision) throw new Error('Community demo title collision; existing records preserved.');
			if (reused) result.reused++;
		}
		if (reuseAuthor) result.authorsReused++;
		else if (apply) {
			const memberPassword = await bcrypt.hash(randomBytes(48).toString('base64url'), await bcrypt.genSalt());
			assertDemoConnection(connection, env);
			await members.create([{ ...communityAuthor, memberPassword }], { session });
			result.authorsCreated++;
			for (const article of plan) {
				assertDemoConnection(connection, env);
				await articles.create([article], { session, timestamps: false });
				result.created++;
			}
		}
		if (apply) {
			assertDemoConnection(connection, env);
			await session.commitTransaction();
		} else await session.abortTransaction();
		return {
			...result,
			authorId: communityAuthor._id,
			articles: plan.map(({ _id, articleTitle, articleCategory, createdAt }) => ({
				_id,
				articleTitle,
				articleCategory,
				createdAt,
			})),
		};
	} catch (error) {
		if (session.inTransaction()) await session.abortTransaction();
		throw error;
	} finally {
		await session.endSession();
	}
}

export async function restoreCommunity(env: NodeJS.ProcessEnv, apply = false) {
	const uri = requireDemoTarget(env);
	await verifyCommunityAssets(env);
	const connection = await createConnection(uri, {
		autoCreate: false,
		autoIndex: false,
		serverSelectionTimeoutMS: 15000,
	}).asPromise();
	try {
		return await seedCommunity(connection, env, apply);
	} finally {
		await connection.close();
	}
}

if (require.main === module) {
	loadEnv();
	const flags = process.argv.slice(2);
	if (flags.some((flag) => flag !== '--apply'))
		throw new Error('Only --apply is supported; omit it for read-only preview.');
	void restoreCommunity(process.env, flags.includes('--apply'))
		.then((result) => console.log(JSON.stringify(result, null, 2)))
		.catch(() => {
			console.error(
				JSON.stringify({
					applied: false,
					committedCreated: 0,
					conflicted: 1,
					message:
						'Community seed refused or rolled back; check development target, assets and identity/count conflicts.',
				}),
			);
			process.exitCode = 1;
		});
}
