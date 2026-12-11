/** Sync routes (FR-SYNC-05). Registered on import; server/http/routeModules.ts imports this module. */
import { PullRequestSchema, PushRequestSchema } from '@/api/contract';
import { SCHEMA_VERSION } from '@/domain/types';
import { registerRoutes } from '../http/app';
import type { Handler } from '../http/app';
import { requireUser } from '../http/guards';
import { errorResponse, json } from '../http/respond';
import { pullChanges } from './pull';
import { pushChanges } from './push';

export const MAX_PUSH_CHANGES = 200;

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Request-level schema check: an older client must update (426 update-required), a newer client is ahead of
 * this deployment (409 conflict 'server-outdated'). Nothing in the request is processed in either case.
 * Pull applies the same rule: call this from its handler too.
 */
export function clientVersionError(schemaVersion: unknown): Response | null {
  if (typeof schemaVersion !== 'number') return null;
  if (schemaVersion < SCHEMA_VERSION) return errorResponse('update-required');
  if (schemaVersion > SCHEMA_VERSION) return errorResponse('conflict', 'server-outdated');
  return null;
}

/** `POST /api/sync/push`: 426 for an older client, 409 for a newer one, 413 over 200 changes, 400 for a malformed body. */
export const pushHandler: Handler = async ({ req, user, deps }) => {
  const u = requireUser(user);
  if (u instanceof Response) return u;
  const raw: unknown = await req.json().catch(() => null);
  if (!isObject(raw)) return errorResponse('bad-request');
  // checked before the schema: a client on another schema or an oversized batch gets its own status, not a 400
  const versionError = clientVersionError(raw.schemaVersion);
  if (versionError) return versionError;
  if (Array.isArray(raw.changes) && raw.changes.length > MAX_PUSH_CHANGES) return errorResponse('too-large');
  const parsed = PushRequestSchema.safeParse(raw);
  if (!parsed.success) return errorResponse('bad-request');
  return json(await pushChanges(deps.db, u, parsed.data));
};

/** `POST /api/sync/pull`: same 426 / 409 version rule as push, then a Zod-checked body. */
export const pullHandler: Handler = async ({ req, user, deps }) => {
  const u = requireUser(user);
  if (u instanceof Response) return u;
  const raw: unknown = await req.json().catch(() => null);
  if (!isObject(raw)) return errorResponse('bad-request');
  const versionError = clientVersionError(raw.schemaVersion);
  if (versionError) return versionError;
  const parsed = PullRequestSchema.safeParse(raw);
  if (!parsed.success) return errorResponse('bad-request');
  return json(await pullChanges(deps.db, u, parsed.data));
};

registerRoutes({ push: pushHandler, pull: pullHandler });
