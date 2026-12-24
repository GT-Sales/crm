import { expect, test } from '@playwright/test';

// Exercise the real Supabase SDK and Next router without live credentials.
const auth = 'https://staff-auth.example.test';
const api = 'https://staff-api.example.test';
test.skip(
  process.env['NEXT_PUBLIC_SUPABASE_URL'] !== auth ||
    process.env['NEXT_PUBLIC_API_BASE_URL'] !== api ||
    process.env['NEXT_PUBLIC_GOOGLE_SIGN_IN'] !== 'true',
  'Requires the synthetic Google sign-in build described in e2e/README.md',
);

for (const scenario of ['cancel', 'no membership', 'staff', 'password']) {
  test(`Staff sign-in handles ${scenario}`, async ({ page, baseURL }) => {
    const user = { id: '30000000-0000-4000-8000-000000000001', email: 'member@example.test' };
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const token = [
      encode({ alg: 'HS256', typ: 'JWT' }),
      encode({ sub: user.id, exp }),
      'c3ludGhldGlj',
    ].join('.');
    const password = scenario === 'password';
    const allowed = scenario === 'staff' || password;
    let exchanged = 0;
    let checked = false;
    await page.route(auth + '/**', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/auth/v1/authorize') {
        expect(url.searchParams.get('provider')).toBe('google');
        expect(url.searchParams.get('code_challenge_method')?.toLowerCase()).toBe('s256');
        expect(url.searchParams.get('code_challenge')).toBeTruthy();
        const callback = url.searchParams.get('redirect_to');
        expect(callback).toBe(baseURL + '/login/google/callback');
        const query =
          scenario === 'cancel'
            ? '?error=access_denied&error_description=untrusted'
            : '?code=synthetic&next=https://other.example.test';
        return route.fulfill({ status: 302, headers: { location: callback + query } });
      }
      if (url.pathname === '/auth/v1/token') {
        exchanged++;
        expect(url.searchParams.get('grant_type')).toBe(password ? 'password' : 'pkce');
        if (!password)
          expect(route.request().postDataJSON()).toMatchObject({
            auth_code: 'synthetic',
            code_verifier: expect.any(String),
          });
        return route.fulfill({
          json: {
            access_token: token,
            refresh_token: 'local-only',
            token_type: 'bearer',
            expires_in: 3600,
            expires_at: exp,
            user,
          },
        });
      }
      if (url.pathname === '/auth/v1/user') return route.fulfill({ json: user });
      return route.abort();
    });
    await page.route(api + '/**', async (route) => {
      if (!route.request().url().endsWith('/api/v1/staff/workspaces')) return route.abort();
      expect(route.request().headers()['authorization']).toBe('Bearer ' + token);
      checked = true;
      const site = {
        id: '10000000-0000-4000-8000-000000000001',
        name: 'Test',
        slug: 'test',
        membershipId: '20000000-0000-4000-8000-000000000001',
        roles: ['viewer'],
      };
      return route.fulfill({
        json: {
          workspaces: allowed ? [site] : [],
          requestId: '40000000-0000-4000-8000-000000000001',
        },
      });
    });
    await page.goto(scenario === 'staff' ? '/join' : '/login');
    if (password) {
      await page.getByLabel('Email').fill(user.email);
      await page.getByLabel('Password', { exact: true }).fill('synthetic-password');
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    } else {
      await page.getByRole('button', { name: 'Continue with Google' }).click();
    }
    if (scenario === 'cancel') {
      await expect(page.getByText(/Google sign-in was cancelled/)).toBeVisible();
      await expect(page.locator('input[type=password]')).toBeEnabled();
      expect(page.url()).not.toContain('untrusted');
    } else {
      await expect(page).toHaveURL(
        allowed ? '/w/test/dashboard' : '/denied?reason=membership_missing',
      );
    }
    expect(
      await page.evaluate(() =>
        Object.values(localStorage).some((value) => value.includes('local-only')),
      ),
    ).toBe(allowed);
    if (scenario === 'staff') {
      for (const path of ['/login?next=https://other.example.test', '/']) {
        await page.goto(path);
        await expect(page).toHaveURL('/w/test/dashboard');
      }
      await page.goto('/recovery?mode=update');
      await expect(page.getByLabel('New password')).toBeVisible();
    }
    expect(exchanged).toBe(scenario === 'cancel' ? 0 : 1);
    expect(checked).toBe(scenario !== 'cancel');
  });
}

test('only the recovery URL accepts recovery session fragments', async ({ page }) => {
  const user = { id: '30000000-0000-4000-8000-000000000001', email: 'member@example.test' };
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const token = [
    encode({ alg: 'HS256', typ: 'JWT' }),
    encode({ sub: user.id, exp }),
    'c3ludGhldGlj',
  ].join('.');
  const fragment =
    '#' +
    new URLSearchParams({
      access_token: token,
      refresh_token: 'synthetic-recovery',
      expires_in: '3600',
      token_type: 'bearer',
      type: 'recovery',
    }).toString();
  await page.route(auth + '/**', (route) => route.fulfill({ json: user }));
  await page.route(api + '/**', (route) =>
    route.fulfill({ json: { workspaces: [], requestId: '40000000-0000-4000-8000-000000000001' } }),
  );
  const stored = () =>
    page.evaluate(() =>
      Object.values(localStorage).some((value) => value.includes('synthetic-recovery')),
    );
  await page.goto('/login' + fragment);
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
  expect(await stored()).toBe(false);
  await page.goto('/recovery?mode=update' + fragment);
  await expect(page.getByLabel('New password')).toBeVisible();
  await expect.poll(stored).toBe(true);
  // Supabase clears window.location.hash, which may leave an empty trailing #.
  await expect(page).toHaveURL(/\/recovery\?mode=update#?$/);
});
