import type { ApiError, ApiErrorCode } from '@/api/contract';

export function json(body: unknown, status = 200, headers?: HeadersInit): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

export function noContent(): Response {
  return new Response(null, { status: 204 });
}

const STATUS: Record<ApiErrorCode, number> = {
  'bad-request': 400,
  unauthorized: 401,
  forbidden: 403,
  'not-found': 404,
  conflict: 409,
  gone: 410,
  'too-large': 413,
  'unsupported-media-type': 415,
  'update-required': 426,
};

export function errorResponse(code: ApiErrorCode, message?: string): Response {
  const body: ApiError = message ? { error: code, message } : { error: code };
  return json(body, STATUS[code]);
}
