import { readData } from '#lib/server/data.ts';
import type { RequestHandler } from './$types';

// Only reached once static/data is no longer bundled: static assets are served before the Worker.
export const GET: RequestHandler = ({ params }) => readData(params.path);
