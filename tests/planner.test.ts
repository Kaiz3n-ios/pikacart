import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildCartFromMenu,
  buildShopifyCartUrl,
  CATALOG,
  CATALOG_MAP,
  computeMealCostPerServing,
  scaleIngredientDisplay,
} from '../src/utils/catalogHelper.ts';
import {
  classifyRecipeMealTypes,
  estimateConsolidatedBasketKes,
  PANTRY_PRESET_ITEMS,
  sanitizeSavingsSummary,
} from '../src/utils/plannerShared.ts';
import {
  buildMenuSlots,
  optimizeMenuForBudget,
  pickMealsForSlots,
  vaultRecipeToMeal,
} from '../server/menuEngine.ts';
import { calculateRecipeMacros } from '../server/usdaNutrition.mjs';
import type { UserConfig, VaultRecipe } from '../src/types.ts';

const RECIPES: VaultRecipe[] = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'src/data/recipes.json'), 'utf8')
) as VaultRecipe[];

test('recipe vault and catalog integrity', () => {
  assert.ok(RECIPES.length >= 145, `Expected ~150 recipes, got ${RECIPES.length}`);
  assert.ok(CATALOG.length >= 140, `Expected ~145 SKUs, got ${CATALOG.length}`);

  const ids = new Set<string>();
  for (const r of RECIPES) {
    assert.ok(!ids.has(r.id), `Duplicate recipe ID: ${r.id}`);
    ids.add(r.id);
    assert.ok(r.photo.startsWith('/dishes/'), `Invalid photo path on ${r.id}`);
    assert.ok(r.ingredients.length > 0, `Recipe ${r.id} has no ingredients`);
    assert.ok(r.steps.length > 0, `Recipe ${r.id} has no steps`);
    for (const ing of r.ingredients) {
      assert.ok(
        CATALOG_MAP.has(ing.catalog_id),
        `Recipe ${r.id} references missing catalog_id ${ing.catalog_id}`
      );
    }
  }

  for (const preset of PANTRY_PRESET_ITEMS) {
    assert.ok(
      CATALOG_MAP.has(preset.catalogId),
      `Missing preset pantry catalogId ${preset.catalogId}`
    );
  }
});

test('meal type classifier covers breakfast, lunch, dinner, and snacks', () => {
  const counts = { breakfast: 0, lunch: 0, dinner: 0, snacks: 0 };
  for (const r of RECIPES) {
    for (const t of classifyRecipeMealTypes(r)) {
      counts[t] += 1;
    }
  }
  assert.ok(counts.breakfast >= 10, `Expected breakfast recipes, got ${counts.breakfast}`);
  assert.ok(counts.lunch >= 20, `Expected lunch recipes, got ${counts.lunch}`);
  assert.ok(counts.dinner >= 50, `Expected dinner recipes, got ${counts.dinner}`);
  assert.ok(counts.snacks >= 10, `Expected snacks recipes, got ${counts.snacks}`);
});

test('scaleIngredientDisplay scales units and fractions cleanly', () => {
  assert.equal(scaleIngredientDisplay('300g chicken breast', 1.5), '450g chicken breast');
  assert.equal(scaleIngredientDisplay('2 large eggs', 1.5), '3 large eggs');
  assert.equal(scaleIngredientDisplay('½ red onion', 2), '1 red onion');
  assert.equal(scaleIngredientDisplay('1 tbsp sunflower oil', 1), '1 tbsp sunflower oil');
});

test('buildCartFromMenu excludes owned pantry items and scales household sizes', () => {
  const sampleMeals = RECIPES.slice(0, 3).map((r, idx) =>
    vaultRecipeToMeal(r, idx + 1, 'dinner')
  );
  const firstIngredientId = sampleMeals[0].ingredients[0].catalog_id;
  const owned = new Set<number>([firstIngredientId]);

  const cartFor1 = buildCartFromMenu(sampleMeals, '1 Person', undefined, owned);
  const cartFor4 = buildCartFromMenu(sampleMeals, '4+ Family', undefined, owned);

  const ownedItem = cartFor1.find((c) => c.id === firstIngredientId);
  assert.ok(ownedItem, 'Owned ingredient should appear in cart list');
  assert.equal(ownedItem?.included, false, 'Owned pantry item should default to excluded');

  const totalQty1 = cartFor1.reduce((sum, i) => sum + i.qty, 0);
  const totalQty4 = cartFor4.reduce((sum, i) => sum + i.qty, 0);
  assert.ok(totalQty4 >= totalQty1, '4+ Family pack qty should be >= 1 Person');

  const url = buildShopifyCartUrl(cartFor4, 'pk_test123');
  assert.ok(url.startsWith('https://zucchini.co.ke/cart/'));
  assert.ok(url.includes('utm_source=pikacart'));
  assert.ok(url.includes('ref=pk_test123'));
  assert.ok(!url.includes(`${firstIngredientId}:`), 'Excluded item must not be in checkout URL');

  // Out-of-stock items should be skipped in checkout URL
  const withOos = cartFor4.map((c, idx) =>
    idx === 1 ? { ...c, included: true, in_stock: false } : c
  );
  const oosId = withOos[1].id;
  const oosUrl = buildShopifyCartUrl(withOos);
  assert.ok(!oosUrl.includes(`${oosId}:`), 'Out-of-stock item must be excluded from checkout URL');
});

test('optimizeMenuForBudget reduces or stays within tight budget', () => {
  const expensiveSorted = [...RECIPES]
    .sort(
      (a, b) =>
        estimateConsolidatedBasketKes([b], '2 People', CATALOG_MAP) -
        estimateConsolidatedBasketKes([a], '2 People', CATALOG_MAP)
    )
    .slice(0, 3)
    .map((r, idx) => vaultRecipeToMeal(r, idx + 1, 'dinner'));

  const config: UserConfig = {
    goal: 'budget_saver',
    householdSize: '2 People',
    days: 3,
    dietaryFilters: [],
    appliances: ['stove'],
    budgetTier: '1500_2500',
    mealTypes: ['dinner'],
    pantryInventory: [],
  };

  const result = optimizeMenuForBudget(
    expensiveSorted,
    config,
    RECIPES,
    CATALOG_MAP
  );

  assert.equal(result.optimizedMeals.length, 3);
  assert.ok(
    result.afterCostKes <= result.beforeCostKes,
    `Expected optimized cost ${result.afterCostKes} <= ${result.beforeCostKes}`
  );
  assert.ok(result.swappedCount >= 1, 'Expected at least 1 meal swapped for cost reduction');
});

test('budget_saver for 1 Person picks affordable per-plate meals and fits tight dinner budget', () => {
  const dinnerConfig: UserConfig = {
    goal: 'budget_saver',
    householdSize: '1 Person',
    days: 3,
    dietaryFilters: [],
    appliances: ['stove'],
    budgetTier: '1500_2500',
    mealTypes: ['dinner'],
    pantryInventory: [],
  };

  const dinnerMeals = pickMealsForSlots(
    RECIPES,
    buildMenuSlots(3, ['dinner']),
    dinnerConfig,
    CATALOG_MAP
  );
  const dinnerCart = buildCartFromMenu(dinnerMeals, '1 Person');
  const dinnerBasket = estimateConsolidatedBasketKes(dinnerMeals, '1 Person', CATALOG_MAP);

  assert.ok(
    dinnerBasket <= 2500,
    `Expected 3-day dinner basket <= KES 2,500, got KES ${dinnerBasket}`
  );
  for (const m of dinnerMeals) {
    const perPlate = computeMealCostPerServing(m, dinnerCart, '1 Person');
    assert.ok(
      perPlate > 0 && perPlate <= 350,
      `Expected budget dinner ${m.title} per-plate <= KES 350, got KES ${perPlate}`
    );
  }

  const fullDayConfig: UserConfig = {
    ...dinnerConfig,
    mealTypes: ['breakfast', 'lunch', 'dinner'],
  };
  const bldMeals = pickMealsForSlots(
    RECIPES,
    buildMenuSlots(3, ['breakfast', 'lunch', 'dinner']),
    fullDayConfig,
    CATALOG_MAP
  );
  const bldCart = buildCartFromMenu(bldMeals, '1 Person');
  for (const m of bldMeals) {
    const perPlate = computeMealCostPerServing(m, bldCart, '1 Person');
    assert.ok(
      perPlate > 0 && perPlate <= 400,
      `Expected budget meal ${m.title} per-plate <= KES 400, got KES ${perPlate}`
    );
  }
});

test('sanitizeSavingsSummary replaces raw catalog IDs with readable ingredient names', () => {
  const sampleMeals = RECIPES.slice(0, 3).map((r, idx) =>
    vaultRecipeToMeal(r, idx + 1, 'dinner')
  );
  const raw =
    'By selecting recipes that share pantry staples like ingredient 7419222818877 and 7419219640381, you minimize grocery waste and stay well within your KES 10000 budget.';
  const cleaned = sanitizeSavingsSummary(raw, sampleMeals, CATALOG_MAP);

  assert.equal(cleaned.includes('7419222818877'), false);
  assert.equal(cleaned.includes('7419219640381'), false);
  assert.ok(cleaned.includes('Red Onions'), `Expected Red Onions in: ${cleaned}`);
  assert.ok(cleaned.includes('Round Tomatoes'), `Expected Round Tomatoes in: ${cleaned}`);
  assert.ok(cleaned.includes('KES 10000'), `Expected budget figure preserved in: ${cleaned}`);
});

test('all catalog SKUs have USDA nutrition data and recipe macros match USDA calculations', () => {
  const usdaRaw = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'src/data/usda-nutrition.json'), 'utf8')
  );
  const usdaMap = new Map<number, any>(
    Object.entries(usdaRaw).map(([k, v]) => [Number(k), v])
  );

  for (const item of CATALOG) {
    const entry = usdaMap.get(item.id);
    assert.ok(entry, `Missing USDA nutrition entry for catalog item ${item.id} (${item.name})`);
    assert.equal(entry.source, 'usda_fdc');
    assert.ok(Number.isFinite(entry.fdcId) && entry.fdcId > 0);
    assert.ok(Number.isFinite(entry.kcalPer100g) && entry.kcalPer100g >= 0);
    assert.ok(Number.isFinite(entry.proteinPer100g) && entry.proteinPer100g >= 0);
  }

  for (const r of RECIPES) {
    const expected = calculateRecipeMacros(r, CATALOG_MAP, usdaMap);
    assert.equal(
      r.calories,
      expected.calories,
      `Recipe ${r.id} calories (${r.calories}) should match USDA calculation (${expected.calories})`
    );
    assert.equal(
      r.protein_g,
      expected.protein_g,
      `Recipe ${r.id} protein_g (${r.protein_g}) should match USDA calculation (${expected.protein_g})`
    );
  }
});
