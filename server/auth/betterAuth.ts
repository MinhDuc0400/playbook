import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import type { Db } from '../db/client';
import * as schema from '../db/schema';
import type { ServerEnv } from '../env';
import type { AuthPort } from './port';

/** Better Auth with Google sign-in over the Drizzle schema (sessions in the database). */
export function createBetterAuthPort(db: Db, env: ServerEnv): AuthPort {
  const auth = betterAuth({
    basePath: '/api/auth',
    secret: env.betterAuthSecret,
    baseURL: env.betterAuthUrl,
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
      },
    }),
    socialProviders: {
      google: {
        clientId: env.googleClientId ?? '',
        clientSecret: env.googleClientSecret ?? '',
      },
    },
  });
  return {
    async getUser(req) {
      const session = await auth.api.getSession({ headers: req.headers });
      if (!session) return null;
      const u = session.user;
      return { id: u.id, name: u.name, email: u.email, ...(u.image ? { image: u.image } : {}) };
    },
    handle: (req) => auth.handler(req),
  };
}
