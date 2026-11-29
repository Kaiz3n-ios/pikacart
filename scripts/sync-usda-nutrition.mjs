import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  calculateRecipeMacros,
  deriveSearchSpecForCatalogItem,
  downloadOfficialUsdaDatasets,
  pickBestUsdaFood,
  searchUsdaFoods,
} from '../server/usdaNutrition.mjs';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(currentDir, '..');
const catalogPath = path.join(rootDir, 'src', 'data', 'catalog.json');
const usdaPath = path.join(rootDir, 'src', 'data', 'usda-nutrition.json');
const recipesPath = path.join(rootDir, 'src', 'data', 'recipes.json');

const API_KEY = process.env.USDA_API_KEY || 'DEMO_KEY';
const IS_DAILY = process.argv.includes('--daily');
const FORCE_REBUILD = process.argv.includes('--force');

function loadJson(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function saveUsdaMap(usdaMap) {
  const ordered = Object.fromEntries(
    Array.from(usdaMap.entries()).sort((a, b) => a[0] - b[0])
  );
  fs.writeFileSync(usdaPath, `${JSON.stringify(ordered, null, 2)}\n`, 'utf8');
}

function buildEntry(catalogItem, match, syncedAt) {
  return {
    catalogId: Number(catalogItem.id),
    catalogName: catalogItem.name,
    fdcId: match.fdcId,
    usdaDescription: match.description,
    dataType: match.dataType,
    kcalPer100g: match.kcalPer100g,
    proteinPer100g: match.proteinPer100g,
    fatPer100g: match.fatPer100g,
    carbsPer100g: match.carbsPer100g,
    source: 'usda_fdc',
    syncedAt,
  };
}

function hasNutritionDataChanged(prev, next) {
  if (!prev) return true;
  return (
    prev.catalogName !== next.catalogName ||
    prev.fdcId !== next.fdcId ||
    prev.usdaDescription !== next.usdaDescription ||
    prev.kcalPer100g !== next.kcalPer100g ||
    prev.proteinPer100g !== next.proteinPer100g ||
    prev.fatPer100g !== next.fatPer100g ||
    prev.carbsPer100g !== next.carbsPer100g
  );
}

async function main() {
  const catalog = loadJson(catalogPath, []);
  const recipes = loadJson(recipesPath, []);
  const existingObj = FORCE_REBUILD ? {} : loadJson(usdaPath, {});
  const usdaMap = new Map(
    Object.entries(existingObj).map(([k, v]) => [Number(k), v])
  );

  const syncedAt = new Date().toISOString();
  const catalogMap = new Map(catalog.map((c) => [Number(c.id), c]));

  let bulkFoodsLoaded = 0;
  let updatedUsdaEntries = 0;
  let apiFallbackCalls = 0;
  let rateLimited = false;

  // Download latest official USDA Foundation + SR Legacy JSON datasets directly from fdc.nal.usda.gov (zero API key / rate limit issues)
  const usdaPool = await downloadOfficialUsdaDatasets();
  bulkFoodsLoaded = usdaPool.length;

  const stillMissing = [];

  for (const item of catalog) {
    const id = Number(item.id);
    const prev = usdaMap.get(id);
    const match = pickBestUsdaFood(usdaPool, item);
    if (match) {
      const next = buildEntry(item, match, syncedAt);
      if (hasNutritionDataChanged(prev, next)) {
        usdaMap.set(id, next);
        updatedUsdaEntries++;
      }
    } else if (!prev || prev.catalogName !== item.name) {
      stillMissing.push(item);
    }
  }

  // Fallback to USDA FDC REST API search (up to 6 items/run) only for any novel items outside Foundation/SR Legacy
  for (const item of stillMissing.slice(0, 6)) {
    if (rateLimited) break;
    try {
      const spec = deriveSearchSpecForCatalogItem(item);
      apiFallbackCalls++;
      const foods = await searchUsdaFoods(
        API_KEY,
        spec.query,
        'Foundation,SR Legacy,Survey (FNDDS),Branded',
        50
      );
      const match = pickBestUsdaFood(foods, item);
      if (match) {
        const next = buildEntry(item, match, syncedAt);
        const prev = usdaMap.get(Number(item.id));
        if (hasNutritionDataChanged(prev, next)) {
          usdaMap.set(Number(item.id), next);
          updatedUsdaEntries++;
        }
      }
    } catch (err) {
      if (err?.status === 429) {
        rateLimited = true;
        break;
      }
      console.warn(`USDA REST fallback skipped for ${item.name}:`, err.message);
    }
  }

  if (updatedUsdaEntries > 0 || FORCE_REBUILD || !fs.existsSync(usdaPath)) {
    saveUsdaMap(usdaMap);
  }

  // Recalculate per-serving calories & protein across all recipes from USDA per-100g nutrition
  let updatedRecipes = 0;
  const nextRecipes = recipes.map((recipe) => {
    const next = calculateRecipeMacros(recipe, catalogMap, usdaMap);
    if (next.calories !== recipe.calories || next.protein_g !== recipe.protein_g) {
      updatedRecipes++;
      return {
        ...recipe,
        protein_g: next.protein_g,
        calories: next.calories,
      };
    }
    return recipe;
  });

  if (updatedRecipes > 0) {
    fs.writeFileSync(
      recipesPath,
      `${JSON.stringify(nextRecipes, null, 2)}\n`,
      'utf8'
    );
  }

  const missingAfter = catalog
    .filter((c) => !usdaMap.has(Number(c.id)))
    .map((c) => ({ id: c.id, name: c.name }));

  console.log(
    JSON.stringify(
      {
        mode: IS_DAILY ? 'daily' : 'sync',
        bulkFoodsLoaded,
        catalogCount: catalog.length,
        cachedUsdaCount: usdaMap.size,
        updatedUsdaEntries,
        apiFallbackCalls,
        rateLimited,
        updatedRecipes,
        missingCount: missingAfter.length,
        missingItems: missingAfter,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error('USDA nutrition sync failed:', err);
  process.exit(1);
});
