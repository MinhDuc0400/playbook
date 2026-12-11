/** Share link routes (FR-SHR-01..04). Registered on import; routeModules.ts imports this module. */
import type { ApiError } from '@/api/contract';
import { registerRoutes } from '../http/app';
import type { Handler } from '../http/app';
import { requireUser } from '../http/guards';
import { errorResponse, json, noContent } from '../http/respond';
import { CreateShareSchema, createShare, listMyShares, loadPublicShare, revokeShare } from './shares';

/** A share link must never be cached: a revoked link stops working at once. */
const NO_STORE = { 'cache-control': 'no-store' };
const NOT_FOUND: ApiError = { error: 'not-found' };

const createShareHandler: Handler = async ({ req, user, deps }) => {
  const u = requireUser(user);
  if (u instanceof Response) return u;
  const parsed = CreateShareSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return errorResponse('bad-request');
  // origin comes from the request URL, as for invites
  const result = await createShare(deps.db, u.id, parsed.data, deps.now(), new URL(req.url).origin);
  return result.ok ? json(result.share, 201) : errorResponse(result.error);
};

const mySharesHandler: Handler = async ({ req, user, deps }) => {
  const u = requireUser(user);
  if (u instanceof Response) return u;
  return json(await listMyShares(deps.db, u.id, new URL(req.url).origin));
};

const revokeShareHandler: Handler = async ({ params, user, deps }) => {
  const u = requireUser(user);
  if (u instanceof Response) return u;
  const result = await revokeShare(deps.db, params.id ?? '', u.id, deps.now());
  return result === 'ok' ? noContent() : errorResponse(result);
};

/** No session needed (PUBLIC_ROUTES in app.ts). Unknown, revoked and deleted-team shares all look the same. */
const publicShareHandler: Handler = async ({ params, deps }) => {
  const view = await loadPublicShare(deps.db, params.id ?? '');
  return view ? json(view, 200, NO_STORE) : json(NOT_FOUND, 404, NO_STORE);
};

registerRoutes({
  createShare: createShareHandler,
  myShares: mySharesHandler,
  revokeShare: revokeShareHandler,
  publicShare: publicShareHandler,
});
