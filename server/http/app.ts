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

/** Snapshot of the current route table. */
export function registeredRoutes(): Readonly<RouteTable> {
  return { ...table };
}

/** Keys of `API` that have no handler in `routes`, in `API` order. */
export function missingRoutes(routes: Readonly<RouteTable>): RouteKey[] {
  return (Object.keys(API) as RouteKey[]).filter((key) => !routes[key]);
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

function match(
  method: string,
  pathname: string,
): { key: RouteKey; params: Record<string, string> } | 'malformed' | null {
  const parts = pathname.split('/');
  let malformed = false;
  for (const r of compiled) {
    if (r.method !== method || r.segments.length !== parts.length) continue;
    const params: Record<string, string> = {};
    const ok = r.segments.every((seg, i) => {
      const part = parts[i] ?? '';
      if (seg.startsWith(':')) {
        if (!part) return false;
        try {
          params[seg.slice(1)] = decodeURIComponent(part);
        } catch {
          malformed = true;
          return false;
        }
        return true;
      }
      return seg === part;
    });
    if (ok) return { key: r.key, params };
    if (malformed) return 'malformed';
  }
  return null;
}

/**
 * Routes whose task has not landed yet answer 501 until their module registers the real handler.
 * Listed by name on purpose: a new `API` key with neither a handler nor an entry here makes createApp throw.
 */
const PENDING_ROUTES: readonly RouteKey[] = [
  'pull', // when it lands: same 426 / 409 schemaVersion rule as push (clientVersionError in server/sync/routes.ts)
  'createTeam',
  'renameTeam',
  'deleteTeam',
  'members',
  'removeMember',
  'leave',
  'createInvite',
  'listInvites',
  'revokeInvite',
  'previewInvite',
  'acceptInvite',
  'createShare',
  'myShares',
  'revokeShare',
  'publicShare',
];
const notImplemented: Handler = () => Promise.resolve(json({}, 501));
registerRoutes(Object.fromEntries(PENDING_ROUTES.map((key) => [key, notImplemented])));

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

function withCookies(res: Response, cookies: string[]): Response {
  if (cookies.length === 0) return res;
  const headers = new Headers(res.headers);
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export function createApp(deps: AppDeps): (req: Request) => Promise<Response> {
  const missing = missingRoutes(table);
  if (missing.length > 0) throw new Error(`API routes without a handler: ${missing.join(', ')}`);
  const run = async (req: Request, cookies: string[]): Promise<Response> => {
    const { pathname } = new URL(req.url);
    if (pathname.startsWith('/api/auth/')) return deps.auth.handle(req);

    const found = match(req.method, pathname);
    if (!found) return errorResponse('not-found');
    if (found === 'malformed') return errorResponse('bad-request');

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
    let user: SessionUser | null = null;
    if (!PUBLIC_ROUTES.has(found.key)) {
      const session = await deps.auth.getUser(request);
      cookies.push(...(session.setCookies ?? []));
      user = session.user;
      if (!user) return errorResponse('unauthorized');
    }
    return handler({ req: request, params: found.params, user, deps });
  };
  return async (req) => {
    const cookies: string[] = [];
    try {
      return withCookies(await run(req, cookies), cookies);
    } catch (err) {
      console.error(err);
      return json({}, 500);
    }
  };
}
