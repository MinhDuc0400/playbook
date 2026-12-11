import { API } from '@/api/routes';
import type { MeResponse, SessionUser } from '@/api/contract';
import type { AuthPort } from '../auth/port';
import type { Db } from '../db/client';
import type { ServerEnv } from '../env';
import { ensurePersonalSpace, listMySpaces } from '../spaces/personal';
import { checkContentType, readBodyCapped, requireUser } from './guards';
import { errorResponse, json } from './respond';

export interface AppDeps {
  db: Db;
  auth: AuthPort;
  env: ServerEnv;
  now: () => Date;
}

export interface HandlerCtx {
  req: Request;
  params: Record<string, string>;
  user: SessionUser | null;
  deps: AppDeps;
}
export type Handler = (ctx: HandlerCtx) => Promise<Response>;
export type RouteKey = keyof typeof API;
export type RouteTable = Partial<Record<RouteKey, Handler>>;

const table: RouteTable = {};

/** Later tasks add their handlers here from their own modules. */
export function registerRoutes(routes: RouteTable): void {
  Object.assign(table, routes);
}

/** Routes that work without a session. */
const PUBLIC_ROUTES: ReadonlySet<RouteKey> = new Set<RouteKey>(['publicShare', 'testSignIn']);

interface Compiled {
  key: RouteKey;
  method: string;
  segments: string[];
}

const compiled: Compiled[] = (Object.keys(API) as RouteKey[]).map((key) => {
  const [method = '', path = ''] = API[key].split(' ');
  return { key, method, segments: path.split('/') };
});

function match(method: string, pathname: string): { key: RouteKey; params: Record<string, string> } | null {
  const parts = pathname.split('/');
  for (const r of compiled) {
    if (r.method !== method || r.segments.length !== parts.length) continue;
    const params: Record<string, string> = {};
    const ok = r.segments.every((seg, i) => {
      const part = parts[i] ?? '';
      if (seg.startsWith(':')) {
        if (!part) return false;
        params[seg.slice(1)] = decodeURIComponent(part);
        return true;
      }
      return seg === part;
    });
    if (ok) return { key: r.key, params };
  }
  return null;
}

registerRoutes({
  me: async ({ user, deps }) => {
    const u = requireUser(user);
    if (u instanceof Response) return u;
    await ensurePersonalSpace(deps.db, u);
    const body: MeResponse = { user: u, spaces: await listMySpaces(deps.db, u.id) };
    return json(body);
  },
  testSignIn: ({ req, deps }) => {
    const enabled = deps.env.testAuth && deps.env.nodeEnv !== 'production';
    return enabled ? deps.auth.handle(req) : Promise.resolve(errorResponse('not-found'));
  },
});

export function createApp(deps: AppDeps): (req: Request) => Promise<Response> {
  return async (req) => {
    const { pathname } = new URL(req.url);
    if (pathname.startsWith('/api/auth/')) return deps.auth.handle(req);

    const found = match(req.method, pathname);
    if (!found) return errorResponse('not-found');

    let request = req;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const bad = checkContentType(req);
      if (bad) return bad;
      const body = await readBodyCapped(req);
      if (!body.ok) return body.res;
      request = new Request(req.url, {
        method: req.method,
        headers: req.headers,
        body: body.text || undefined,
      });
    }

    const handler = table[found.key];
    if (!handler) return errorResponse('not-found');
    const user = PUBLIC_ROUTES.has(found.key) ? null : await deps.auth.getUser(request);
    if (!PUBLIC_ROUTES.has(found.key) && !user) return errorResponse('unauthorized');
    return handler({ req: request, params: found.params, user, deps });
  };
}
