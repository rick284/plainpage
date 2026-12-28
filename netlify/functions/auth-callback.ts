import { authCallback } from '../lib/auth';
import { liveDeps } from '../lib/deps';

export default (req: Request) => authCallback(req, liveDeps());
export const config = { path: '/api/auth-callback' };
