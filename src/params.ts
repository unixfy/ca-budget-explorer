import { defineParams } from '@sveltejs/kit/params';
import { POINT_IN_TIME_LABELS, type PointInTime } from '#lib/data/schema.ts';

export const params = defineParams({
	pointInTime: (p) => (p in POINT_IN_TIME_LABELS ? (p as PointInTime) : undefined)
});
