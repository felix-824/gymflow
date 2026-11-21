import { Schema } from 'mongoose';
import { MemberAuthType, MemberStatus, MemberType } from '../libs/enums/member.enum';

const MemberSchema = new Schema(
	{
		memberType: {
			type: String,
			enum: MemberType,
			default: MemberType.USER,
		},

		memberStatus: {
			type: String,
			enum: MemberStatus,
			default: MemberStatus.ACTIVE,
		},

		memberAuthType: {
			type: String,
			enum: MemberAuthType,
			default: MemberAuthType.PHONE,
		},

		memberPhone: {
			type: String,
			index: { unique: true, sparse: true },
			required: true,
		},

		memberNick: {
			type: String,
			index: { unique: true, sparse: true },
			required: true,
		},

		memberPassword: {
			type: String,
			select: false,
			required: function (this: { get(path: string): unknown }) {
				return !this.get('memberGoogleSub') && !this.get('memberNaverId');
			},
		},
		memberNaverId: { type: String, select: false, match: /^[\x21-\x7e]{1,255}$/ },
		memberGoogleSub: { type: String, select: false, match: /^[\x21-\x7e]{1,255}$/ },
		memberEmail: { type: String, select: false, maxlength: 320 },
		memberEmailVerified: { type: Boolean, select: false },

		memberFullName: {
			type: String,
		},

		memberImage: {
			type: String,
			default: '',
		},

		memberAddress: {
			type: String,
		},

		memberDesc: {
			type: String,
		},

		memberPrograms: {
			type: Number,
			default: 0,
		},

		memberArticles: {
			type: Number,
			default: 0,
		},

		memberFollowers: {
			type: Number,
			default: 0,
		},

		memberFollowings: {
			type: Number,
			default: 0,
		},

		memberPoints: {
			type: Number,
			default: 0,
		},

		memberLikes: {
			type: Number,
			default: 0,
		},

		memberViews: {
			type: Number,
			default: 0,
		},

		memberComments: {
			type: Number,
			default: 0,
		},

		memberRank: {
			type: Number,
			default: 0,
		},

		memberWarnings: {
			type: Number,
			default: 0,
		},

		memberBlocks: {
			type: Number,
			default: 0,
		},

		deletedAt: {
			type: Date,
		},
	},
	{ timestamps: true, collection: 'members' },
);

MemberSchema.index(
	{ memberGoogleSub: 1 },
	{ unique: true, partialFilterExpression: { memberGoogleSub: { $type: 'string' } } },
);
MemberSchema.index(
	{ memberNaverId: 1 },
	{ unique: true, partialFilterExpression: { memberNaverId: { $type: 'string' } } },
);
export default MemberSchema;
