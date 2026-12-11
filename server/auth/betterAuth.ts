import { betterAuth } from 'better-auth';
import { isAPIError } from 'better-auth/api';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import type { Db } from '../db/client';
import * as schema from '../db/schema';
import type { ServerEnv } from '../env';
import type { AuthPort } from './port';

const DAY_S = 24 * 60 * 60;
/**
 * A session lasts 90 days and is extended to 90 days again (at most once a day) whenever it is used, so an
 * active coach is never signed out; a 7-day default made a week away from the app a forced re-sign-in.
 */
export const SESSION_EXPIRES_IN_S = 90 * DAY_S;
export const SESSION_UPDATE_AGE_S = DAY_S;

/**
 * Better Auth answers "no session" (no cookie, bad signature, unknown or expired token) with null, and a session
 * deleted while it was being refreshed with an UNAUTHORIZED error. Anything else (database down, timeout) is a
 * server failure, never a sign-out.
 */
function isSignedOutError(e: unknown): boolean {
  return isAPIError(e) && e.statusCode === 401;
}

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
    session: { expiresIn: SESSION_EXPIRES_IN_S, updateAge: SESSION_UPDATE_AGE_S },
    socialProviders: {
      google: {
        clientId: env.googleClientId ?? '',
        clientSecret: env.googleClientSecret ?? '',
      },
    },
  });
  return {
    async getUser(req) {
      try {
        const { headers, response: session } = await auth.api.getSession({
          headers: req.headers,
          returnHeaders: true,
        });
        const setCookies = headers.getSetCookie();
        if (!session) return { user: null, setCookies };
        const u = session.user;
        return {
          user: { id: u.id, name: u.name, email: u.email, ...(u.image ? { image: u.image } : {}) },
          setCookies,
        };
      } catch (e) {
        // Only a rejected session counts as signed out. A database error must not sign the user out: the
        // request fails with 500 and the client keeps its saved session (src/sync/session.ts).
        if (isSignedOutError(e)) return { user: null };
        throw e;
      }
    },
    handle: (req) => auth.handler(req),
  };
}
