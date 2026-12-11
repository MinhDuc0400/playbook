/** Browser API client (FR-SYNC-01). Routes come from the frozen `API` table; errors follow `ApiError`. */
import { z } from 'zod';
import {
  ApiErrorCodeSchema,
  InviteInfoSchema,
  InvitePreviewSchema,
  MemberInfoSchema,
  ShareInfoSchema,
  ShareKindSchema,
  SpaceInfoSchema,
  type ApiErrorCode,
  type InviteInfo,
  type InvitePreview,
  type MeResponse,
  type MemberInfo,
  type PublicShare,
  type PullRequest,
  type PullResponse,
  type PushRequest,
  type PushResponse,
  type ShareInfo,
  type ShareKind,
  type SpaceInfo,
} from '@/api/contract';
import { API } from '@/api/routes';
import { FieldConfigSchema, FormatSchema, InstallSchema, MatchupSchema, PlaySchema } from '@/lib/io/schemas';

export interface ApiClient {
  me(): Promise<MeResponse | null>;
  push(b: PushRequest): Promise<PushResponse>;
  pull(b: PullRequest): Promise<PullResponse>;
}

/**
 * An invite as listed. The server sends `url: ''` in the list (the token is only returned once, by
 * `createInvite`, FR-TEAM-02); the client drops the field so no list entry can ever show or copy a URL.
 */
export type ListedInvite = Omit<InviteInfo, 'url'>;

/**
 * Teams, members and invites (FR-TEAM-01, FR-TEAM-02). Kept apart from `ApiClient` so sync-only stubs stay small.
 */
export interface TeamApi {
  createTeam(name: string): Promise<SpaceInfo>;
  renameTeam(spaceId: string, name: string): Promise<void>;
  deleteTeam(spaceId: string): Promise<void>;
  members(spaceId: string): Promise<MemberInfo[]>;
  removeMember(spaceId: string, userId: string): Promise<void>;
  leave(spaceId: string): Promise<void>;
  createInvite(spaceId: string): Promise<InviteInfo>;
  listInvites(spaceId: string): Promise<ListedInvite[]>;
  revokeInvite(spaceId: string, inviteId: string): Promise<void>;
  previewInvite(token: string): Promise<InvitePreview>;
  /** The team's space (role member); already a member → the same, nothing changes. */
  acceptInvite(token: string): Promise<SpaceInfo>;
}

/** Body of `createShare`: `kind 'install'` takes exactly one install id; the title is 1–100 characters. */
export interface CreateShareInput {
  spaceId: string;
  kind: ShareKind;
  recordIds: string[];
  title: string;
}

/** Share links (FR-SHR-01, FR-SHR-02). The public read (`publicShare`) is the viewer's, not here. */
export interface ShareApi {
  createShare(b: CreateShareInput): Promise<ShareInfo>;
  /** My non-revoked shares in live spaces I still belong to, newest first. */
  myShares(): Promise<ShareInfo[]>;
  /** Creator or space owner; a second revoke is fine. */
  revokeShare(id: string): Promise<void>;
}

export type AppApi = ApiClient & TeamApi & ShareApi;

export class ApiHttpError extends Error {
  status: number;
  code: ApiErrorCode;
  constructor(status: number, code: ApiErrorCode, message?: string) {
    super(message ?? `${code} (${status})`);
    this.name = 'ApiHttpError';
    this.status = status;
    this.code = code;
  }
}

/** The network is unreachable (fetch rejected). */
export class OfflineError extends Error {
  constructor(message = 'offline') {
    super(message);
    this.name = 'OfflineError';
  }
}

/** A 2xx response whose body is not the expected JSON (captive portal, proxy HTML page). */
export class ApiParseError extends Error {
  constructor(message = 'invalid response body') {
    super(message);
    this.name = 'ApiParseError';
  }
}

async function readJson<T>(res: Response): Promise<T> {
  try {
    return (await res.json()) as T;
  } catch {
    throw new ApiParseError();
  }
}

function codeFromStatus(status: number): ApiErrorCode {
  switch (status) {
    case 401:
      return 'unauthorized';
    case 403:
      return 'forbidden';
    case 404:
      return 'not-found';
    case 409:
      return 'conflict';
    case 410:
      return 'gone';
    case 413:
      return 'too-large';
    case 415:
      return 'unsupported-media-type';
    case 426:
      return 'update-required';
    default:
      return 'bad-request';
  }
}

function split(route: string): { method: string; path: string } {
  const i = route.indexOf(' ');
  return { method: route.slice(0, i), path: route.slice(i + 1) };
}

/** `API` route with its `:params` filled in (URL-encoded). */
function fill(route: string, params: Record<string, string>): string {
  return route.replace(/:([a-zA-Z]+)/g, (m, name: string) => {
    const v = params[name];
    return v === undefined ? m : encodeURIComponent(v);
  });
}

async function errorFrom(res: Response): Promise<ApiHttpError> {
  let code: ApiErrorCode = codeFromStatus(res.status);
  let message: string | undefined;
  try {
    const body = (await res.json()) as { error?: unknown; message?: unknown };
    const parsed = ApiErrorCodeSchema.safeParse(body.error);
    if (parsed.success) code = parsed.data;
    if (typeof body.message === 'string') message = body.message;
  } catch {
    // no JSON body: keep the status-derived code
  }
  return new ApiHttpError(res.status, code, message);
}

export const REQUEST_TIMEOUT_MS = 30_000;

const ListedInviteSchema = InviteInfoSchema.transform(({ url: _url, ...rest }): ListedInvite => rest);

type Credentials = 'include' | 'omit';

/** fetch with the shared timeout and error mapping; `credentials` decides whether the session cookie goes along. */
function createTransport(fetchImpl: typeof fetch, timeoutMs: number, credentials: Credentials) {
  async function call(route: string, payload?: unknown): Promise<Response> {
    const { method, path } = split(route);
    // CSRF guard on the server: every non-GET needs a JSON content type, so it always sends a JSON body.
    const body = method === 'GET' ? undefined : (payload ?? {});
    // A hung request must not hold the cross-tab sync lock forever: abort after the timeout (kept as offline).
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        ctl.abort();
        reject(new Error('request timed out'));
      }, timeoutMs);
    });
    try {
      return await Promise.race([
        timeout,
        fetchImpl(path, {
          signal: ctl.signal,
          method,
          credentials,
          headers:
            body === undefined
              ? { accept: 'application/json' }
              : { 'content-type': 'application/json', accept: 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      ]);
    } catch (e) {
      throw new OfflineError(e instanceof Error ? e.message : 'offline');
    } finally {
      clearTimeout(timer);
    }
  }

  async function json<T>(route: string, body?: unknown): Promise<T> {
    const res = await call(route, body);
    if (!res.ok) throw await errorFrom(res);
    return readJson<T>(res);
  }

  /** A JSON response checked against `schema`; a body that does not match is an ApiParseError. */
  async function parsed<T>(
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
    route: string,
    body?: unknown,
  ): Promise<T> {
    const r = schema.safeParse(await json<unknown>(route, body));
    if (!r.success) throw new ApiParseError(`unexpected response for ${route}`);
    return r.data;
  }

  /** A call whose response body is not used (200 or 204). */
  async function send(route: string, body?: unknown): Promise<void> {
    const res = await call(route, body);
    if (!res.ok) throw await errorFrom(res);
  }

  return { call, json, parsed, send };
}

export function createApiClient(
  fetchImpl: typeof fetch = (...a) => fetch(...a),
  timeoutMs = REQUEST_TIMEOUT_MS,
): AppApi {
  const { call, json, parsed, send } = createTransport(fetchImpl, timeoutMs, 'include');

  return {
    async me() {
      const res = await call(API.me);
      if (res.status === 401) return null;
      if (!res.ok) throw await errorFrom(res);
      return readJson<MeResponse>(res);
    },
    push: (b) => json<PushResponse>(API.push, b),
    pull: (b) => json<PullResponse>(API.pull, b),
    createTeam: (name) => parsed(SpaceInfoSchema, API.createTeam, { name }),
    renameTeam: (id, name) => send(fill(API.renameTeam, { id }), { name }),
    deleteTeam: (id) => send(fill(API.deleteTeam, { id })),
    members: (id) => parsed(z.array(MemberInfoSchema), fill(API.members, { id })),
    removeMember: (id, userId) => send(fill(API.removeMember, { id, userId })),
    leave: (id) => send(fill(API.leave, { id })),
    createInvite: (id) => parsed(InviteInfoSchema, fill(API.createInvite, { id })),
    listInvites: (id) => parsed(z.array(ListedInviteSchema), fill(API.listInvites, { id })),
    revokeInvite: (id, inviteId) => send(fill(API.revokeInvite, { id, inviteId })),
    previewInvite: (token) => parsed(InvitePreviewSchema, fill(API.previewInvite, { token })),
    acceptInvite: (token) => parsed(SpaceInfoSchema, fill(API.acceptInvite, { token })),
    createShare: (b) => parsed(ShareInfoSchema, API.createShare, b),
    myShares: () => parsed(z.array(ShareInfoSchema), API.myShares),
    revokeShare: (id) => send(fill(API.revokeShare, { id })),
  };
}

/**
 * A share matchup as the viewer uses it: lineup ids and stat overrides never survive parsing, whatever the server
 * sent (the server already leaves them out). `overrides: []` keeps the record schema; every slot then runs the
 * default preset (FR-SHR-04).
 */
const PublicMatchupSchema = z.preprocess((v) => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return v;
  const { offenseLineupId: _o, defenseLineupId: _d, overrides: _x, ...rest } = v as Record<string, unknown>;
  return { ...rest, overrides: [] };
}, MatchupSchema);

/**
 * `PublicShare` with its records checked by the import / push record schemas (unknown keys dropped). Any record
 * that does not match, or more than PUBLIC_SHARE_MAX plays, matchups or install items, rejects the whole payload,
 * so nothing malformed is rendered.
 */
/** A share holds at most 500 records (the server's limit, FR-SHR-01); a bigger payload is not rendered. */
export const PUBLIC_SHARE_MAX = 500;

export const PublicShareDataSchema = z.object({
  title: z.string(),
  kind: ShareKindSchema,
  plays: z.array(PlaySchema).max(PUBLIC_SHARE_MAX),
  matchups: z.array(PublicMatchupSchema).max(PUBLIC_SHARE_MAX),
  install: InstallSchema.refine((i) => i.items.length <= PUBLIC_SHARE_MAX).nullable(),
  field: z.object({
    fields: z.object({ '5v5': FieldConfigSchema, '7v7': FieldConfigSchema, custom: FieldConfigSchema }),
    defaultFormat: FormatSchema,
  }),
});
export type PublicShareData = z.infer<typeof PublicShareDataSchema>;
// a parsed share is still a contract `PublicShare`
const _publicShareCheck = (s: PublicShareData): PublicShare => s;
void _publicShareCheck;

/** The public share read (FR-SHR-02): no session needed, works signed out. */
export interface PublicShareApi {
  /** 404 (revoked, unknown, team deleted) → ApiHttpError `not-found`; malformed body → ApiParseError. */
  publicShare(id: string): Promise<PublicShareData>;
}

/** Client for `/s/<id>`: sends no cookies (the read is public). */
export function createPublicShareClient(
  fetchImpl: typeof fetch = (...a) => fetch(...a),
  timeoutMs = REQUEST_TIMEOUT_MS,
): PublicShareApi {
  const { parsed } = createTransport(fetchImpl, timeoutMs, 'omit');
  return {
    publicShare: (id) => parsed(PublicShareDataSchema, fill(API.publicShare, { id })),
  };
}
