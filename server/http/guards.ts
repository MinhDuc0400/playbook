import type { SessionUser } from '@/api/contract';
import { errorResponse } from './respond';

export const MAX_BODY_BYTES = 2 * 1024 * 1024;

/** CSRF guard: state-changing requests must be JSON. Returns an error response or null. */
export function checkContentType(req: Request): Response | null {
  const type = req.headers.get('content-type') ?? '';
  return type.toLowerCase().startsWith('application/json') ? null : errorResponse('unsupported-media-type');
}

export type BodyResult = { ok: true; text: string } | { ok: false; res: Response };

/** Reads the body, refusing more than `MAX_BODY_BYTES` (header first, then while streaming). */
export async function readBodyCapped(req: Request): Promise<BodyResult> {
  const tooLarge = (): BodyResult => ({ ok: false, res: errorResponse('too-large') });
  const declared = Number(req.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return tooLarge();
  if (!req.body) return { ok: true, text: '' };
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      return tooLarge();
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    all.set(c, offset);
    offset += c.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(all) };
}

/** The signed-in user, or a 401 response. */
export function requireUser(user: SessionUser | null): SessionUser | Response {
  return user ?? errorResponse('unauthorized');
}
