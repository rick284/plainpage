import { authStart } from '../lib/auth';
import { liveDeps } from '../lib/deps';

export default (req: Request) => authStart(req, liveDeps());
export const config = { path: '/api/auth-start' };
