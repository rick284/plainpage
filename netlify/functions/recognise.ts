import { livePurse } from '../lib/purse';
import { recognise } from '../lib/recognise';

export default (req: Request) => recognise(req, { env: process.env, fetch, now: Date.now, purse: livePurse() });
export const config = { path: '/api/recognise' };
