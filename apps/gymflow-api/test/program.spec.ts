import { randomUUID } from 'node:crypto';
import 'reflect-metadata';
import { model, Types, PipelineStage, mongo } from 'mongoose';
import { assertProgram } from '../src/libs/program.validation';
import ProgramSchema from '../src/schemas/Program.model';
import { ProgramCategory, ProgramLocation, ProgramStatus, ProgramType } from '../src/libs/enums/program.enum';
import { MemberStatus, MemberType } from '../src/libs/enums/member.enum';
import { ProgramService } from '../src/components/program/program.service';
import { ProgramResolver } from '../src/components/program/program.resolver';
import { savedProgramStages } from '../src/libs/program.aggregation';

import { ProgramInput } from '../src/libs/dto/program/program.input';
import { ProgramUpdate } from '../src/libs/dto/program/program.update';
import { StatisticModifier } from '../src/libs/types/common';
import { dependency, query } from './helpers';

function primaryQuery<T>(value: T) {
	const result = { ...query(value), read: () => result, session: () => result };
	return result;
}

const id = new Types.ObjectId();
const owner = new Types.ObjectId();
const valid = (): ProgramInput => ({
	createRequestId: randomUUID(),
	programType: ProgramType.PT_1ON1,
	programCategory: ProgramCategory.MUSCLE_GAIN,
	programLocation: ProgramLocation.SEOUL,
	programName: 'Strength session',
	programAddress: 'Seoul gym',
	programPrice: 50000,
	programDuration: 60,
	programCapacity: 1,
	programImages: ['uploads/program/photo.png'],
});
describe('Program validation and persistence contract', () => {
	const ProgramModel = model('ProgramValidationTest', ProgramSchema);
	it.each([
		['programCategory', 'APARTMENT'],
		['programLocation', 'JEJU'],
		['programPrice', -1],
		['programPrice', 1.5],
		['programDuration', 0],
		['programCapacity', 0],
		['programCapacity', 2],
		['programImages', []],
		['programImages', ['']],
		['programImages', Array(6).fill('uploads/program/photo.png')],
		['programName', null],
		['programPrice', null],
		['programAddress', null],
	])('rejects invalid %s=%j', (key, value) => {
		expect(() => assertProgram({ ...valid(), [key]: value })).toThrow();
	});
	it('accepts a complete in-person program', () => expect(() => assertProgram(valid())).not.toThrow());
	it('accepts online with no address, rejects mismatched delivery/location', () => {
		const online = {
			...valid(),
			programType: ProgramType.ONLINE,
			programLocation: ProgramLocation.ONLINE,
			programAddress: null,
			programCapacity: 20,
		};
		expect(() => assertProgram(online)).not.toThrow();
		expect(() => assertProgram({ ...online, programLocation: ProgramLocation.SEOUL })).toThrow();
		expect(() => assertProgram({ ...valid(), programLocation: ProgramLocation.ONLINE })).toThrow();
	});
	it('validates schema defaults and arrays without opening a connection', async () => {
		const doc = new ProgramModel({ ...valid(), memberId: owner });
		await expect(doc.validate()).resolves.toBeUndefined();
		expect(doc.programStatus).toBe(ProgramStatus.ACTIVE);
		expect(doc.programLikes).toBe(0);
		expect(doc.programImages).toEqual(valid().programImages);
		await expect(new ProgramModel({ ...valid(), programCapacity: 3, memberId: owner }).validate()).rejects.toThrow();
		expect(ProgramSchema.get('collection')).toBe('programs');
		expect(ProgramSchema.indexes().every(([, options]) => !options.unique)).toBe(true);
	});
});

describe('Program lifecycle and discovery', () => {
	type State = ProgramInput & {
		_id: Types.ObjectId;
		memberId: Types.ObjectId;
		__v: number;
		programRevision: number;
		programStatus: ProgramStatus;
		programLikes: number;
		programViews: number;
		deletedAt?: Date;
	};
	let state: State;
	const mocks = () => ({
		modelMock: {
			db: {
				transaction: jest.fn(async (action: (session: object) => Promise<unknown>) => {
					const before = { ...state };
					try {
						return await action({});
					} catch (error) {
						state = before;
						throw error;
					}
				}),
			},
			findOne: jest.fn((filter: { memberId?: Types.ObjectId }) =>
				primaryQuery<State | null>(!filter.memberId || filter.memberId.equals(owner) ? { ...state } : null),
			),
			findOneAndUpdate: jest.fn(
				(
					filter: { __v?: number; programStatus?: ProgramStatus; programRevision?: number },
					update: { $set?: Partial<State>; $inc?: { __v?: number; programRevision?: number } },
				) => {
					if (
						(filter.__v !== undefined && filter.__v !== state.__v) ||
						(filter.programRevision !== undefined && filter.programRevision !== state.programRevision) ||
						(filter.programStatus && filter.programStatus !== state.programStatus)
					)
						return primaryQuery<State | null>(null);
					state = {
						...state,
						...update.$set,
						__v: state.__v + 1,
						programRevision: state.programRevision + (update.$inc?.programRevision ?? 0),
					};
					return primaryQuery<State | null>({ ...state });
				},
			),
			create: jest.fn((input: Partial<State>[]) => Promise.resolve(input.map((value) => ({ ...state, ...value })))),
			aggregate: jest.fn((...args: [PipelineStage[]]) => {
				void args;
				return query([{ list: [], metaCounter: [] }]);
			}),
			findOneAndDelete: jest.fn(() => primaryQuery(state)),
		},
		member: {
			memberStatsEditor: jest.fn<Promise<void>, [StatisticModifier]>(() => Promise.resolve()),
			getMember: jest.fn(() => Promise.resolve({ memberType: MemberType.TRAINER, memberStatus: MemberStatus.ACTIVE })),
		},
		like: {
			getFavoritePrograms: jest.fn<Promise<unknown>, [Types.ObjectId, { page: number; limit: number }]>(() =>
				Promise.resolve({ list: [], metaCounter: [] }),
			),
			removeProgramLikes: jest.fn<Promise<void>, [Types.ObjectId]>(() => Promise.resolve()),
		},
		view: { getVisitedPrograms: jest.fn(), removeProgramViews: jest.fn() },
		notifications: { deleteMany: jest.fn(() => primaryQuery({})) },
		reviewModel: { exists: jest.fn(() => primaryQuery<object | null>(null)) },
		reservationModel: {
			exists: jest.fn(() => primaryQuery<object | null>(null)),
			aggregate: jest.fn(() => primaryQuery<{ protectedCount: number; maxOccupied: number }[]>([])),
		},
	});
	let modelMock: ReturnType<typeof mocks>['modelMock'];
	let member: ReturnType<typeof mocks>['member'];
	let like: ReturnType<typeof mocks>['like'];
	let view: ReturnType<typeof mocks>['view'];
	let notifications: ReturnType<typeof mocks>['notifications'];
	let service: ProgramService;
	let reservationModel: ReturnType<typeof mocks>['reservationModel'];
	let reviewModel: ReturnType<typeof mocks>['reviewModel'];
	beforeEach(() => {
		state = {
			...valid(),
			_id: id,
			memberId: owner,
			__v: 0,
			programRevision: 0,
			programStatus: ProgramStatus.ACTIVE,
			programLikes: 0,
			programViews: 0,
		};
		({ modelMock, member, like, view, notifications, reservationModel, reviewModel } = mocks());
		service = new ProgramService(
			dependency(modelMock),
			dependency(notifications),
			dependency(member),
			dependency(view),
			dependency(like),
			dependency(reservationModel),
			dependency(reviewModel),
			dependency({ findOne: () => primaryQuery(null), create: jest.fn(() => Promise.resolve([])) }),
			dependency({ findOneAndUpdate: () => primaryQuery({ _id: owner, memberPrograms: 1 }) }),
			dependency({}),
		);
	});
	it.each([
		{ programType: ProgramType.GROUP_CLASS },
		{ programDuration: 30 },
		{ programLocation: ProgramLocation.BUSAN },
		{ programAddress: 'Busan gym' },
	])('rejects protected sensitive changes before any write: %j', async (patch) => {
		reservationModel.aggregate.mockReturnValue(primaryQuery([{ protectedCount: 1, maxOccupied: 1 }]));
		await expect(
			service.updateProgram(owner, { expectedRevision: state.programRevision, _id: id, ...patch }),
		).rejects.toThrow('upcoming reservations');
		expect(modelMock.findOneAndUpdate).not.toHaveBeenCalled();
		expect(member.memberStatsEditor).not.toHaveBeenCalled();
	});
	it('accepts unchanged/canonical values and price changes without a policy scan', async () => {
		await service.updateProgram(owner, {
			expectedRevision: state.programRevision,
			_id: id,
			...valid(),
			programAddress: ' Seoul gym ',
			programPrice: 60000,
		});
		expect(reservationModel.aggregate).not.toHaveBeenCalled();
		expect(state.programPrice).toBe(60000);
	});
	it('does not let ADMIN bypass protected edits', async () => {
		reservationModel.aggregate.mockReturnValue(primaryQuery([{ protectedCount: 1, maxOccupied: 1 }]));
		await expect(
			service.updateProgramByAdmin({ expectedRevision: state.programRevision, _id: id, programDuration: 30 }),
		).rejects.toThrow('upcoming reservations');
		expect(modelMock.findOneAndUpdate).not.toHaveBeenCalled();
	});
	it('checks capacity decreases against the maximum session and permits increases', async () => {
		state.programType = ProgramType.GROUP_CLASS;
		state.programCapacity = 8;
		reservationModel.aggregate.mockReturnValue(primaryQuery([{ protectedCount: 9, maxOccupied: 5 }]));
		await expect(
			service.updateProgram(owner, { expectedRevision: state.programRevision, _id: id, programCapacity: 4 }),
		).rejects.toThrow('occupied session seats');
		await service.updateProgram(owner, { expectedRevision: state.programRevision, _id: id, programCapacity: 5 });
		await service.updateProgram(owner, { expectedRevision: state.programRevision, _id: id, programCapacity: 6 });
		expect(state.programCapacity).toBe(6);
	});
	it('creates with authenticated ownership and ignores client counters/status', async () => {
		await service.createProgram(owner, {
			...valid(),
			memberId: id,
			programStatus: ProgramStatus.DELETE,
			programLikes: 999,
		} as ProgramInput);
		expect(modelMock.create).toHaveBeenCalledWith(
			[expect.objectContaining({ memberId: owner, programStatus: ProgramStatus.ACTIVE })],
			{ session: {} },
		);
		expect(modelMock.create.mock.calls[0][0][0]).not.toHaveProperty('programLikes');
		expect(modelMock.create.mock.calls[0][0][0]).not.toHaveProperty('createRequestId');
		expect(member.memberStatsEditor).not.toHaveBeenCalled();
	});
	it('returns a same-request retry conflict when create storage contention is exhausted', async () => {
		modelMock.db.transaction.mockRejectedValueOnce(
			new mongo.MongoServerError({
				code: 112,
				message: 'Owned write conflict',
				errorLabels: ['TransientTransactionError'],
			}),
		);
		await expect(service.createProgram(owner, valid())).rejects.toThrow('Retry the same request');
		expect(modelMock.create).not.toHaveBeenCalled();
	});
	it('rejects a non-trainer owner even when called directly', async () => {
		member.getMember.mockResolvedValue({ memberType: MemberType.USER, memberStatus: MemberStatus.ACTIVE });
		await expect(service.createProgram(owner, valid())).rejects.toThrow();
		expect(modelMock.create).not.toHaveBeenCalled();
	});
	it('pauses, resumes, and deletes with exactly one counter delta per transition', async () => {
		await service.updateProgram(owner, {
			expectedRevision: state.programRevision,
			_id: id,
			programStatus: ProgramStatus.PAUSED,
		});
		await service.updateProgram(owner, {
			expectedRevision: state.programRevision,
			_id: id,
			programStatus: ProgramStatus.PAUSED,
		});
		await service.updateProgram(owner, {
			expectedRevision: state.programRevision,
			_id: id,
			programName: 'Updated session',
		});
		await service.updateProgram(owner, {
			expectedRevision: state.programRevision,
			_id: id,
			programStatus: ProgramStatus.ACTIVE,
		});
		const deleted = await service.updateProgram(owner, {
			expectedRevision: state.programRevision,
			_id: id,
			programStatus: ProgramStatus.DELETE,
		});
		expect(deleted.deletedAt).toBeInstanceOf(Date);
		expect(member.memberStatsEditor.mock.calls.map(([input]) => input.modifier)).toEqual([-1, 1, -1]);
		await expect(
			service.updateProgram(owner, {
				expectedRevision: state.programRevision,
				_id: id,
				programStatus: ProgramStatus.ACTIVE,
			}),
		).rejects.toThrow();
		expect(member.memberStatsEditor).toHaveBeenCalledTimes(3);
	});
	it('validates the merged document and rejects null required fields', async () => {
		await expect(
			service.updateProgram(owner, {
				expectedRevision: state.programRevision,
				_id: id,
				programType: ProgramType.ONLINE,
			}),
		).rejects.toThrow();
		await expect(
			service.updateProgram(owner, {
				expectedRevision: state.programRevision,
				_id: id,
				programName: null,
			} as unknown as ProgramUpdate),
		).rejects.toThrow();
		expect(modelMock.findOneAndUpdate).not.toHaveBeenCalled();
	});
	it('denies another trainer and rejects stale concurrent edits without changing counters', async () => {
		await expect(
			service.updateProgram(new Types.ObjectId(), {
				expectedRevision: state.programRevision,
				_id: id,
				programName: 'Other',
			}),
		).rejects.toThrow();
		modelMock.findOneAndUpdate.mockReturnValue(query(null));
		await expect(
			service.updateProgram(owner, {
				expectedRevision: state.programRevision,
				_id: id,
				programStatus: ProgramStatus.PAUSED,
			}),
		).rejects.toThrow('Program is busy');
		expect(member.memberStatsEditor).not.toHaveBeenCalled();
	});
	it('filters and escapes literal name search; rejects invalid ranges and sorting', async () => {
		await service.getPrograms(null, {
			page: 1,
			limit: 10,
			search: {
				categoryList: [ProgramCategory.YOGA],
				locationList: [ProgramLocation.SEOUL],
				text: '[yoga]',
			},
		});
		const stages = modelMock.aggregate.mock.calls[0][0];
		expect(stages[0]).toMatchObject({ $match: { programName: { $regex: '\\[yoga\\]' } } });
		expect(stages[0]).toMatchObject({ $match: { programCategory: { $in: [ProgramCategory.YOGA] } } });
		const visibility = stages.findIndex((stage) => '$match' in stage && 'memberData.memberStatus' in stage.$match);
		expect(visibility).toBeGreaterThan(0);
		expect(visibility).toBeLessThan(stages.findIndex((stage) => '$facet' in stage));
		await expect(
			service.getPrograms(null, { page: 1, limit: 10, sort: 'memberPassword', search: {} }),
		).rejects.toThrow();
		await expect(
			service.getPrograms(null, { page: 1, limit: 10, search: { pricesRange: { start: 20, end: 10 } } }),
		).rejects.toThrow();
	});
	it('forces owner scope for trainer listings even when search specifies another trainer', async () => {
		await service.getTrainerPrograms(owner, { page: 1, limit: 10, search: { memberId: id.toHexString() } });
		expect(modelMock.aggregate.mock.calls[0][0][0]).toMatchObject({ $match: { memberId: owner } });
	});
	it('routes favorites to the saved-program service, not discovery', async () => {
		const resolver = new ProgramResolver(service);
		await resolver.getFavorites({ page: 1, limit: 10 }, owner);
		expect(like.getFavoritePrograms).toHaveBeenCalledWith(owner, { page: 1, limit: 10 });
		expect(modelMock.aggregate).not.toHaveBeenCalled();
	});
	it.each(['reservation', 'review'] as const)(
		'rejects %s history before cleanup and rolls back the version fence',
		async (kind) => {
			state.programStatus = ProgramStatus.DELETE;
			(kind === 'reservation' ? reservationModel : reviewModel).exists.mockReturnValue(primaryQuery({ _id: id }));
			await expect(service.removeProgramByAdmin(id)).rejects.toThrow('reservation or review history exists');
			expect(state.__v).toBe(0);
			expect(reservationModel.exists).toHaveBeenCalledWith({ programId: id });
			expect(reviewModel.exists).toHaveBeenCalledWith({ programId: id });
			expect(like.removeProgramLikes).not.toHaveBeenCalled();
			expect(view.removeProgramViews).not.toHaveBeenCalled();
			expect(notifications.deleteMany).not.toHaveBeenCalled();
			expect(modelMock.findOneAndDelete).not.toHaveBeenCalled();
		},
	);
	it('cleans child records before hard delete, without another owner decrement', async () => {
		state.programStatus = ProgramStatus.DELETE;
		await service.removeProgramByAdmin(id);
		expect(like.removeProgramLikes).toHaveBeenCalledWith(id, expect.anything());
		expect(view.removeProgramViews).toHaveBeenCalledWith(id, expect.anything());
		expect(notifications.deleteMany).toHaveBeenCalledWith({ programId: id });
		expect(member.memberStatsEditor).not.toHaveBeenCalled();
	});
	it('leaves the deleted parent available for retry when child cleanup fails', async () => {
		state.programStatus = ProgramStatus.DELETE;
		like.removeProgramLikes.mockRejectedValue(new Error('storage unavailable'));
		await expect(service.removeProgramByAdmin(id)).rejects.toThrow('storage unavailable');
		expect(modelMock.findOneAndDelete).not.toHaveBeenCalled();
	});
	it.each(['like', 'view'] as const)('%s saved lists count only visible programs', (kind) => {
		const stages = savedProgramStages(kind, owner, 2, 5);
		expect(stages[0]).toEqual({ $match: { [kind + 'Group']: 'PROGRAM', memberId: owner } });
		const visibility = stages.findIndex((stage) => '$match' in stage && 'memberData.memberStatus' in stage.$match);
		expect(visibility).toBeLessThan(stages.findIndex((stage) => '$facet' in stage));
		expect(stages.at(-1)).toMatchObject({ $facet: { list: [{ $skip: 5 }, { $limit: 5 }] } });
	});
});
