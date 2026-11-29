import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';
import {
  claimFirstRunAdminPasscode,
  hashPassword,
  isAdminPasscodeConfigured,
  requireAdminAuth,
  requireAuth,
  signAuthToken,
  verifyAdminPasscode,
  verifyHmacSignature,
  verifyPassword,
  type TokenPayload,
} from './server/auth.ts';
import type { PikaCartDb } from './server/dbTypes.ts';
import { createSupabaseDatabase } from './server/supabaseDb.ts';
import baseCatalogJson from './src/data/catalog.json';
import recipesJson from './src/data/recipes.json';
import {
  buildMenuSlots,
  optimizeMenuForBudget,
  pickMealsForSlots,
  vaultRecipeToMeal,
} from './server/menuEngine.ts';
import {
  getEffectiveCatalog,
  syncCatalogFromZucchini,
} from './server/retailerSync.ts';
import {
  classifyRecipeMealTypes,
  COMPATIBLE_SECONDARY_GOALS,
  estimateConsolidatedBasketKes,
  estimateRecipeRawCostKes,
  getBudgetTargetKes,
} from './src/utils/plannerShared.ts';
import type {
  ApplianceId,
  BudgetTier,
  CatalogItem,
  DaysCount,
  DeliveryZoneId,
  DietaryFilter,
  GeneratedMenuResponse,
  GoalId,
  HouseholdSize,
  Meal,
  MealType,
  RecipeIngredient,
  UserConfig,
  VaultRecipe,
} from './src/types.ts';

const currentFile =
  typeof import.meta?.url === 'string' ? fileURLToPath(import.meta.url) : '';
const currentDir = currentFile ? path.dirname(currentFile) : process.cwd();

const baseCatalog: CatalogItem[] = baseCatalogJson as CatalogItem[];
const recipes: VaultRecipe[] = recipesJson as VaultRecipe[];

const baseCatalogMap = new Map<number, CatalogItem>(
  baseCatalog.map((item) => [item.id, item])
);
const validCatalogIds = new Set<number>(baseCatalog.map((item) => item.id));

const ALLOWED_GOALS = new Set<GoalId>([
  'high_protein',
  'quick_20min',
  'kenyan_comfort',
  'plant_forward',
  'budget_saver',
]);

const ALLOWED_HOUSEHOLDS = new Set<HouseholdSize>([
  '1 Person',
  '2 People',
  '3 People',
  '4+ Family',
]);

const ALLOWED_DAYS = new Set<number>([3, 5, 7]);

const ALLOWED_DIETARY = new Set<DietaryFilter>([
  'vegetarian',
  'dairy_free',
  'gluten_free',
  'high_calorie',
]);

const ALLOWED_APPLIANCES = new Set<ApplianceId>([
  'stove',
  'air_fryer',
  'oven',
  'blender',
  'microwave',
  'pressure_cooker',
]);

const ALLOWED_BUDGET_TIERS = new Set<BudgetTier>([
  '1500_2500',
  '2500_4000',
  '4000_6000',
  '6000_10000',
  'custom',
]);

const ALLOWED_MEAL_TYPES = new Set<MealType>([
  'breakfast',
  'lunch',
  'dinner',
  'snacks',
]);

const ALLOWED_ZONES = new Set<DeliveryZoneId>([
  'westlands',
  'kilimani',
  'cbd',
  'karen',
  'runda',
  'other_nairobi',
]);

const APPLIANCE_LABELS: Record<ApplianceId, string> = {
  stove: 'Gas / Electric Stove',
  air_fryer: 'Air Fryer',
  oven: 'Oven',
  blender: 'Blender',
  microwave: 'Microwave',
  pressure_cooker: 'Pressure / Rice Cooker',
};

const GOAL_LABELS: Record<GoalId, string> = {
  high_protein: 'High-Protein Gym (muscle & macros, high protein per meal)',
  quick_20min: '20-Min Quick (fast weeknight meals, <= 20 mins prep)',
  kenyan_comfort: 'Kenyan Comfort (hearty Nairobi / East African inspired plates)',
  plant_forward: 'Clean & Plant-Forward (vegetables, legumes, and tofu)',
  budget_saver: 'Budget Saver (lowest cost per serving, maximum ingredient reuse)',
};

const DIETARY_LABELS: Record<DietaryFilter, string> = {
  vegetarian: 'Vegetarian (no meat, poultry, fish, or meat stock cubes)',
  dairy_free: 'Dairy-Free (no butter, cheese, milk, yogurt, or cream)',
  gluten_free:
    'Gluten-Free (no wheat pasta, bread, udon, couscous, pita, or regular soy sauce)',
  high_calorie: 'High-Calorie / Bulking (hearty, energy-dense meals)',
};

// In-memory per-IP rate limiter
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();

function createRateLimiter(bucketPrefix: string, maxRequests: number) {
  return (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    const now = Date.now();
    if (rateLimitMap.size > 1000) {
      for (const [key, entry] of rateLimitMap.entries()) {
        if (entry.resetAt <= now) {
          rateLimitMap.delete(key);
        }
      }
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${bucketPrefix}:${clientIp}`;
    const existing = rateLimitMap.get(key);

    if (!existing || existing.resetAt <= now) {
      rateLimitMap.set(key, {
        count: 1,
        resetAt: now + RATE_LIMIT_WINDOW_MS,
      });
      next();
      return;
    }

    if (existing.count >= maxRequests) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil((existing.resetAt - now) / 1000)
      );
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'Too many requests. Please wait a few minutes and try again.',
      });
      return;
    }

    existing.count += 1;
    next();
  };
}

function normalizeHouseholdSize(raw: unknown): HouseholdSize | null {
  if (raw === 1 || raw === '1 Person') return '1 Person';
  if (raw === 2 || raw === '2 People') return '2 People';
  if (raw === 3 || raw === '3 People') return '3 People';
  if (raw === 4 || raw === '4+ Family') return '4+ Family';
  if (
    typeof raw === 'string' &&
    ALLOWED_HOUSEHOLDS.has(raw as HouseholdSize)
  ) {
    return raw as HouseholdSize;
  }
  return null;
}

function validateAndNormalizeConfig(rawBody: unknown): {
  config?: UserConfig;
  error?: string;
} {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return { error: 'Request body must be a JSON object.' };
  }

  const body = rawBody as Record<string, unknown>;
  const goal = body.goal;
  const secondaryGoal = body.secondaryGoal;
  const householdSize = normalizeHouseholdSize(body.householdSize ?? body.people);
  const days = body.days;
  const dietaryFilters = body.dietaryFilters ?? body.dietary ?? [];
  const appliances = body.appliances;
  const rawBudgetTier = body.budgetTier ?? '4000_6000';
  const rawCustomBudget = body.customBudgetKes;
  const rawMealTypes = body.mealTypes ?? ['dinner'];
  const rawPantry = body.pantryInventory ?? [];

  if (typeof goal !== 'string' || !ALLOWED_GOALS.has(goal as GoalId)) {
    return { error: 'Invalid goal selection.' };
  }

  let normalizedSecondaryGoal: GoalId | undefined;
  if (secondaryGoal !== undefined && secondaryGoal !== null && secondaryGoal !== '') {
    if (
      typeof secondaryGoal !== 'string' ||
      !ALLOWED_GOALS.has(secondaryGoal as GoalId)
    ) {
      return { error: 'Invalid secondary goal selection.' };
    }
    const allowedPairings = COMPATIBLE_SECONDARY_GOALS[goal as GoalId] || [];
    if (!allowedPairings.includes(secondaryGoal as GoalId)) {
      return {
        error: `${secondaryGoal} cannot be combined with ${goal}.`,
      };
    }
    normalizedSecondaryGoal = secondaryGoal as GoalId;
  }

  if (!householdSize) {
    return { error: 'Invalid household size selection.' };
  }

  if (
    typeof days !== 'number' ||
    !Number.isInteger(days) ||
    !ALLOWED_DAYS.has(days)
  ) {
    return { error: 'Invalid plan length. Choose 3, 5, or 7 days.' };
  }

  if (!Array.isArray(dietaryFilters)) {
    return { error: 'Dietary filters must be an array.' };
  }

  const normalizedDietary: DietaryFilter[] = [];
  for (const d of dietaryFilters) {
    if (typeof d !== 'string' || !ALLOWED_DIETARY.has(d as DietaryFilter)) {
      return { error: 'Invalid dietary filter value.' };
    }
    if (!normalizedDietary.includes(d as DietaryFilter)) {
      normalizedDietary.push(d as DietaryFilter);
    }
  }

  if (!Array.isArray(appliances) || appliances.length === 0) {
    return { error: 'Select at least one kitchen appliance.' };
  }

  const normalizedAppliances: ApplianceId[] = [];
  for (const a of appliances) {
    if (typeof a !== 'string' || !ALLOWED_APPLIANCES.has(a as ApplianceId)) {
      return { error: 'Invalid kitchen appliance selection.' };
    }
    if (!normalizedAppliances.includes(a as ApplianceId)) {
      normalizedAppliances.push(a as ApplianceId);
    }
  }

  if (
    typeof rawBudgetTier !== 'string' ||
    !ALLOWED_BUDGET_TIERS.has(rawBudgetTier as BudgetTier)
  ) {
    return { error: 'Invalid budget tier selection.' };
  }

  let customBudgetKes: number | undefined;
  if (rawBudgetTier === 'custom') {
    const parsed = Number(rawCustomBudget);
    customBudgetKes =
      Number.isFinite(parsed) && parsed >= 500
        ? Math.min(100000, Math.round(parsed))
        : 5000;
  }

  if (!Array.isArray(rawMealTypes)) {
    return { error: 'Meal types must be an array.' };
  }

  const normalizedMealTypes: MealType[] = [];
  for (const mt of rawMealTypes) {
    if (typeof mt !== 'string' || !ALLOWED_MEAL_TYPES.has(mt as MealType)) {
      return { error: 'Invalid meal type selection.' };
    }
    if (!normalizedMealTypes.includes(mt as MealType)) {
      normalizedMealTypes.push(mt as MealType);
    }
  }
  if (normalizedMealTypes.length === 0) {
    normalizedMealTypes.push('dinner');
  }

  const normalizedPantry: number[] = [];
  if (Array.isArray(rawPantry)) {
    for (const pid of rawPantry) {
      const id = Number(pid);
      if (
        Number.isSafeInteger(id) &&
        validCatalogIds.has(id) &&
        !normalizedPantry.includes(id)
      ) {
        normalizedPantry.push(id);
      }
    }
  }

  return {
    config: {
      goal: goal as GoalId,
      secondaryGoal: normalizedSecondaryGoal,
      householdSize,
      days: days as DaysCount,
      dietaryFilters: normalizedDietary,
      appliances: normalizedAppliances,
      budgetTier: rawBudgetTier as BudgetTier,
      customBudgetKes,
      mealTypes: normalizedMealTypes,
      pantryInventory: normalizedPantry,
    },
  };
}

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isPantryCatalogItem(item: CatalogItem): boolean {
  if (item.cat === 'spices_sauces') return true;
  if (item.cat === 'pantry_grains' && /\b(oil|vinegar)\b/i.test(item.name)) {
    return true;
  }
  return false;
}

function isIngredientCompatibleWithDietary(
  item: CatalogItem,
  dietaryFilters: DietaryFilter[]
): boolean {
  if (dietaryFilters.includes('vegetarian')) {
    if (
      /\b(chicken|tuna|sausage|sausages|beef|meat|skippers|brisling|fish|knorrox)\b/i.test(
        item.name
      )
    ) {
      return false;
    }
  }
  if (dietaryFilters.includes('dairy_free')) {
    if (
      item.cat === 'dairy' ||
      /\b(cheese|cheddar|mozzarella|feta|gouda|halloumi|paneer|parmigiano|yoghurt|yogurt|lala|butter|cream)\b/i.test(
        item.name
      )
    ) {
      return false;
    }
  }
  if (dietaryFilters.includes('gluten_free')) {
    if (
      /\b(penne|fusilli|linguine|lasagne|lasagna|udon|cous\s*cous|couscous|bread|buns|rolls|tortilla|pita|flatbread|paratha|crumbs|soy sauce|teriyaki)\b/i.test(
        item.name
      )
    ) {
      return false;
    }
  }
  return true;
}

function buildSavingsSummaryFromMeals(meals: Meal[]): string {
  const usageCounts = new Map<number, number>();
  for (const meal of meals) {
    const seen = new Set<number>();
    for (const ing of meal.ingredients) {
      if (!seen.has(ing.catalog_id) && validCatalogIds.has(ing.catalog_id)) {
        seen.add(ing.catalog_id);
        usageCounts.set(
          ing.catalog_id,
          (usageCounts.get(ing.catalog_id) || 0) + 1
        );
      }
    }
  }

  const sharedNames = Array.from(usageCounts.entries())
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([id]) =>
      baseCatalogMap.get(id)?.name.split(' - ')[0].split('(')[0].trim()
    )
    .filter((n): n is string => Boolean(n));

  if (sharedNames.length >= 2) {
    return `Shared-ingredient plan: your menu reuses ${sharedNames.join(', ')} across multiple meals to cut cost and waste.`;
  }
  return `Your ${meals.length}-meal menu reuses core Zucchini pantry staples and fresh produce across the week.`;
}

function adaptVaultRecipeToAppliances(
  recipe: VaultRecipe,
  appliances: ApplianceId[],
  day: number,
  mealType: MealType = 'dinner'
): Meal {
  const primary = appliances[0] || 'stove';
  const label = APPLIANCE_LABELS[primary];

  const adaptedSteps = recipe.steps.map((step) => {
    if (primary === 'air_fryer') {
      return step
        .replace(/on the stove/gi, 'in the air fryer')
        .replace(
          /in a (?:hot |dry |small |non-stick )?(?:skillet|pan|saucepan|pot|sufuria)/gi,
          'in the air fryer basket'
        );
    }
    if (primary === 'oven') {
      return step
        .replace(/on the stove/gi, 'in a 200°C oven')
        .replace(
          /in a (?:hot |dry |small |non-stick )?(?:skillet|pan|saucepan|pot|sufuria)/gi,
          'in an oven-safe roasting dish'
        );
    }
    if (primary === 'pressure_cooker') {
      return step
        .replace(/on the stove/gi, 'in the pressure / rice cooker')
        .replace(
          /in a (?:hot |dry |small |non-stick )?(?:skillet|pan|saucepan|pot|sufuria)/gi,
          'in the cooker pot'
        );
    }
    if (primary === 'microwave') {
      return step
        .replace(/on the stove/gi, 'in the microwave')
        .replace(
          /in a (?:hot |dry |small |non-stick )?(?:skillet|pan|saucepan|pot|sufuria)/gi,
          'in a microwave-safe bowl'
        );
    }
    if (primary === 'blender') {
      return step.replace(/on the stove/gi, `using your ${label.toLowerCase()}`);
    }
    return step;
  });

  return {
    day,
    mealType,
    id: `adapted-${recipe.id}`,
    title: recipe.title,
    tagline: recipe.tagline,
    prep_mins: recipe.prep_mins,
    protein_g: recipe.protein_g,
    calories: recipe.calories,
    base_servings: recipe.base_servings || 2,
    appliances: [primary],
    photo: '',
    is_dynamic_fallback: true,
    ingredients: recipe.ingredients,
    steps: adaptedSteps,
  };
}

const vaultSelectionSchema = {
  type: Type.OBJECT,
  properties: {
    recipe_ids: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        'Array of unique recipe id strings chosen strictly from the eligible index.',
    },
    savings_summary: {
      type: Type.STRING,
      description:
        'Concise 1-sentence note highlighting shared ingredients across days to cut cost and waste.',
    },
  },
  required: ['recipe_ids', 'savings_summary'],
};

const dynamicMealSchema = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    tagline: { type: Type.STRING },
    prep_mins: { type: Type.INTEGER },
    protein_g: { type: Type.INTEGER },
    calories: { type: Type.INTEGER },
    ingredients: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          catalog_id: { type: Type.NUMBER },
          qty_base: {
            type: Type.NUMBER,
            description:
              'Fractional pack amount for 2 servings (e.g. 0.5 for half a pack, 1 for whole unit, 0.03 for 1 tbsp oil/spice).',
          },
          display: { type: Type.STRING },
          is_pantry: { type: Type.BOOLEAN },
        },
        required: ['catalog_id', 'qty_base', 'display', 'is_pantry'],
      },
    },
    steps: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
  },
  required: [
    'title',
    'tagline',
    'prep_mins',
    'protein_g',
    'calories',
    'ingredients',
    'steps',
  ],
};

const hybridDynamicSchema = {
  type: Type.OBJECT,
  properties: {
    savings_summary: { type: Type.STRING },
    meals: {
      type: Type.ARRAY,
      items: dynamicMealSchema,
    },
  },
  required: ['savings_summary', 'meals'],
};

async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${ms}ms`)),
      ms
    );
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b429\b|rate.?limit|quota|resource_exhausted/i.test(msg);
}

function extractResponseText(res: {
  text?: string;
  candidates?: Array<{
    finishReason?: unknown;
    content?: { parts?: Array<{ text?: string; thought?: boolean }> };
  }>;
}): string {
  const direct = (res.text ?? '').trim();
  if (direct) return direct;

  const parts = res.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    const joined = parts
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text ?? '')
      .join('')
      .trim();
    if (joined) return joined;
  }
  return '';
}

function parseJsonText<T>(rawText: string): T {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned) as T;
}

let primaryCooldownUntil = 0;

function extractRetryDelayMs(errMessage: string): number {
  const secMatch = errMessage.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  if (secMatch) {
    const parsedSec = Number(secMatch[1]);
    if (Number.isFinite(parsedSec) && parsedSec > 0) {
      return Math.min(parsedSec * 1000, 60 * 60 * 1000);
    }
  }
  if (/per day|free_tier|RequestsPerDay/i.test(errMessage)) {
    return 15 * 60 * 1000;
  }
  return 60 * 1000;
}

async function generateWithFallback<T>(
  ai: GoogleGenAI | null,
  systemInstruction: string,
  userPrompt: string,
  schema: Record<string, unknown>,
  maxOutputTokens: number
): Promise<{ data: T; modelUsed: string } | null> {
  if (!ai) return null;

  if (Date.now() >= primaryCooldownUntil) {
    try {
      const primaryRes = await withTimeout(
        ai.models.generateContent({
          model: 'gemini-3.5-flash-lite',
          contents: userPrompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: schema,
            maxOutputTokens,
          },
        }),
        20000,
        'gemini-3.5-flash-lite'
      );
      const text = extractResponseText(primaryRes);
      if (!text) {
        const finishReason = primaryRes.candidates?.[0]?.finishReason;
        throw new Error(
          `Empty response from gemini-3.5-flash-lite${
            finishReason ? ` (finishReason: ${String(finishReason)})` : ''
          }`
        );
      }
      return {
        data: parseJsonText<T>(text),
        modelUsed: 'gemini-3.5-flash-lite',
      };
    } catch (primaryErr) {
      const msg =
        primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
      if (isRateLimitError(primaryErr)) {
        const cooldownMs = extractRetryDelayMs(msg);
        primaryCooldownUntil = Date.now() + cooldownMs;
        console.log(
          `gemini-3.5-flash-lite quota limited; routing to fallback model for ${Math.round(
            cooldownMs / 1000
          )}s.`
        );
      } else {
        console.log(
          `gemini-3.5-flash-lite unavailable (${msg.slice(
            0,
            140
          )}), using fallback model.`
        );
      }
    }
  }

  try {
    const fallbackRes = await withTimeout(
      ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: userPrompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: schema,
          maxOutputTokens,
        },
      }),
      20000,
      'gemini-3.1-flash-lite'
    );
    const text = extractResponseText(fallbackRes);
    if (!text) {
      const finishReason = fallbackRes.candidates?.[0]?.finishReason;
      throw new Error(
        `Empty response from gemini-3.1-flash-lite${
          finishReason ? ` (finishReason: ${String(finishReason)})` : ''
        }`
      );
    }
    return {
      data: parseJsonText<T>(text),
      modelUsed: 'gemini-3.1-flash-lite',
    };
  } catch (fallbackErr) {
    const msg =
      fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
    console.log(`gemini-3.1-flash-lite unavailable (${msg.slice(0, 120)}).`);
  }

  return null;
}

function sanitizeDynamicMeal(
  raw: {
    title?: unknown;
    tagline?: unknown;
    prep_mins?: unknown;
    protein_g?: unknown;
    calories?: unknown;
    ingredients?: unknown;
    steps?: unknown;
  },
  day: number,
  mealType: MealType,
  config: UserConfig,
  catalogLookup: Map<number, CatalogItem>
): Meal | null {
  const title =
    typeof raw.title === 'string' ? raw.title.trim().slice(0, 90) : '';
  const tagline =
    typeof raw.tagline === 'string'
      ? raw.tagline.trim().slice(0, 160)
      : 'Freshly built from Zucchini Nairobi market ingredients.';

  if (!title || !Array.isArray(raw.ingredients)) return null;

  const seenIng = new Set<number>();
  const cleanIngredients: RecipeIngredient[] = [];
  for (const ing of raw.ingredients) {
    if (!ing || typeof ing !== 'object') continue;
    const ingObj = ing as Record<string, unknown>;
    const id = Number(ingObj.catalog_id);
    if (!Number.isSafeInteger(id) || !validCatalogIds.has(id) || seenIng.has(id)) {
      continue;
    }
    const catItem = catalogLookup.get(id);
    if (
      !catItem ||
      !isIngredientCompatibleWithDietary(catItem, config.dietaryFilters)
    ) {
      continue;
    }
    seenIng.add(id);
    const rawQtyBase = Number(ingObj.qty_base);
    const qty_base =
      Number.isFinite(rawQtyBase) && rawQtyBase > 0
        ? Math.min(4, Math.max(0.01, rawQtyBase))
        : 0.5;
    const display =
      typeof ingObj.display === 'string' && ingObj.display.trim()
        ? ingObj.display.trim().slice(0, 60)
        : catItem.unit;

    cleanIngredients.push({
      catalog_id: id,
      qty_base,
      display,
      is_pantry: Boolean(ingObj.is_pantry) || isPantryCatalogItem(catItem),
    });
  }

  if (cleanIngredients.length === 0) return null;

  const steps = Array.isArray(raw.steps)
    ? raw.steps
        .map((s) => (typeof s === 'string' ? s.trim() : ''))
        .filter(Boolean)
        .slice(0, 6)
    : [];

  return {
    day,
    mealType,
    id: `dynamic-${day}-${mealType}-${title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 28)}`,
    title,
    tagline,
    prep_mins: Math.min(90, Math.max(5, Math.round(Number(raw.prep_mins) || 20))),
    protein_g: Math.min(120, Math.max(5, Math.round(Number(raw.protein_g) || 24))),
    calories: Math.min(
      1400,
      Math.max(180, Math.round(Number(raw.calories) || 520))
    ),
    base_servings: 2,
    appliances: [config.appliances[0] || 'stove'],
    photo: '',
    is_dynamic_fallback: true,
    ingredients: cleanIngredients,
    steps:
      steps.length > 0
        ? steps
        : [
            'Prepare all ingredients, cook with your selected kitchen appliance, season to taste, and serve hot.',
          ],
  };
}

function buildHybridSystemPrompt(): string {
  return [
    'You are PikaCart, an expert Nairobi chef and grocery optimizer synced with Zucchini Food Market.',
    'STRICT GROUNDING RULES:',
    '1. EVERY ingredient catalog_id MUST be an exact numeric ID from the Zucchini catalog list provided in the user message.',
    '2. NEVER invent IDs, products, or salt (assume salt and water are in every kitchen).',
    '3. APPLIANCE LOCK: Only use cooking methods compatible with the user-selected appliances.',
    '4. DIETARY LOCK: Strictly obey all selected dietary filters (Vegetarian excludes meat, chicken, tuna, sausages, and Knorrox stock cubes; Dairy-Free excludes dairy, butter, cheese, yoghurt, cream; Gluten-Free excludes pasta, udon, couscous, bread, pita, wraps, breadcrumbs, regular soy sauce).',
    '5. Reuse catalog_ids from surviving meals or across generated dishes to cut waste and cost.',
    '6. Keep JSON concise: 3-4 short steps (under 20 words each) and a single-sentence savings_summary (under 25 words).',
  ].join('\n');
}

function formatCompactEligibleCatalog(
  catalogList: CatalogItem[],
  dietaryFilters: DietaryFilter[]
): string {
  return catalogList
    .filter((item) => isIngredientCompatibleWithDietary(item, dietaryFilters))
    .map(
      (item) =>
        `${item.id}: ${item.name} (${item.cat}, ${item.unit}, KES ${item.price})`
    )
    .join('\n');
}

function assignRecipesToSlots(
  pickedRecipes: VaultRecipe[],
  slots: Array<{ day: number; mealType: MealType }>,
  eligiblePool: VaultRecipe[],
  config: UserConfig,
  catalogLookup: Map<number, CatalogItem>
): Meal[] {
  const remaining = [...pickedRecipes];
  const assigned: Meal[] = [];
  const usedIds = new Set<string>();

  // First pass: place each picked recipe in a matching mealType slot when possible
  const slotResults: Array<Meal | null> = slots.map(() => null);
  for (let sIdx = 0; sIdx < slots.length; sIdx++) {
    const slot = slots[sIdx];
    const matchIdx = remaining.findIndex((r) =>
      classifyRecipeMealTypes(r).includes(slot.mealType)
    );
    if (matchIdx !== -1) {
      const [recipe] = remaining.splice(matchIdx, 1);
      usedIds.add(recipe.id);
      slotResults[sIdx] = vaultRecipeToMeal(recipe, slot.day, slot.mealType);
    }
  }

  // Second pass: fill remaining slots from unused pickedRecipes, then deterministic optimizer
  const unfilledSlots: Array<{ idx: number; day: number; mealType: MealType }> =
    [];
  for (let sIdx = 0; sIdx < slots.length; sIdx++) {
    if (slotResults[sIdx]) continue;
    if (remaining.length > 0) {
      const recipe = remaining.shift()!;
      usedIds.add(recipe.id);
      slotResults[sIdx] = vaultRecipeToMeal(
        recipe,
        slots[sIdx].day,
        slots[sIdx].mealType
      );
    } else {
      unfilledSlots.push({
        idx: sIdx,
        day: slots[sIdx].day,
        mealType: slots[sIdx].mealType,
      });
    }
  }

  if (unfilledSlots.length > 0) {
    const seedIngIds = new Set<number>(
      slotResults
        .filter((m): m is Meal => Boolean(m))
        .flatMap((m) => m.ingredients.map((i) => i.catalog_id))
    );
    const extraMeals = pickMealsForSlots(
      eligiblePool,
      unfilledSlots.map((u) => ({ day: u.day, mealType: u.mealType })),
      config,
      catalogLookup,
      usedIds,
      seedIngIds
    );
    unfilledSlots.forEach((u, i) => {
      if (extraMeals[i]) {
        slotResults[u.idx] = extraMeals[i];
      }
    });
  }

  for (const m of slotResults) {
    if (m) assigned.push(m);
  }
  return assigned;
}

function asyncHandler(
  fn: (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => Promise<void>
): express.RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function createApp(options?: { db?: PikaCartDb }): {
  app: express.Express;
} {
  let dbPromise: Promise<PikaCartDb> | null = options?.db
    ? Promise.resolve(options.db)
    : null;
  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const dbEngine = options?.db
    ? 'injected'
    : supabaseUrl && supabaseServiceRoleKey
      ? 'supabase'
      : 'sqlite';

  const getDb = (): Promise<PikaCartDb> => {
    if (!dbPromise) {
      if (supabaseUrl && supabaseServiceRoleKey) {
        dbPromise = Promise.resolve(
          createSupabaseDatabase(supabaseUrl, supabaseServiceRoleKey)
        );
      } else {
        dbPromise = import('./server/db.ts').then((mod) => mod.createDatabase());
      }
    }
    return dbPromise;
  };

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=()'
    );
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    next();
  });
  app.use((req, _res, next) => {
    if (req.url.startsWith('/.netlify/functions/api')) {
      req.url = `/api${req.url.slice('/.netlify/functions/api'.length)}` || '/api';
    }
    next();
  });
  app.use(
    express.json({
      limit: '256kb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody =
          buf.toString('utf8');
      },
    })
  );

  const generateLimiter = createRateLimiter('generate', 20);
  const swapLimiter = createRateLimiter('swap', 40);
  const authLimiter = createRateLimiter('auth', 25);
  const referralLimiter = createRateLimiter('referral', 60);
  const hybridSystemInstruction = buildHybridSystemPrompt();

  const normalizeHttpsUrl = (
    raw: unknown,
    fallback = 'https://app.posthog.com'
  ): string | null => {
    if (raw === undefined || raw === null || raw === '') return fallback;
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return fallback;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
        return null;
      }
      return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
    } catch {
      return null;
    }
  };

  app.get(
    '/api/health',
    asyncHandler(async (_req, res) => {
      const db = await getDb();
      const dbOk = await db.healthCheck();
      res.json({
        status: dbOk ? 'ok' : 'degraded',
        db: dbOk ? 'ok' : 'error',
        dbEngine,
        recipes: recipes.length,
        catalog: baseCatalog.length,
      });
    })
  );

  app.get(
    '/api/config/public',
    asyncHandler(async (_req, res) => {
      const db = await getDb();
      const posthogKey =
        (await db.getSetting('posthog_api_key')) ||
        process.env.VITE_POSTHOG_KEY?.trim() ||
        '';
      const rawHost =
        (await db.getSetting('posthog_api_host')) ||
        process.env.VITE_POSTHOG_HOST?.trim() ||
        'https://app.posthog.com';
      const posthogHost =
        normalizeHttpsUrl(rawHost) || 'https://app.posthog.com';
      res.json({ posthogKey, posthogHost });
    })
  );

  app.get(
    '/api/catalog',
    asyncHandler(async (_req, res) => {
      const db = await getDb();
      const items = await getEffectiveCatalog(baseCatalog, db);
      res.json({
        items,
        syncedAt: await db.getSetting('last_catalog_sync'),
      });
    })
  );

  app.post(
    '/api/menu/generate',
    generateLimiter,
    asyncHandler(async (req, res) => {
      const { config, error } = validateAndNormalizeConfig(req.body);
      if (!config) {
        res
          .status(400)
          .json({ error: error || 'Invalid meal plan configuration.' });
        return;
      }

      const db = await getDb();
      const effectiveCatalog = await getEffectiveCatalog(baseCatalog, db);
    const effectiveCatalogMap = new Map<number, CatalogItem>(
      effectiveCatalog.map((item) => [item.id, item])
    );

    const slots = buildMenuSlots(config.days, config.mealTypes);
    const eligible = recipes.filter(
      (recipe) =>
        recipe.appliances.every((appId) => config.appliances.includes(appId)) &&
        config.dietaryFilters.every((df) => recipe.dietary.includes(df))
    );
    const eligibleMap = new Map<string, VaultRecipe>(
      eligible.map((r) => [r.id, r])
    );

    const budgetTargetKes = getBudgetTargetKes(
      config.budgetTier,
      config.customBudgetKes
    );
    const ownedPantrySet = new Set<number>(config.pantryInventory || []);
    const ai = getAiClient();

    // Standard Path: enough curated recipes for all slots
    if (eligible.length >= slots.length) {
      const compactIndex = eligible.map((r) => ({
        id: r.id,
        title: r.title,
        meal_types: classifyRecipeMealTypes(r),
        goals: r.goals,
        prep_mins: r.prep_mins,
        protein_g: r.protein_g,
        est_plate_kes: Math.round(
          estimateRecipeRawCostKes(
            r,
            config.householdSize,
            effectiveCatalogMap,
            ownedPantrySet
          ) /
            Math.max(
              1,
              config.householdSize === '1 Person'
                ? 1
                : config.householdSize === '3 People'
                  ? 3
                  : config.householdSize === '4+ Family'
                    ? 4
                    : 2
            )
        ),
        solo_basket_kes: estimateConsolidatedBasketKes(
          [r],
          config.householdSize,
          effectiveCatalogMap,
          ownedPantrySet
        ),
        ingredient_ids: Array.from(
          new Set(r.ingredients.map((i) => i.catalog_id))
        ),
      }));

      const selectorSystem =
        'You are PikaCart, an expert Kenyan meal-plan optimizer. Select unique recipe_ids strictly from the provided eligible recipe index to cover the requested meal slots (breakfast/lunch/dinner/snacks), maximize goal fit, stay within the weekly budget cap (prioritizing low est_plate_kes and solo_basket_kes when Budget Saver or a tight budget is set), and share ingredient_ids across meals to cut grocery waste. Keep savings_summary to 1 concise sentence under 25 words and return only valid JSON.';

      const selectorPrompt = [
        `Select exactly ${slots.length} unique recipe_ids for ${config.householdSize} across ${config.days} days.`,
        `Meal types per day: ${config.mealTypes.join(', ')}`,
        `Primary Goal: ${GOAL_LABELS[config.goal]}`,
        config.secondaryGoal
          ? `Secondary Goal: ${GOAL_LABELS[config.secondaryGoal]}`
          : '',
        `Target Weekly Budget Cap: KES ${budgetTargetKes}`,
        config.pantryInventory.length > 0
          ? `Owned Pantry Catalog IDs (prefer recipes reusing these): ${config.pantryInventory.join(', ')}`
          : '',
        `Eligible Recipes Index (${compactIndex.length} recipes):`,
        JSON.stringify(compactIndex),
        `Return JSON with "recipe_ids" (length ${slots.length}, all unique IDs from the index above) and a concise 1-sentence "savings_summary" naming key shared ingredients.`,
      ]
        .filter(Boolean)
        .join('\n');

      const aiRes = await generateWithFallback<{
        recipe_ids?: unknown;
        savings_summary?: unknown;
      }>(ai, selectorSystem, selectorPrompt, vaultSelectionSchema, 1024);

      if (aiRes && Array.isArray(aiRes.data?.recipe_ids)) {
        const picked: VaultRecipe[] = [];
        const seen = new Set<string>();

        for (const rawId of aiRes.data.recipe_ids) {
          if (typeof rawId !== 'string' || seen.has(rawId)) continue;
          const match = eligibleMap.get(rawId);
          if (match) {
            seen.add(rawId);
            picked.push(match);
            if (picked.length === slots.length) break;
          }
        }

        if (picked.length > 0) {
          let meals = assignRecipesToSlots(
            picked,
            slots,
            eligible,
            config,
            effectiveCatalogMap
          );
          let estimatedBasketKes = estimateConsolidatedBasketKes(
            meals,
            config.householdSize,
            effectiveCatalogMap,
            ownedPantrySet
          );

          const isBudgetFocused =
            config.goal === 'budget_saver' ||
            config.secondaryGoal === 'budget_saver' ||
            config.budgetTier === '1500_2500' ||
            config.budgetTier === '2500_4000';

          if (isBudgetFocused && estimatedBasketKes > budgetTargetKes) {
            const opt = optimizeMenuForBudget(
              meals,
              config,
              eligible,
              effectiveCatalogMap
            );
            if (opt.afterCostKes < estimatedBasketKes) {
              meals = opt.optimizedMeals;
              estimatedBasketKes = opt.afterCostKes;
            }
          }

          const summary =
            typeof aiRes.data.savings_summary === 'string' &&
            aiRes.data.savings_summary.trim()
              ? aiRes.data.savings_summary.trim()
              : buildSavingsSummaryFromMeals(meals);

          await db.recordAnalyticsEvent({
            id: crypto.randomUUID(),
            eventType: 'menu_generated',
            payloadJson: JSON.stringify({
              goal: config.goal,
              secondaryGoal: config.secondaryGoal,
              days: config.days,
              mealsCount: meals.length,
              modelUsed: aiRes.modelUsed,
            }),
          });

          const responsePayload: GeneratedMenuResponse = {
            savings_summary: summary,
            meals,
            model_used: aiRes.modelUsed,
            usedFallback: false,
            hasDynamicFallback: false,
            estimatedBasketKes,
            budgetTargetKes,
            overBudgetKes: Math.max(0, estimatedBasketKes - budgetTargetKes),
          };
          res.json(responsePayload);
          return;
        }
      }

      // Deterministic Local Optimizer on Standard Path
      let meals = pickMealsForSlots(
        eligible,
        slots,
        config,
        effectiveCatalogMap
      );
      let estimatedBasketKes = estimateConsolidatedBasketKes(
        meals,
        config.householdSize,
        effectiveCatalogMap,
        ownedPantrySet
      );

      if (estimatedBasketKes > budgetTargetKes) {
        const opt = optimizeMenuForBudget(
          meals,
          config,
          eligible,
          effectiveCatalogMap
        );
        if (opt.afterCostKes < estimatedBasketKes) {
          meals = opt.optimizedMeals;
          estimatedBasketKes = opt.afterCostKes;
        }
      }

      await db.recordAnalyticsEvent({
        id: crypto.randomUUID(),
        eventType: 'menu_generated',
        payloadJson: JSON.stringify({
          goal: config.goal,
          secondaryGoal: config.secondaryGoal,
          days: config.days,
          mealsCount: meals.length,
          modelUsed: 'vault-local-optimizer',
        }),
      });

      const responsePayload: GeneratedMenuResponse = {
        savings_summary: buildSavingsSummaryFromMeals(meals),
        meals,
        model_used: 'vault-local-optimizer',
        usedFallback: true,
        hasDynamicFallback: false,
        estimatedBasketKes,
        budgetTargetKes,
        overBudgetKes: Math.max(0, estimatedBasketKes - budgetTargetKes),
      };
      res.json(responsePayload);
      return;
    }

    // Hybrid Fallback when eligible curated recipes < requested slots
    const survivingMeals = pickMealsForSlots(
      eligible,
      slots.slice(0, eligible.length),
      config,
      effectiveCatalogMap
    );
    const remainingSlots = slots.slice(survivingMeals.length);
    const neededCount = remainingSlots.length;

    const appliancesList = config.appliances
      .map((a) => APPLIANCE_LABELS[a])
      .join(', ');
    const dietaryList =
      config.dietaryFilters.length > 0
        ? config.dietaryFilters.map((d) => DIETARY_LABELS[d]).join('; ')
        : 'None';

    const survivingIngredients = Array.from(
      new Set(
        survivingMeals.flatMap((m) => m.ingredients.map((i) => i.catalog_id))
      )
    )
      .map((id) => `${id} (${effectiveCatalogMap.get(id)?.name || id})`)
      .join(', ');

    const hybridPrompt = [
      `We already have ${survivingMeals.length} curated meals: ${
        survivingMeals.map((m) => m.title).join(', ') || 'None'
      }.`,
      `Generate ONLY ${neededCount} additional unique Kenyan-friendly dishes for ${config.householdSize} using ONLY these appliances: ${appliancesList}.`,
      `Needed meal types in order: ${remainingSlots
        .map((s) => `Day ${s.day} (${s.mealType})`)
        .join(', ')}.`,
      `Goal: ${GOAL_LABELS[config.goal]}`,
      config.secondaryGoal
        ? `Secondary Goal: ${GOAL_LABELS[config.secondaryGoal]}`
        : '',
      `Strict Dietary Filters: ${dietaryList}`,
      survivingIngredients
        ? `Try to reuse these surviving menu ingredients: ${survivingIngredients}`
        : 'Reuse ingredients across these dynamic dishes to minimize cost.',
      '',
      'Eligible Zucchini Catalog (id: name (cat, unit, price)):',
      formatCompactEligibleCatalog(effectiveCatalog, config.dietaryFilters),
      '',
      `Return exactly ${neededCount} meals in "meals" and a 1-sentence "savings_summary".`,
    ]
      .filter(Boolean)
      .join('\n');

    const dynamicMeals: Meal[] = [];
    let modelUsed = 'vault-hybrid-local';
    let usedFallback = false;

    const hybridAiRes = await generateWithFallback<{
      savings_summary?: unknown;
      meals?: unknown[];
    }>(ai, hybridSystemInstruction, hybridPrompt, hybridDynamicSchema, 4096);

    if (hybridAiRes && Array.isArray(hybridAiRes.data?.meals)) {
      modelUsed = hybridAiRes.modelUsed;
      for (const rawMeal of hybridAiRes.data.meals) {
        if (dynamicMeals.length >= neededCount) break;
        if (!rawMeal || typeof rawMeal !== 'object') continue;
        const targetSlot = remainingSlots[dynamicMeals.length];
        const sanitized = sanitizeDynamicMeal(
          rawMeal as Record<string, unknown>,
          targetSlot.day,
          targetSlot.mealType,
          config,
          effectiveCatalogMap
        );
        if (sanitized) {
          dynamicMeals.push(sanitized);
        }
      }
    }

    if (dynamicMeals.length < neededCount) {
      usedFallback = true;
      const dietaryCompatibleVault = recipes.filter(
        (r) =>
          !eligibleMap.has(r.id) &&
          config.dietaryFilters.every((df) => r.dietary.includes(df))
      );
      const fallbackPool =
        dietaryCompatibleVault.length > 0 ? dietaryCompatibleVault : recipes;
      const missingSlots = remainingSlots.slice(dynamicMeals.length);
      const seedIds = new Set<number>(
        [...survivingMeals, ...dynamicMeals].flatMap((m) =>
          m.ingredients.map((i) => i.catalog_id)
        )
      );
      const adaptedPicked = pickMealsForSlots(
        fallbackPool,
        missingSlots,
        config,
        effectiveCatalogMap,
        new Set(eligible.map((e) => e.id)),
        seedIds
      );
      for (let i = 0; i < adaptedPicked.length; i++) {
        const pickedMeal = adaptedPicked[i];
        const vaultOrigin = recipes.find((r) => r.id === pickedMeal.id);
        const slot = missingSlots[i];
        if (vaultOrigin && slot) {
          dynamicMeals.push(
            adaptVaultRecipeToAppliances(
              vaultOrigin,
              config.appliances,
              slot.day,
              slot.mealType
            )
          );
        } else {
          dynamicMeals.push(pickedMeal);
        }
      }
    }

    const allMeals = [...survivingMeals, ...dynamicMeals];
    const estimatedBasketKes = estimateConsolidatedBasketKes(
      allMeals,
      config.householdSize,
      effectiveCatalogMap,
      ownedPantrySet
    );
    const aiSummary =
      hybridAiRes && typeof hybridAiRes.data?.savings_summary === 'string'
        ? hybridAiRes.data.savings_summary.trim()
        : '';

    await db.recordAnalyticsEvent({
      id: crypto.randomUUID(),
      eventType: 'menu_generated',
      payloadJson: JSON.stringify({
        goal: config.goal,
        secondaryGoal: config.secondaryGoal,
        days: config.days,
        mealsCount: allMeals.length,
        modelUsed,
      }),
    });

    const responsePayload: GeneratedMenuResponse = {
      savings_summary: aiSummary || buildSavingsSummaryFromMeals(allMeals),
      meals: allMeals,
      model_used: modelUsed,
      usedFallback,
      hasDynamicFallback: dynamicMeals.length > 0,
      estimatedBasketKes,
      budgetTargetKes,
      overBudgetKes: Math.max(0, estimatedBasketKes - budgetTargetKes),
    };
    res.json(responsePayload);
  })
  );

  app.post(
    '/api/menu/swap',
    swapLimiter,
    asyncHandler(async (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object.' });
      return;
    }

    const {
      config: rawConfig,
      dayToReplace,
      mealTypeToReplace,
      currentMeals,
    } = req.body as {
      config?: unknown;
      dayToReplace?: unknown;
      mealTypeToReplace?: unknown;
      currentMeals?: unknown;
    };

    const { config, error } = validateAndNormalizeConfig(rawConfig);
    if (!config) {
      res
        .status(400)
        .json({ error: error || 'Invalid meal plan configuration.' });
      return;
    }

    if (
      typeof dayToReplace !== 'number' ||
      !Number.isInteger(dayToReplace) ||
      dayToReplace < 1 ||
      dayToReplace > config.days
    ) {
      res.status(400).json({ error: 'Invalid dayToReplace value.' });
      return;
    }

    const targetMealType: MealType =
      typeof mealTypeToReplace === 'string' &&
      ALLOWED_MEAL_TYPES.has(mealTypeToReplace as MealType)
        ? (mealTypeToReplace as MealType)
        : config.mealTypes[0] || 'dinner';

    const db = await getDb();
    const effectiveCatalog = await getEffectiveCatalog(baseCatalog, db);
    const effectiveCatalogMap = new Map<number, CatalogItem>(
      effectiveCatalog.map((item) => [item.id, item])
    );

    const safeMeals = Array.isArray(currentMeals) ? currentMeals.slice(0, 28) : [];
    const usedRecipeIds = new Set<string>();
    const usedTitles = new Set<string>();
    const keptIngredientIds = new Set<number>();

    for (const m of safeMeals) {
      if (!m || typeof m !== 'object') continue;
      const obj = m as {
        day?: unknown;
        mealType?: unknown;
        id?: unknown;
        title?: unknown;
        ingredients?: unknown;
      };
      if (typeof obj.id === 'string') usedRecipeIds.add(obj.id);
      if (typeof obj.title === 'string')
        usedTitles.add(obj.title.toLowerCase());
      const isReplacedSlot =
        obj.day === dayToReplace &&
        (!obj.mealType || obj.mealType === targetMealType);
      if (!isReplacedSlot && Array.isArray(obj.ingredients)) {
        for (const ing of obj.ingredients) {
          if (ing && typeof ing === 'object') {
            const cid = Number((ing as { catalog_id?: unknown }).catalog_id);
            if (Number.isSafeInteger(cid) && validCatalogIds.has(cid)) {
              keptIngredientIds.add(cid);
            }
          }
        }
      }
    }

    const eligible = recipes.filter(
      (r) =>
        r.appliances.every((appId) => config.appliances.includes(appId)) &&
        config.dietaryFilters.every((df) => r.dietary.includes(df))
    );

    const unusedEligible = eligible.filter(
      (r) => !usedRecipeIds.has(r.id) && !usedTitles.has(r.title.toLowerCase())
    );

    if (unusedEligible.length > 0) {
      const [bestMeal] = pickMealsForSlots(
        unusedEligible,
        [{ day: dayToReplace, mealType: targetMealType }],
        config,
        effectiveCatalogMap,
        usedRecipeIds,
        keptIngredientIds
      );
      if (bestMeal) {
        res.json({
          meal: bestMeal,
          model_used: 'vault-swap-optimizer',
          usedFallback: false,
        });
        return;
      }
    }

    const ai = getAiClient();
    const appliancesList = config.appliances
      .map((a) => APPLIANCE_LABELS[a])
      .join(', ');
    const dietaryList =
      config.dietaryFilters.length > 0
        ? config.dietaryFilters.map((d) => DIETARY_LABELS[d]).join('; ')
        : 'None';
    const reusableNames = Array.from(keptIngredientIds)
      .slice(0, 20)
      .map((id) => `${id} (${effectiveCatalogMap.get(id)?.name || id})`)
      .join(', ');

    const swapPrompt = [
      `Create 1 unique ${targetMealType} dish for Day ${dayToReplace} (${config.householdSize}) using ONLY: ${appliancesList}.`,
      `Goal: ${GOAL_LABELS[config.goal]}`,
      `Dietary Filters: ${dietaryList}`,
      `Avoid repeating: ${Array.from(usedTitles).join(', ') || 'None'}`,
      `Reuse existing menu ingredients where possible: ${reusableNames || 'None'}`,
      '',
      'Eligible Zucchini Catalog (id: name (cat, unit, price)):',
      formatCompactEligibleCatalog(effectiveCatalog, config.dietaryFilters),
    ].join('\n');

    const aiSwap = await generateWithFallback<{
      meals?: unknown[];
    }>(
      ai,
      hybridSystemInstruction,
      `${swapPrompt}\nReturn JSON with "savings_summary" and "meals" containing 1 dish.`,
      hybridDynamicSchema,
      2048
    );

    if (aiSwap && Array.isArray(aiSwap.data?.meals) && aiSwap.data.meals[0]) {
      const sanitized = sanitizeDynamicMeal(
        aiSwap.data.meals[0] as Record<string, unknown>,
        dayToReplace,
        targetMealType,
        config,
        effectiveCatalogMap
      );
      if (sanitized) {
        res.json({
          meal: sanitized,
          model_used: aiSwap.modelUsed,
          usedFallback: false,
        });
        return;
      }
    }

    const dietaryCompatible = recipes.filter((r) =>
      config.dietaryFilters.every((df) => r.dietary.includes(df))
    );
    const pool = dietaryCompatible.length > 0 ? dietaryCompatible : recipes;
    const candidate =
      pool.find((r) => !usedTitles.has(r.title.toLowerCase())) || pool[0];

    res.json({
      meal: adaptVaultRecipeToAppliances(
        candidate,
        config.appliances,
        dayToReplace,
        targetMealType
      ),
      model_used: 'vault-local-optimizer',
      usedFallback: true,
    });
  })
  );

  app.post(
    '/api/menu/optimize-budget',
    swapLimiter,
    asyncHandler(async (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object.' });
      return;
    }

    const { config: rawConfig, currentMeals } = req.body as {
      config?: unknown;
      currentMeals?: unknown;
    };

    const { config, error } = validateAndNormalizeConfig(rawConfig);
    if (!config) {
      res
        .status(400)
        .json({ error: error || 'Invalid meal plan configuration.' });
      return;
    }

    if (
      !Array.isArray(currentMeals) ||
      currentMeals.length === 0 ||
      currentMeals.length > 28
    ) {
      res
        .status(400)
        .json({ error: 'currentMeals must contain between 1 and 28 meals.' });
      return;
    }

    const sanitizedMeals: Meal[] = [];
    for (const rawMeal of currentMeals) {
      if (!rawMeal || typeof rawMeal !== 'object' || Array.isArray(rawMeal)) {
        res.status(400).json({ error: 'Each meal entry must be an object.' });
        return;
      }
      const m = rawMeal as Partial<Meal>;
      if (
        typeof m.id !== 'string' ||
        typeof m.day !== 'number' ||
        !Number.isInteger(m.day) ||
        !Array.isArray(m.ingredients)
      ) {
        res
          .status(400)
          .json({ error: 'Each meal must include a valid id, day, and ingredients.' });
        return;
      }
      sanitizedMeals.push({
        ...(m as Meal),
        base_servings:
          typeof m.base_servings === 'number' &&
          Number.isFinite(m.base_servings) &&
          m.base_servings > 0
            ? m.base_servings
            : 2,
      });
    }

    const db = await getDb();
    const effectiveCatalog = await getEffectiveCatalog(baseCatalog, db);
    const effectiveCatalogMap = new Map<number, CatalogItem>(
      effectiveCatalog.map((item) => [item.id, item])
    );

    const eligible = recipes.filter(
      (r) =>
        r.appliances.every((appId) => config.appliances.includes(appId)) &&
        config.dietaryFilters.every((df) => r.dietary.includes(df))
    );

    const result = optimizeMenuForBudget(
      sanitizedMeals,
      config,
      eligible,
      effectiveCatalogMap
    );

    res.json({
      meals: result.optimizedMeals,
      beforeCostKes: result.beforeCostKes,
      afterCostKes: result.afterCostKes,
      budgetTargetKes: result.budgetTargetKes,
      swappedCount: result.swappedCount,
      savings_summary: buildSavingsSummaryFromMeals(result.optimizedMeals),
    });
  })
  );

  app.post(
    '/api/referrals/checkout',
    referralLimiter,
    asyncHandler(async (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object.' });
      return;
    }

    const body = req.body as {
      basketTotalKes?: unknown;
      itemsCount?: unknown;
      deliveryZone?: unknown;
      referralCode?: unknown;
      lineItems?: unknown;
    };

    const basketTotalKes = Math.max(0, Math.round(Number(body.basketTotalKes) || 0));
    const itemsCount = Math.max(0, Math.round(Number(body.itemsCount) || 0));
    const deliveryZone: DeliveryZoneId =
      typeof body.deliveryZone === 'string' &&
      ALLOWED_ZONES.has(body.deliveryZone as DeliveryZoneId)
        ? (body.deliveryZone as DeliveryZoneId)
        : 'westlands';

    const providedRef =
      typeof body.referralCode === 'string' ? body.referralCode.trim() : '';
    const referralCode = /^pk_[a-z0-9]{6,24}$/i.test(providedRef)
      ? providedRef
      : `pk_${crypto.randomBytes(6).toString('hex')}`;

    const db = await getDb();
    const effectiveCatalog = await getEffectiveCatalog(baseCatalog, db);
    const effectiveCatalogMap = new Map<number, CatalogItem>(
      effectiveCatalog.map((item) => [item.id, item])
    );

    const linePairs: string[] = [];
    if (Array.isArray(body.lineItems)) {
      for (const li of body.lineItems) {
        if (!li || typeof li !== 'object') continue;
        const id = Number((li as { id?: unknown }).id);
        const qty = Math.min(
          20,
          Math.max(1, Math.trunc(Number((li as { qty?: unknown }).qty) || 1))
        );
        const item = effectiveCatalogMap.get(id);
        if (Number.isSafeInteger(id) && item && item.in_stock !== false) {
          linePairs.push(`${id}:${qty}`);
        }
      }
    }

    const params = new URLSearchParams({
      utm_source: 'pikacart',
      utm_medium: 'meal_planner',
      utm_campaign: 'weekly_basket',
      ref: referralCode,
    });
    const checkoutUrl =
      linePairs.length > 0
        ? `https://zucchini.co.ke/cart/${linePairs.join(',')}?${params.toString()}`
        : '';

    try {
      await db.recordReferralClick({
        id: crypto.randomUUID(),
        referralCode,
        basketTotalKes,
        itemsCount: itemsCount || linePairs.length,
        deliveryZone,
      });
    } catch {
      // Ignore duplicate referral code retries gracefully
    }

    await db.recordAnalyticsEvent({
      id: crypto.randomUUID(),
      eventType: 'zucchini_checkout_clicked',
      payloadJson: JSON.stringify({
        referralCode,
        basketTotalKes,
        itemsCount: itemsCount || linePairs.length,
        deliveryZone,
      }),
    });

    res.json({ referralCode, checkoutUrl });
  })
  );

  app.post(
    '/api/webhooks/zucchini/order',
    asyncHandler(async (req, res) => {
    const secret = process.env.ZUCCHINI_WEBHOOK_SECRET?.trim();
    if (!secret) {
      res.status(503).json({ error: 'Webhook verification is not configured.' });
      return;
    }

    const rawBody =
      (req as express.Request & { rawBody?: string }).rawBody ??
      JSON.stringify(req.body ?? {});
    const sigHeader = req.header('x-zucchini-signature');
    if (!verifyHmacSignature(rawBody, sigHeader, secret)) {
      res.status(401).json({ error: 'Invalid webhook signature.' });
      return;
    }

    const body = (req.body || {}) as {
      referralCode?: unknown;
      orderId?: unknown;
      orderTotalKes?: unknown;
    };
    const referralCode =
      typeof body.referralCode === 'string' ? body.referralCode.trim() : '';
    const orderId =
      typeof body.orderId === 'string' || typeof body.orderId === 'number'
        ? String(body.orderId).trim()
        : '';
    const orderTotalKes = Math.max(0, Number(body.orderTotalKes) || 0);

    if (!referralCode || !orderId) {
      res
        .status(400)
        .json({ error: 'referralCode and orderId are required.' });
      return;
    }

    const db = await getDb();
    const confirmed = await db.confirmReferralOrder(
      referralCode,
      orderId,
      orderTotalKes
    );
    res.json({ ok: true, confirmed });
  })
  );

  app.post(
    '/api/auth/register',
    authLimiter,
    asyncHandler(async (req, res) => {
    const body = (req.body || {}) as {
      name?: unknown;
      email?: unknown;
      password?: unknown;
    };
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const email =
      typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!name || name.length > 80) {
      res.status(400).json({ error: 'Please enter your name.' });
      return;
    }
    if (email.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (password.length < 8 || password.length > 256) {
      res
        .status(400)
        .json({ error: 'Password must be between 8 and 256 characters long.' });
      return;
    }

    const db = await getDb();
    if (await db.findUserByEmail(email)) {
      res
        .status(409)
        .json({ error: 'An account with this email already exists.' });
      return;
    }

    const passwordHash = await hashPassword(password);
    const user = await db.createUser({
      id: crypto.randomUUID(),
      email,
      name,
      passwordHash,
      role: 'customer',
    });
    const token = signAuthToken({
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    });
    res.status(201).json({ user, token });
  })
  );

  app.post(
    '/api/auth/login',
    authLimiter,
    asyncHandler(async (req, res) => {
    const body = (req.body || {}) as { email?: unknown; password?: unknown };
    const email =
      typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!email || !password || email.length > 160 || password.length > 256) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const db = await getDb();
    const existing = await db.findUserByEmail(email);
    if (!existing || !(await verifyPassword(password, existing.passwordHash))) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const user = {
      id: existing.id,
      email: existing.email,
      name: existing.name,
      role: existing.role,
    };
    const token = signAuthToken({
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    });
    res.json({ user, token });
  })
  );

  app.get(
    '/api/user/sync',
    requireAuth,
    asyncHandler(async (req, res) => {
    const authUser = (req as express.Request & { authUser: TokenPayload })
      .authUser;
    const db = await getDb();
    const rows = await db.listUserPlans(authUser.sub);
    const savedFavorites = rows.map((row) => ({
      id: row.id,
      name: row.name,
      savedAt: row.savedAt,
      config: JSON.parse(row.configJson),
      meals: JSON.parse(row.mealsJson),
      savingsSummary: row.savingsSummary,
      cartItems: JSON.parse(row.cartJson),
      manualQtyIds: JSON.parse(row.manualQtyIdsJson),
    }));
    const pantryInventory = await db.getUserPantry(authUser.sub);
    res.json({ savedFavorites, pantryInventory });
  })
  );

  app.put(
    '/api/user/pantry',
    requireAuth,
    asyncHandler(async (req, res) => {
    const authUser = (req as express.Request & { authUser: TokenPayload })
      .authUser;
    const raw = (req.body as { pantryInventory?: unknown })?.pantryInventory;
    if (!Array.isArray(raw)) {
      res.status(400).json({ error: 'pantryInventory must be an array.' });
      return;
    }
    const cleanIds = raw
      .map((v) => Number(v))
      .filter((id) => Number.isSafeInteger(id) && validCatalogIds.has(id));
    const db = await getDb();
    await db.setUserPantry(authUser.sub, cleanIds);
    res.json({ pantryInventory: await db.getUserPantry(authUser.sub) });
  })
  );

  app.post(
    '/api/user/plans',
    requireAuth,
    asyncHandler(async (req, res) => {
    const authUser = (req as express.Request & { authUser: TokenPayload })
      .authUser;
    const body = (req.body || {}) as {
      id?: unknown;
      name?: unknown;
      config?: unknown;
      meals?: unknown;
      savingsSummary?: unknown;
      cartItems?: unknown;
      manualQtyIds?: unknown;
    };

    const rawId = typeof body.id === 'string' ? body.id.trim() : '';
    const id = /^[a-zA-Z0-9_-]{1,80}$/.test(rawId)
      ? rawId
      : crypto.randomUUID();
    const name =
      typeof body.name === 'string' && body.name.trim()
        ? body.name.trim().slice(0, 120)
        : 'Saved Weekly Plan';

    if (
      !Array.isArray(body.meals) ||
      body.meals.length === 0 ||
      body.meals.length > 28
    ) {
      res
        .status(400)
        .json({ error: 'Plan must contain between 1 and 28 meals.' });
      return;
    }

    const configObj =
      body.config && typeof body.config === 'object' && !Array.isArray(body.config)
        ? body.config
        : {};
    const safeCartItems = Array.isArray(body.cartItems)
      ? body.cartItems.slice(0, 150)
      : [];
    const safeManualQtyIds = Array.isArray(body.manualQtyIds)
      ? body.manualQtyIds
          .map((v) => Number(v))
          .filter((v) => Number.isSafeInteger(v))
          .slice(0, 150)
      : [];

    const db = await getDb();
    const saved = await db.saveUserPlan({
      id,
      userId: authUser.sub,
      name,
      configJson: JSON.stringify(configObj),
      mealsJson: JSON.stringify(body.meals),
      savingsSummary:
        typeof body.savingsSummary === 'string'
          ? body.savingsSummary.slice(0, 400)
          : '',
      cartJson: JSON.stringify(safeCartItems),
      manualQtyIdsJson: JSON.stringify(safeManualQtyIds),
    });

    if (!saved) {
      res.status(403).json({
        error: 'You do not have permission to modify this saved plan.',
      });
      return;
    }

    res.status(201).json({ ok: true, id });
  })
  );

  app.delete(
    '/api/user/plans/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
    const authUser = (req as express.Request & { authUser: TokenPayload })
      .authUser;
    const db = await getDb();
    const deleted = await db.deleteUserPlan(authUser.sub, req.params.id);
    res.json({ ok: deleted });
  })
  );

  app.get(
    '/api/admin/status',
    asyncHandler(async (_req, res) => {
    const db = await getDb();
    res.json({ isConfigured: await isAdminPasscodeConfigured(db) });
  })
  );

  app.post(
    '/api/admin/bootstrap',
    authLimiter,
    asyncHandler(async (req, res) => {
    const passcode =
      typeof (req.body as { passcode?: unknown })?.passcode === 'string'
        ? (req.body as { passcode: string }).passcode
        : '';
    if (passcode.length > 256) {
      res
        .status(400)
        .json({ error: 'Admin password must be 256 characters or fewer.' });
      return;
    }
    const db = await getDb();
    const result = await claimFirstRunAdminPasscode(db, passcode);
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Admin bootstrap failed.' });
      return;
    }
    const token = signAuthToken({
      sub: 'admin',
      email: 'admin@pikacart.local',
      name: 'Admin',
      role: 'admin',
    });
    res.status(201).json({ token });
  })
  );

  app.post(
    '/api/admin/login',
    authLimiter,
    asyncHandler(async (req, res) => {
    const passcode =
      typeof (req.body as { passcode?: unknown })?.passcode === 'string'
        ? (req.body as { passcode: string }).passcode
        : '';
    if (!passcode || passcode.length > 256) {
      res.status(401).json({ error: 'Invalid admin passcode.' });
      return;
    }
    const db = await getDb();
    const valid = await verifyAdminPasscode(db, passcode);
    if (!valid) {
      res.status(401).json({ error: 'Invalid admin passcode.' });
      return;
    }
    const token = signAuthToken({
      sub: 'admin',
      email: 'admin@pikacart.local',
      name: 'Admin',
      role: 'admin',
    });
    res.json({ token });
  })
  );

  app.get(
    '/api/admin/overview',
    requireAdminAuth,
    asyncHandler(async (_req, res) => {
    const db = await getDb();
    res.json(await db.getAdminOverview(baseCatalog.length));
  })
  );

  app.post(
    '/api/admin/catalog/sync',
    requireAdminAuth,
    asyncHandler(async (_req, res) => {
    const db = await getDb();
    const syncResult = await syncCatalogFromZucchini(baseCatalog, db);
    res.json(syncResult);
  })
  );

  app.post(
    '/api/admin/settings/posthog',
    requireAdminAuth,
    asyncHandler(async (req, res) => {
    const body = (req.body || {}) as { apiKey?: unknown; apiHost?: unknown };
    const apiKey =
      typeof body.apiKey === 'string' ? body.apiKey.trim().slice(0, 200) : '';
    const apiHost = normalizeHttpsUrl(body.apiHost);
    if (!apiHost) {
      res.status(400).json({
        error: 'PostHog API host must be a valid https:// URL.',
      });
      return;
    }
    const db = await getDb();
    await db.setSetting('posthog_api_key', apiKey);
    await db.setSetting('posthog_api_host', apiHost);
    res.json({ ok: true, apiHost });
  })
  );

  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      console.error('Unhandled API error:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Internal server error.' });
      }
    }
  );

  return { app };
}

async function startServer() {
  const { app } = createApp();

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(currentDir, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`PikaCart server listening on http://0.0.0.0:${port}`);
  });
}

const isEntrypoint =
  Boolean(currentFile) &&
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === currentFile;

if (isEntrypoint) {
  startServer().catch((err) => {
    console.error('Failed to start PikaCart server:', err);
    process.exit(1);
  });
}
