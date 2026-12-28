import { token } from '../lib/auth';
import { liveDeps } from '../lib/deps';

export default (req: Request) => token(req, liveDeps());
export const config = { path: '/api/token' };
