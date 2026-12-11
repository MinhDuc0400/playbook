/** Browser API client (FR-SYNC-01). Routes come from the frozen `API` table; errors follow `ApiError`. */
import {
  ApiErrorCodeSchema,
  type ApiErrorCode,
  type MeResponse,
  type PullRequest,
  type PullResponse,
  type PushRequest,
  type PushResponse,
} from '@/api/contract';
import { API } from '@/api/routes';

export interface ApiClient {
  me(): Promise<MeResponse | null>;
  push(b: PushRequest): Promise<PushResponse>;
  pull(b: PullRequest): Promise<PullResponse>;
}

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

export function createApiClient(
  fetchImpl: typeof fetch = (...a) => fetch(...a),
  timeoutMs = REQUEST_TIMEOUT_MS,
): ApiClient {
  async function call(route: string, body?: unknown): Promise<Response> {
    const { method, path } = split(route);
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
          credentials: 'include',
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

  return {
    async me() {
      const res = await call(API.me);
      if (res.status === 401) return null;
      if (!res.ok) throw await errorFrom(res);
      return readJson<MeResponse>(res);
    },
    push: (b) => json<PushResponse>(API.push, b),
    pull: (b) => json<PullResponse>(API.pull, b),
  };
}
