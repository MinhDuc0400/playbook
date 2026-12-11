/** Sync routes (FR-SYNC-05). Registered on import; server/http/routeModules.ts imports this module. */
import { PushRequestSchema } from '@/api/contract';
import { SCHEMA_VERSION } from '@/domain/types';
import { registerRoutes } from '../http/app';
import type { Handler } from '../http/app';
import { requireUser } from '../http/guards';
import { errorResponse, json } from '../http/respond';
import { pushChanges } from './push';

export const MAX_PUSH_CHANGES = 200;

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** `POST /api/sync/push`: 426 for an older client, 413 over 200 changes, 400 for a malformed body. */
export const pushHandler: Handler = async ({ req, user, deps }) => {
  const u = requireUser(user);
  if (u instanceof Response) return u;
  const raw: unknown = await req.json().catch(() => null);
  if (!isObject(raw)) return errorResponse('bad-request');
  // checked before the schema: an old client or an oversized batch gets its own status, not a 400
  if (typeof raw.schemaVersion === 'number' && raw.schemaVersion < SCHEMA_VERSION)
    return errorResponse('update-required');
  if (Array.isArray(raw.changes) && raw.changes.length > MAX_PUSH_CHANGES) return errorResponse('too-large');
  const parsed = PushRequestSchema.safeParse(raw);
  if (!parsed.success) return errorResponse('bad-request');
  return json(await pushChanges(deps.db, u, parsed.data));
};

registerRoutes({ push: pushHandler });
