import { fetchPage } from '../lib/fetchPage';

export default (req: Request) => fetchPage(req, { env: process.env, now: Date.now });
export const config = { path: '/api/fetch-page' };
