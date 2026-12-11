import { eq } from 'drizzle-orm';
import { SessionUserSchema } from '@/api/contract';
import type { Db } from '../db/client';
import type { ServerEnv } from '../env';
import { user } from '../db/schema';
import { errorResponse, json } from '../http/respond';
import type { AuthPort } from './port';

export const TEST_COOKIE = 'fb_test_user';

function cookieValue(req: Request, name: string): string | null {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) {
      try {
        return decodeURIComponent(rest.join('='));
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** Test-only auth: `POST /api/test/sign-in {id,name,email}` sets cookie `fb_test_user=<id>`. */
export function createTestAuthPort(db: Db, env: ServerEnv): AuthPort {
  if (!env.testAuth) throw new Error('test auth is disabled');
  return {
    async getUser(req) {
      const id = cookieValue(req, TEST_COOKIE);
      if (!id) return { user: null };
      const [row] = await db.select().from(user).where(eq(user.id, id));
      if (!row) return { user: null };
      return {
        user: { id: row.id, name: row.name, email: row.email, ...(row.image ? { image: row.image } : {}) },
      };
    },
    async handle(req) {
      const { pathname } = new URL(req.url);
      if (req.method !== 'POST' || pathname !== '/api/test/sign-in') return errorResponse('not-found');
      const parsed = SessionUserSchema.safeParse(await req.json().catch(() => null));
      if (!parsed.success) return errorResponse('bad-request');
      const u = parsed.data;
      await db
        .insert(user)
        .values({ id: u.id, name: u.name, email: u.email, image: u.image ?? null })
        .onConflictDoUpdate({
          target: user.id,
          set: { name: u.name, email: u.email, image: u.image ?? null, updatedAt: new Date() },
        });
      return json(u, 200, {
        'set-cookie': `${TEST_COOKIE}=${encodeURIComponent(u.id)}; HttpOnly; Path=/; SameSite=Lax`,
      });
    },
  };
}
