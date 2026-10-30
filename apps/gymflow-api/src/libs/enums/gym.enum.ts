import { registerEnumType } from '@nestjs/graphql';

export enum GymStatus {
	ACTIVE = 'ACTIVE',
	PAUSED = 'PAUSED',
	DELETE = 'DELETE',
}

export enum GymLocation {
	SEOUL = 'SEOUL',
	GYEONGGI = 'GYEONGGI',
	INCHEON = 'INCHEON',
	BUSAN = 'BUSAN',
	DAEGU = 'DAEGU',
	DAEJEON = 'DAEJEON',
	GWANGJU = 'GWANGJU',
	ETC = 'ETC',
}

export enum GymAmenity {
	PARKING = 'PARKING',
	SHOWER = 'SHOWER',
	LOCKER = 'LOCKER',
	SAUNA = 'SAUNA',
	WIFI = 'WIFI',
	TOWEL = 'TOWEL',
}

registerEnumType(GymStatus, { name: 'GymStatus' });
registerEnumType(GymLocation, { name: 'GymLocation' });
registerEnumType(GymAmenity, { name: 'GymAmenity' });

export const GYM_MAX_IMAGES = 5;
export const gymSorts = ['createdAt', 'updatedAt'] as const;
export const GYM_IMAGE_PATH =
	/^uploads\/gym\/[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.(jpg|png|webp)$/;
export const GYM_PHONE = /^(?=(?:\D*\d){7,15}\D*$)\+?[0-9 ()-]+$/;
