import { liveDeps } from '../lib/deps';
import { pickerPage } from '../lib/picker';

export default (req: Request) => pickerPage(req, liveDeps());
export const config = { path: '/api/picker' };
