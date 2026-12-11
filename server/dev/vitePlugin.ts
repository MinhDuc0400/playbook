// Serves the API under /api/* from the Vite dev and preview servers (FR-ACC-01), so the app and the
// API share one origin locally, as they do on Vercel. Loaded by vite.config.ts: keep this file free of
// imports from server/ and src/ (the config bundler does not resolve the `@` alias); the API itself is
// loaded lazily from server/dev/handler.ts.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { cpSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Connect, Plugin } from 'vite';

type ApiHandler = (req: Request) => Promise<Response>;
type EnvSource = Record<string, string | undefined>;
interface HandlerModule {
  createLocalHandler(source: EnvSource, root: string): Promise<ApiHandler>;
}

const ENTRY = 'server/dev/handler.ts';

function isApi(url: string | undefined): boolean {
  return url !== undefined && url.startsWith('/api/');
}

/** Node request to Web `Request` (body buffered; the app caps it at 2 MB anyway). */
async function toRequest(req: IncomingMessage): Promise<Request> {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined || name.startsWith(':')) continue;
    for (const v of Array.isArray(value) ? value : [value]) headers.append(name, v);
  }
  const method = req.method ?? 'GET';
  let body: Uint8Array | undefined;
  if (method !== 'GET' && method !== 'HEAD') {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    if (chunks.length > 0) body = Buffer.concat(chunks);
  }
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  return new Request(url, { method, headers, body });
}

async function send(res: ServerResponse, response: Response): Promise<void> {
  res.statusCode = response.status;
  response.headers.forEach((value, name) => {
    if (name !== 'set-cookie') res.setHeader(name, value);
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) res.setHeader('set-cookie', cookies);
  res.end(Buffer.from(await response.arrayBuffer()));
}

/** Connect middleware: `/api/*` goes to the handler, everything else to `next()`. */
export function apiMiddleware(load: () => Promise<ApiHandler>): Connect.NextHandleFunction {
  return (req, res, next) => {
    if (!isApi(req.url)) {
      next();
      return;
    }
    void (async () => {
      try {
        const handler = await load();
        await send(res, await handler(await toRequest(req)));
      } catch (err) {
        console.error('flagbook api failed', err);
        if (!res.headersSent) {
          res.statusCode = 500;
          res.setHeader('content-type', 'application/json');
        }
        res.end('{}');
      }
    })();
  };
}

/** Bundles the handler for `vite preview` (no module graph there) and imports it. */
async function loadBundled(root: string): Promise<HandlerModule> {
  const { build } = await import('esbuild');
  // Inside node_modules so the external packages resolve from the project.
  const outDir = resolve(root, 'node_modules/.flagbook/api');
  const outfile = resolve(outDir, 'handler.mjs');
  await build({
    entryPoints: [resolve(root, ENTRY)],
    outfile,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    bundle: true,
    packages: 'external',
    alias: { '@': resolve(root, 'src') },
    logLevel: 'warning',
  });
  // server/db/paths.ts resolves migrations next to the bundle (PGlite path).
  cpSync(resolve(root, 'server/db/migrations'), resolve(outDir, 'migrations'), { recursive: true });
  return (await import(`${pathToFileURL(outfile).href}?t=${Date.now()}`)) as HandlerModule;
}

/**
 * Local API in dev (`ssrLoadModule`, picks up server edits) and preview (bundled once).
 * Database: `FLAGBOOK_PGLITE=memory`, else `DATABASE_URL`, else PGlite at `.data/pg`.
 * Test sign-in follows the normal env gate (`FLAGBOOK_TEST_AUTH=1`, not production).
 */
export function flagbookApi(): Plugin {
  return {
    name: 'flagbook-api',
    configureServer(server) {
      const handlers = new WeakMap<object, Promise<ApiHandler>>();
      server.middlewares.use(
        apiMiddleware(async () => {
          const mod = (await server.ssrLoadModule(`/${ENTRY}`)) as unknown as HandlerModule;
          let handler = handlers.get(mod);
          if (!handler) {
            handler = mod.createLocalHandler(process.env, server.config.root);
            handlers.set(mod, handler);
            handler.catch(() => handlers.delete(mod));
          }
          return handler;
        }),
      );
    },
    configurePreviewServer(server) {
      let handler: Promise<ApiHandler> | undefined;
      server.middlewares.use(
        apiMiddleware(() => {
          handler ??= loadBundled(server.config.root).then((m) =>
            m.createLocalHandler(process.env, server.config.root),
          );
          handler.catch(() => {
            handler = undefined;
          });
          return handler;
        }),
      );
    },
  };
}
