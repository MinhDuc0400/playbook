// Vercel function entry for every /api/* path (vercel.json rewrites them here; the URL stays the original one).
// The real app lives in the esbuild bundle (scripts/build-server.mjs).
const run = (req: Request): Promise<Response> =>
  import('./_bundle/app.mjs').then((m: { fetchHandler: (r: Request) => Promise<Response> }) =>
    m.fetchHandler(req),
  );

export const GET = run;
export const POST = run;
export const PATCH = run;
export const DELETE = run;
export const OPTIONS = run;
