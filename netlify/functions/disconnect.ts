import { disconnect } from '../lib/auth';
import { liveDeps } from '../lib/deps';

export default (req: Request) => disconnect(req, liveDeps());
export const config = { path: '/api/disconnect' };
