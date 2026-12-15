import { readData } from '#lib/server/data.ts';
import type { RequestHandler } from './$types';

// Static assets are served before the Worker, so a bundled static/data (gitignored) would shadow this.
export const GET: RequestHandler = ({ params }) => readData(params.path);
