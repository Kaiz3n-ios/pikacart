import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server.ts';
import { createDatabase } from '../server/db.ts';
import { syncCatalogFromZucchini } from '../server/retailerSync.ts';
import type { CatalogItem, Meal } from '../src/types.ts';

let server: http.Server;
let baseUrl = '';
const prevWebhookSecret = process.env.ZUCCHINI_WEBHOOK_SECRET;
const prevAdminPasscode = process.env.ADMIN_PASSCODE;

before(async () => {
  process.env.ZUCCHINI_WEBHOOK_SECRET = 'test_webhook_secret_123';
  delete process.env.ADMIN_PASSCODE;

  const db = createDatabase(':memory:');
  const { app } = createApp({ db });
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  if (prevWebhookSecret !== undefined) {
    process.env.ZUCCHINI_WEBHOOK_SECRET = prevWebhookSecret;
  } else {
    delete process.env.ZUCCHINI_WEBHOOK_SECRET;
  }
  if (prevAdminPasscode !== undefined) {
    process.env.ADMIN_PASSCODE = prevAdminPasscode;
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test('health, public config, and live catalog endpoints', async () => {
  const healthRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthRes.status, 200);
  const health = (await healthRes.json()) as {
    status: string;
    db: string;
    recipes: number;
    catalog: number;
  };
  assert.equal(health.status, 'ok');
  assert.equal(health.db, 'ok');
  assert.equal('dbEngine' in health, false);
  assert.ok(health.recipes >= 145);
  assert.ok(health.catalog >= 140);

  const pubRes = await fetch(`${baseUrl}/api/config/public`);
  assert.equal(pubRes.status, 200);
  const pub = (await pubRes.json()) as Record<string, unknown>;
  assert.equal('adminPasscode' in pub, false);

  const catRes = await fetch(`${baseUrl}/api/catalog`);
  assert.equal(catRes.status, 200);
  const cat = (await catRes.json()) as { items: unknown[] };
  assert.ok(Array.isArray(cat.items) && cat.items.length >= 140);
});

test('menu generation, validation, swap, and budget optimization', async () => {
  // Incompatible secondary goal should fail cleanly
  const badRes = await fetch(`${baseUrl}/api/menu/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      goal: 'plant_forward',
      secondaryGoal: 'high_protein',
      householdSize: '3 People',
      days: 3,
      dietaryFilters: [],
      appliances: ['stove'],
    }),
  });
  assert.equal(badRes.status, 400);

  const validConfig = {
    goal: 'high_protein',
    secondaryGoal: 'budget_saver',
    householdSize: '3 People',
    days: 3,
    dietaryFilters: [],
    appliances: ['stove'],
    budgetTier: '2500_4000',
    mealTypes: ['breakfast', 'dinner'],
    pantryInventory: [37343312085152],
  };

  const genRes = await fetch(`${baseUrl}/api/menu/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(validConfig),
  });
  assert.equal(genRes.status, 200);
  const gen = (await genRes.json()) as {
    meals: Meal[];
    budgetTargetKes: number;
    estimatedBasketKes: number;
  };
  assert.equal('model_used' in gen, false);
  assert.equal('usedFallback' in gen, false);
  assert.equal('hasDynamicFallback' in gen, false);
  assert.equal(gen.meals.length, 6);
  assert.equal(gen.budgetTargetKes, 4000);
  assert.ok(gen.meals.some((m) => m.mealType === 'breakfast'));
  assert.ok(gen.meals.some((m) => m.mealType === 'dinner'));
  for (const meal of gen.meals) {
    assert.equal('source_inspiration' in meal, false);
    assert.equal('photo_search_query' in meal, false);
  }

  // Swap breakfast on day 1
  const originalDay1Breakfast = gen.meals.find(
    (m) => m.day === 1 && m.mealType === 'breakfast'
  )!;
  const swapRes = await fetch(`${baseUrl}/api/menu/swap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      config: validConfig,
      dayToReplace: 1,
      mealTypeToReplace: 'breakfast',
      currentMeals: gen.meals,
    }),
  });
  assert.equal(swapRes.status, 200);
  const swapData = (await swapRes.json()) as { meal: Meal };
  assert.equal('model_used' in swapData, false);
  assert.equal('usedFallback' in swapData, false);
  assert.equal(swapData.meal.mealType, 'breakfast');
  assert.notEqual(swapData.meal.id, originalDay1Breakfast.id);

  // Optimize budget endpoint
  const optRes = await fetch(`${baseUrl}/api/menu/optimize-budget`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      config: { ...validConfig, budgetTier: '1500_2500' },
      currentMeals: gen.meals,
    }),
  });
  assert.equal(optRes.status, 200);
  const optData = (await optRes.json()) as {
    meals: Meal[];
    beforeCostKes: number;
    afterCostKes: number;
  };
  assert.equal(optData.meals.length, 6);
  assert.ok(optData.afterCostKes <= optData.beforeCostKes);
});

test('referral checkout attribution and HMAC webhook verification', async () => {
  // Use in-stock SKUs picked from the live catalog: the nightly catalog sync
  // marks delisted SKUs out of stock, and the checkout endpoint drops
  // out-of-stock line items (returning an empty checkout URL).
  const catRes = await fetch(`${baseUrl}/api/catalog`);
  assert.equal(catRes.status, 200);
  const { items: catItems } = (await catRes.json()) as { items: CatalogItem[] };
  const inStockItems = catItems.filter((item) => item.in_stock !== false);
  assert.ok(
    inStockItems.length >= 2,
    `Expected at least 2 in-stock catalog items, got ${inStockItems.length}`
  );
  const [firstInStock, secondInStock] = inStockItems;

  const refRes = await fetch(`${baseUrl}/api/referrals/checkout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      basketTotalKes: 3250,
      itemsCount: 2,
      deliveryZone: 'westlands',
      lineItems: [
        { id: firstInStock.id, qty: 1 },
        { id: secondInStock.id, qty: 2 },
      ],
    }),
  });
  assert.equal(refRes.status, 200);
  const refData = (await refRes.json()) as {
    referralCode: string;
    checkoutUrl: string;
  };
  assert.ok(refData.referralCode.startsWith('pk_'));
  assert.ok(refData.checkoutUrl.includes(`ref=${refData.referralCode}`));

  const clientRef = 'pk_abcdef123456';
  const clientRefRes = await fetch(`${baseUrl}/api/referrals/checkout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      basketTotalKes: 1500,
      itemsCount: 1,
      deliveryZone: 'kilimani',
      referralCode: clientRef,
      lineItems: [{ id: firstInStock.id, qty: 1 }],
    }),
  });
  assert.equal(clientRefRes.status, 200);
  const clientRefData = (await clientRefRes.json()) as {
    referralCode: string;
    checkoutUrl: string;
  };
  assert.equal(clientRefData.referralCode, clientRef);
  assert.ok(clientRefData.checkoutUrl.includes(`ref=${clientRef}`));

  const webhookPayload = JSON.stringify({
    referralCode: refData.referralCode,
    orderId: 'ZUC-9001',
    orderTotalKes: 3250,
  });

  // Invalid signature -> 401
  const badSigRes = await fetch(`${baseUrl}/api/webhooks/zucchini/order`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-zucchini-signature': 'sha256=deadbeef',
    },
    body: webhookPayload,
  });
  assert.equal(badSigRes.status, 401);

  // Valid HMAC signature -> 200
  const validSig = crypto
    .createHmac('sha256', 'test_webhook_secret_123')
    .update(webhookPayload)
    .digest('hex');

  const goodSigRes = await fetch(`${baseUrl}/api/webhooks/zucchini/order`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-zucchini-signature': `sha256=${validSig}`,
    },
    body: webhookPayload,
  });
  assert.equal(goodSigRes.status, 200);
});

test('customer auth and cloud sync isolation', async () => {
  const unauthRes = await fetch(`${baseUrl}/api/user/sync`);
  assert.equal(unauthRes.status, 401);

  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Wanjiku Test',
      email: 'wanjiku@example.com',
      password: 'Password123!',
    }),
  });
  assert.equal(regRes.status, 201);
  const regData = (await regRes.json()) as { token: string; user: { email: string } };
  assert.equal(regData.user.email, 'wanjiku@example.com');
  assert.ok(regData.token);

  const pantryPut = await fetch(`${baseUrl}/api/user/pantry`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${regData.token}`,
    },
    body: JSON.stringify({ pantryInventory: [37343312085152, 7419222818877] }),
  });
  assert.equal(pantryPut.status, 200);

  const planPost = await fetch(`${baseUrl}/api/user/plans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${regData.token}`,
    },
    body: JSON.stringify({
      id: 'plan_1',
      name: 'Week 1 Sync',
      config: { goal: 'kenyan_comfort', days: 3 },
      meals: [{ id: 'sample', day: 1 }],
      savingsSummary: 'Shared onions',
      cartItems: [],
      manualQtyIds: [],
    }),
  });
  assert.equal(planPost.status, 201);

  const syncRes = await fetch(`${baseUrl}/api/user/sync`, {
    headers: { Authorization: `Bearer ${regData.token}` },
  });
  assert.equal(syncRes.status, 200);
  const syncData = (await syncRes.json()) as {
    savedFavorites: Array<{ id: string }>;
    pantryInventory: number[];
  };
  assert.equal(syncData.savedFavorites.length, 1);
  assert.equal(syncData.savedFavorites[0].id, 'plan_1');
  assert.deepEqual(syncData.pantryInventory, [37343312085152, 7419222818877]);

  const delRes = await fetch(`${baseUrl}/api/user/plans/plan_1`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${regData.token}` },
  });
  assert.equal(delRes.status, 200);
});

test('admin authentication, single-claim bootstrap, and overview metrics', async () => {
  const unauthOverview = await fetch(`${baseUrl}/api/admin/overview`);
  assert.equal(unauthOverview.status, 401);

  const statusBefore = (await (
    await fetch(`${baseUrl}/api/admin/status`)
  ).json()) as { isConfigured: boolean };
  assert.equal(statusBefore.isConfigured, false);

  const bootRes = await fetch(`${baseUrl}/api/admin/bootstrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: 'AdminSecret99' }),
  });
  assert.equal(bootRes.status, 201);
  const bootData = (await bootRes.json()) as { token: string };
  assert.ok(bootData.token);

  // Second bootstrap attempt must fail
  const bootTwice = await fetch(`${baseUrl}/api/admin/bootstrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: 'AnotherPass123' }),
  });
  assert.equal(bootTwice.status, 400);

  // Wrong passcode login -> 401
  const badLogin = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: 'WrongPass' }),
  });
  assert.equal(badLogin.status, 401);

  // Valid login -> 200
  const goodLogin = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: 'AdminSecret99' }),
  });
  assert.equal(goodLogin.status, 200);
  const { token } = (await goodLogin.json()) as { token: string };

  const overviewRes = await fetch(`${baseUrl}/api/admin/overview`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(overviewRes.status, 200);
  const overview = (await overviewRes.json()) as {
    menusGenerated: number;
    checkoutClicks: number;
    confirmedOrders: number;
    totalCommissionKes: number;
  };
  assert.ok(overview.menusGenerated >= 1);
  assert.ok(overview.checkoutClicks >= 1);
  assert.ok(overview.confirmedOrders >= 1);
  assert.ok(overview.totalCommissionKes > 0);
});

test('security hardening: headers, cross-user plan isolation, input bounds, and HTTPS URL checks', async () => {
  // 1. Security headers and X-Powered-By removal
  const healthRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(
    healthRes.headers.get('referrer-policy'),
    'strict-origin-when-cross-origin'
  );
  assert.equal(healthRes.headers.get('x-powered-by'), null);

  // 2. Cross-user saved plan overwrite prevention (IDOR fix)
  const userARes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'User Alpha',
      email: 'alpha@example.com',
      password: 'AlphaPassword1!',
    }),
  });
  assert.equal(userARes.status, 201);
  const userA = (await userARes.json()) as { token: string };

  const userBRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'User Beta',
      email: 'beta@example.com',
      password: 'BetaPassword1!',
    }),
  });
  assert.equal(userBRes.status, 201);
  const userB = (await userBRes.json()) as { token: string };

  const createPlanA = await fetch(`${baseUrl}/api/user/plans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${userA.token}`,
    },
    body: JSON.stringify({
      id: 'shared_plan_id_99',
      name: 'Alpha Private Menu',
      config: { goal: 'kenyan_comfort', days: 3 },
      meals: [{ id: 'm1', day: 1 }],
    }),
  });
  assert.equal(createPlanA.status, 201);

  const hijackAttempt = await fetch(`${baseUrl}/api/user/plans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${userB.token}`,
    },
    body: JSON.stringify({
      id: 'shared_plan_id_99',
      name: 'Beta Overwrite Attempt',
      config: { goal: 'budget_saver', days: 3 },
      meals: [{ id: 'm2', day: 1 }],
    }),
  });
  assert.equal(hijackAttempt.status, 403);

  const syncA = (await (
    await fetch(`${baseUrl}/api/user/sync`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    })
  ).json()) as { savedFavorites: Array<{ id: string; name: string }> };
  assert.equal(syncA.savedFavorites[0].name, 'Alpha Private Menu');

  // 3. Password upper-bound check
  const hugePwRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Long Pass User',
      email: 'longpw@example.com',
      password: 'A'.repeat(300),
    }),
  });
  assert.equal(hugePwRes.status, 400);

  // 4. Malformed optimize-budget payload check
  const badOptRes = await fetch(`${baseUrl}/api/menu/optimize-budget`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      config: {
        goal: 'kenyan_comfort',
        householdSize: '2 People',
        days: 3,
        appliances: ['stove'],
      },
      currentMeals: [null, { day: 1 }],
    }),
  });
  assert.equal(badOptRes.status, 400);

  // 5. PostHog host URL scheme validation
  const adminLoginRes = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: 'AdminSecret99' }),
  });
  assert.equal(adminLoginRes.status, 200);
  const { token: adminToken } = (await adminLoginRes.json()) as { token: string };

  const badPhRes = await fetch(`${baseUrl}/api/admin/settings/posthog`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      apiKey: 'phc_test123',
      apiHost: 'javascript:alert(1)',
    }),
  });
  assert.equal(badPhRes.status, 400);

  const goodPhRes = await fetch(`${baseUrl}/api/admin/settings/posthog`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      apiKey: 'phc_test123',
      apiHost: 'https://eu.i.posthog.com',
    }),
  });
  assert.equal(goodPhRes.status, 200);
});

test('live catalog sync applies price overrides and filters out-of-stock SKUs from checkout', async () => {
  const isoDb = createDatabase(':memory:');
  const { app: isoApp } = createApp({ db: isoDb });
  let isoServer: http.Server;
  const isoUrl = await new Promise<string>((resolve) => {
    isoServer = isoApp.listen(0, '127.0.0.1', () => {
      const addr = isoServer.address() as AddressInfo;
      resolve(`http://127.0.0.1:${addr.port}`);
    });
  });

  try {
    const initialRes = await fetch(`${isoUrl}/api/catalog`);
    assert.equal(initialRes.status, 200);
    const initialData = (await initialRes.json()) as { items: CatalogItem[] };
    const first = initialData.items[0];
    const second = initialData.items[1];

    const result = await syncCatalogFromZucchini(initialData.items, isoDb, async () => {
      return new Map([
        [
          first.id,
          {
            id: first.id,
            name: first.name,
            unit: first.unit,
            price: first.price + 55,
            inStock: true,
            img: first.img,
            handle: 'first',
          },
        ],
        [
          second.id,
          {
            id: second.id,
            name: second.name,
            unit: second.unit,
            price: second.price,
            inStock: false,
            img: second.img,
            handle: 'second',
          },
        ],
      ]);
    });

    assert.equal(result.source, 'zucchini_live');
    assert.equal(result.updatedPriceCount, 1);

    const updatedRes = await fetch(`${isoUrl}/api/catalog`);
    const updatedData = (await updatedRes.json()) as { items: CatalogItem[] };
    const updatedFirst = updatedData.items.find((i) => i.id === first.id)!;
    const updatedSecond = updatedData.items.find((i) => i.id === second.id)!;
    assert.equal(updatedFirst.price, first.price + 55);
    assert.equal(updatedSecond.in_stock, false);

    const checkoutRes = await fetch(`${isoUrl}/api/referrals/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        basketTotalKes: updatedFirst.price,
        itemsCount: 1,
        deliveryZone: 'westlands',
        lineItems: [
          { id: first.id, qty: 2 },
          { id: second.id, qty: 1 },
        ],
      }),
    });
    assert.equal(checkoutRes.status, 200);
    const checkoutData = (await checkoutRes.json()) as { checkoutUrl: string };
    assert.ok(checkoutData.checkoutUrl.includes(`${first.id}:2`));
    assert.ok(!checkoutData.checkoutUrl.includes(`${second.id}:`));
  } finally {
    await new Promise<void>((resolve) => isoServer.close(() => resolve()));
  }
});


