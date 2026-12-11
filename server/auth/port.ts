import type { SessionUser } from '@/api/contract';
import type { Db } from '../db/client';
import type { ServerEnv } from '../env';
import { createBetterAuthPort } from './betterAuth';
import { createTestAuthPort } from './testAuth';

export interface AuthPort {
  getUser(req: Request): Promise<SessionUser | null>;
  /** `/api/auth/*` and `/api/test/sign-in`. */
  handle(req: Request): Promise<Response>;
}

/** Test port only with FLAGBOOK_TEST_AUTH=1 outside production; otherwise Better Auth. */
export function createAuthPort(db: Db, env: ServerEnv): AuthPort {
  return env.testAuth && env.nodeEnv !== 'production'
    ? createTestAuthPort(db)
    : createBetterAuthPort(db, env);
}
