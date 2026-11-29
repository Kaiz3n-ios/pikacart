import type {
  BudgetTier,
  CatalogItem,
  DeliveryZoneId,
  GoalId,
  HouseholdSize,
  Meal,
  MealType,
  VaultRecipe,
} from '../types';

export interface BudgetTierMeta {
  id: BudgetTier;
  label: string;
  shortLabel: string;
  minKes: number;
  maxKes: number;
}

export const BUDGET_TIERS: BudgetTierMeta[] = [
  {
    id: '1500_2500',
    label: 'KES 1,500–2,500',
    shortLabel: '1.5k–2.5k',
    minKes: 1500,
    maxKes: 2500,
  },
  {
    id: '2500_4000',
    label: 'KES 2,500–4,000',
    shortLabel: '2.5k–4k',
    minKes: 2500,
    maxKes: 4000,
  },
  {
    id: '4000_6000',
    label: 'KES 4,000–6,000',
    shortLabel: '4k–6k',
    minKes: 4000,
    maxKes: 6000,
  },
  {
    id: '6000_10000',
    label: 'KES 6,000–10,000',
    shortLabel: '6k–10k',
    minKes: 6000,
    maxKes: 10000,
  },
  {
    id: 'custom',
    label: 'Custom budget',
    shortLabel: 'Custom',
    minKes: 500,
    maxKes: 5000,
  },
];

export function getBudgetTargetKes(
  tier: BudgetTier,
  customBudgetKes?: number
): number {
  if (tier === 'custom') {
    const val = Number(customBudgetKes);
    if (Number.isFinite(val) && val >= 500) {
      return Math.round(val);
    }
    return 5000;
  }
  const found = BUDGET_TIERS.find((t) => t.id === tier);
  return found ? found.maxKes : 6000;
}

export const MEAL_TYPE_OPTIONS: {
  id: MealType;
  label: string;
  description: string;
}[] = [
  {
    id: 'breakfast',
    label: 'Breakfast',
    description: 'Eggs, oats, toasts & quick mornings',
  },
  {
    id: 'lunch',
    label: 'Lunch',
    description: 'Bowls, wraps, salads & midday plates',
  },
  {
    id: 'dinner',
    label: 'Dinner',
    description: 'Stews, grills, curries & hearty mains',
  },
  {
    id: 'snacks',
    label: 'Snacks',
    description: 'Light bites under ~450 kcal',
  },
];

export const MEAL_TYPE_LABELS: Record<MealType, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snacks: 'Snack',
};

// Compatible secondary goal combinations (disallow contradictory pairings)
export const COMPATIBLE_SECONDARY_GOALS: Record<GoalId, GoalId[]> = {
  high_protein: ['budget_saver', 'quick_20min', 'kenyan_comfort'],
  quick_20min: ['budget_saver', 'high_protein', 'plant_forward'],
  kenyan_comfort: ['high_protein', 'budget_saver', 'quick_20min'],
  plant_forward: ['budget_saver', 'quick_20min'],
  budget_saver: ['high_protein', 'quick_20min', 'kenyan_comfort', 'plant_forward'],
};

export interface PantryPresetItem {
  catalogId: number;
  shortLabel: string;
}

// Verified Zucchini catalog IDs for common Nairobi kitchen staples
export const PANTRY_PRESET_ITEMS: PantryPresetItem[] = [
  { catalogId: 37343312085152, shortLabel: 'Sunflower oil' },
  { catalogId: 46919944241312, shortLabel: 'Olive oil' },
  { catalogId: 7419222818877, shortLabel: 'Red onions' },
  { catalogId: 7419219640381, shortLabel: 'Tomatoes' },
  { catalogId: 41433457459360, shortLabel: 'Garlic' },
  { catalogId: 51849485779104, shortLabel: 'Eggs' },
  { catalogId: 44655827124384, shortLabel: 'Black pepper' },
  { catalogId: 43001750257824, shortLabel: 'Paprika' },
  { catalogId: 42993202626720, shortLabel: 'Cumin' },
  { catalogId: 36653145522336, shortLabel: 'Curry powder' },
  { catalogId: 43001819660448, shortLabel: 'Turmeric' },
  { catalogId: 31185969315978, shortLabel: 'Jumbo oats' },
];

export interface DeliveryZoneInfo {
  id: DeliveryZoneId;
  label: string;
  etaWindow: string;
  estimatedFeeKes: number;
  minOrderKes: number;
}

export const NAIROBI_DELIVERY_ZONES: DeliveryZoneInfo[] = [
  {
    id: 'westlands',
    label: 'Westlands / Parklands / Kilimani',
    etaWindow: '2–3 hrs same-day',
    estimatedFeeKes: 250,
    minOrderKes: 1000,
  },
  {
    id: 'kilimani',
    label: 'Kileleshwa / Lavington / Riverside',
    etaWindow: '2–3 hrs same-day',
    estimatedFeeKes: 250,
    minOrderKes: 1000,
  },
  {
    id: 'cbd',
    label: 'Nairobi CBD / Upper Hill / Ngara',
    etaWindow: '2–4 hrs same-day',
    estimatedFeeKes: 300,
    minOrderKes: 1000,
  },
  {
    id: 'karen',
    label: 'Karen / Lang’ata / Ngong Road',
    etaWindow: '3–5 hrs same-day',
    estimatedFeeKes: 400,
    minOrderKes: 1500,
  },
  {
    id: 'runda',
    label: 'Runda / Gigiri / Muthaiga / Rosslyn',
    etaWindow: '3–4 hrs same-day',
    estimatedFeeKes: 350,
    minOrderKes: 1500,
  },
  {
    id: 'other_nairobi',
    label: 'Other Nairobi Metro',
    etaWindow: 'Next-day scheduled',
    estimatedFeeKes: 450,
    minOrderKes: 1500,
  },
];

export function getHouseholdMultiplier(householdSize: HouseholdSize): number {
  if (householdSize === '1 Person') return 1;
  if (householdSize === '3 People') return 3;
  if (householdSize === '4+ Family') return 4;
  return 2;
}

export function classifyRecipeMealTypes(recipe: VaultRecipe): MealType[] {
  const text = `${recipe.title} ${recipe.tagline}`.toLowerCase();
  const types = new Set<MealType>();

  if (
    /\b(oat|oats|pancake|toast|egg|eggs|omelette|scramble|smoothie|parfait|porridge|mandazi|french toast|breakfast|frittata|shakshuka|granola|chia)\b/.test(
      text
    )
  ) {
    types.add('breakfast');
  }

  if (
    /\b(salad|wrap|wraps|sandwich|pita|bowl|soup|lunch|quesadilla|tuna|udon|couscous|burger|toast)\b/.test(
      text
    ) ||
    (recipe.prep_mins <= 25 && !types.has('breakfast'))
  ) {
    types.add('lunch');
  }

  if (
    recipe.calories <= 460 ||
    /\b(snack|bites|smoothie|parfait|hummus|toast|salad|avocado|egg|scramble|skillet)\b/.test(
      text
    )
  ) {
    types.add('snacks');
  }

  if (
    !types.has('breakfast') ||
    recipe.calories >= 450 ||
    /\b(stew|curry|chicken|beef|fish|rice|ugali|matoke|pilau|pasta|lasagna|roast|bake|skillet|stir-fry|mash|ndengu|beans|chili|burger)\b/.test(
      text
    )
  ) {
    types.add('dinner');
  }

  if (types.size === 0) {
    types.add('dinner');
  }

  return Array.from(types);
}

export function estimateRecipeRawCostKes(
  recipe: Pick<VaultRecipe, 'ingredients' | 'base_servings'>,
  householdSize: HouseholdSize,
  catalogLookup: Map<number, CatalogItem>,
  ownedPantryIds: Set<number> = new Set()
): number {
  const people = getHouseholdMultiplier(householdSize);
  const scale = people / (recipe.base_servings || 2);
  let total = 0;

  for (const ing of recipe.ingredients) {
    if (ownedPantryIds.has(ing.catalog_id)) continue;
    const item = catalogLookup.get(ing.catalog_id);
    if (!item) continue;
    // Pro-rated ingredient usage estimate across packs for single-dish scoring
    const rawUnits = Math.max(0.05, ing.qty_base * scale);
    total += item.price * Math.min(2, rawUnits);
  }
  return Math.round(total);
}

export function estimateConsolidatedBasketKes(
  meals: Pick<Meal, 'ingredients' | 'base_servings'>[],
  householdSize: HouseholdSize,
  catalogLookup: Map<number, CatalogItem>,
  ownedPantryIds: Set<number> = new Set()
): number {
  const people = getHouseholdMultiplier(householdSize);
  const qtyById = new Map<number, number>();

  for (const meal of meals) {
    const scale = people / (meal.base_servings || 2);
    for (const ing of meal.ingredients || []) {
      const id = Number(ing.catalog_id);
      if (!catalogLookup.has(id) || ownedPantryIds.has(id)) continue;
      const qtyBase = Number.isFinite(ing.qty_base) && ing.qty_base > 0 ? ing.qty_base : 0.5;
      qtyById.set(id, (qtyById.get(id) || 0) + qtyBase * scale);
    }
  }

  let total = 0;
  for (const [id, rawQty] of qtyById.entries()) {
    const item = catalogLookup.get(id);
    if (!item) continue;
    const packs = Math.min(20, Math.max(1, Math.ceil(Math.round(rawQty * 10000) / 10000)));
    total += item.price * packs;
  }
  return Math.round(total);
}

export function getShortIngredientLabel(name: string): string {
  return String(name || '')
    .split(' - ')[0]
    .split('(')[0]
    .replace(/\s+\d+(?:\.\d+)?\s*(?:kg|g|ml|l|pcs|pieces|pack)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildSharedSavingsSummary(
  meals: Pick<Meal, 'ingredients'>[],
  catalogLookup: Map<number, CatalogItem>
): string {
  const usageCounts = new Map<number, number>();
  for (const meal of meals) {
    const seen = new Set<number>();
    for (const ing of meal.ingredients || []) {
      const id = Number(ing.catalog_id);
      if (catalogLookup.has(id) && !seen.has(id)) {
        seen.add(id);
        usageCounts.set(id, (usageCounts.get(id) || 0) + 1);
      }
    }
  }

  const sharedNames = Array.from(usageCounts.entries())
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([id]) => getShortIngredientLabel(catalogLookup.get(id)?.name || ''))
    .filter(Boolean);

  if (sharedNames.length >= 2) {
    return `Shared-ingredient plan: your menu reuses ${sharedNames.join(', ')} across multiple meals to cut cost and waste.`;
  }
  return `Your ${meals.length}-meal menu reuses core Zucchini pantry staples and fresh produce across the week.`;
}

export function sanitizeSavingsSummary(
  rawSummary: unknown,
  meals: Pick<Meal, 'ingredients'>[],
  catalogLookup: Map<number, CatalogItem>
): string {
  const trimmed = typeof rawSummary === 'string' ? rawSummary.trim() : '';
  if (!trimmed) {
    return buildSharedSavingsSummary(meals, catalogLookup);
  }

  const resolved = trimmed.replace(
    /(\s*)(?:ingredients?|items?|skus?|catalog(?:\s*ids?)?|#)?\s*\b(\d{7,18})\b/gi,
    (fullMatch, leadingSpace: string, rawDigits: string) => {
      const item = catalogLookup.get(Number(rawDigits));
      if (!item) return fullMatch;
      const label = getShortIngredientLabel(item.name);
      if (!label) return fullMatch;
      return `${leadingSpace || ''}${label}`;
    }
  ).replace(/\s{2,}/g, ' ').trim();

  if (!resolved || /\b\d{7,18}\b/.test(resolved)) {
    return buildSharedSavingsSummary(meals, catalogLookup);
  }
  return resolved;
}

