import { registerEnumType } from '@nestjs/graphql';

export enum TrainerGymAccessStatus {
	PENDING = 'PENDING',
	APPROVED = 'APPROVED',
	REJECTED = 'REJECTED',
	REVOKED = 'REVOKED',
}

export enum TrainerGymRelationshipType {
	WORKS_HERE = 'WORKS_HERE',
	INDEPENDENT_TRAINER = 'INDEPENDENT_TRAINER',
	FACILITY_PERMISSION = 'FACILITY_PERMISSION',
}

registerEnumType(TrainerGymAccessStatus, { name: 'TrainerGymAccessStatus' });
registerEnumType(TrainerGymRelationshipType, { name: 'TrainerGymRelationshipType' });
