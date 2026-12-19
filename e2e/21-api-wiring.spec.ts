import { expect, test } from '@playwright/test';

// FR-ACC-01: the local API answers under /api/* in the preview server (FLAGBOOK_TEST_AUTH=1,
// in-memory PGlite), and SPA deep links still fall through to the app.
test('21 api wiring: /api/me, test sign-in, deep link', async ({ page, context }) => {
  const anon = await page.request.get('/api/me');
  expect(anon.status()).toBe(401);
  expect(anon.headers()['content-type']).toContain('application/json');
  expect(await anon.json()).toEqual({ error: 'unauthorized' });

  // Unique per run (id and email are both unique keys): the in-memory database lives as long as the
  // preview server, which every project shares.
  const id = `e2e-${crypto.randomUUID()}`;
  const user = { id, name: 'E2E Coach', email: `${id}@example.com` };
  const signIn = await page.request.post('/api/test/sign-in', { data: user });
  expect(signIn.status()).toBe(200);
  expect((await context.cookies()).map((c) => c.name)).toContain('fb_test_user');

  const me = await page.request.get('/api/me');
  expect(me.status()).toBe(200);
  const body = (await me.json()) as { user: { id: string }; spaces: { kind: string; role: string }[] };
  expect(body.user.id).toBe(user.id);
  expect(body.spaces).toHaveLength(1);
  expect(body.spaces[0]).toMatchObject({ kind: 'personal', role: 'owner' });

  // Install hidden (D-81): a deep link is checked with a screen that exists.
  await page.goto('/freestyle');
  await expect(page.getByTestId('freestyle-page')).toBeVisible();
});
