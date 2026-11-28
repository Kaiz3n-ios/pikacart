import type {
  ApplianceId,
  CatalogItem,
  GoalId,
  Meal,
  MealType,
  UserConfig,
  VaultRecipe,
} from '../src/types.ts';
import {
  classifyRecipeMealTypes,
  estimateConsolidatedBasketKes,
  estimateRecipeRawCostKes,
  getBudgetTargetKes,
} from '../src/utils/plannerShared.ts';

export function vaultRecipeToMeal(
  recipe: VaultRecipe,
  day: number,
  mealType: MealType = 'dinner'
): Meal {
  return {
    day,
    mealType,
    id: recipe.id,
    title: recipe.title,
    tagline: recipe.tagline,
    prep_mins: recipe.prep_mins,
    protein_g: recipe.protein_g,
    calories: recipe.calories,
    base_servings: recipe.base_servings || 2,
    appliances: recipe.appliances,
    photo: recipe.photo,
    is_dynamic_fallback: false,
    ingredients: recipe.ingredients,
    steps: recipe.steps,
  };
}

export function buildMenuSlots(
  days: 3 | 5 | 7,
  mealTypes: MealType[]
): Array<{ day: number; mealType: MealType }> {
  const ordered: MealType[] = ['breakfast', 'lunch', 'dinner', 'snacks'];
  const activeTypes = ordered.filter((t) => mealTypes.includes(t));
  const safeTypes: MealType[] = activeTypes.length > 0 ? activeTypes : ['dinner'];

  const slots: Array<{ day: number; mealType: MealType }> = [];
  for (let day = 1; day <= days; day++) {
    for (const mealType of safeTypes) {
      slots.push({ day, mealType });
    }
  }
  return slots;
}

function isTightBudgetConfig(
  config: UserConfig,
  preferLowestCost = false
): boolean {
  const budgetTargetKes = getBudgetTargetKes(
    config.budgetTier,
    config.customBudgetKes
  );
  return (
    preferLowestCost ||
    config.goal === 'budget_saver' ||
    config.secondaryGoal === 'budget_saver' ||
    config.budgetTier === '1500_2500' ||
    config.budgetTier === '2500_4000' ||
    budgetTargetKes <= 4000
  );
}

export function scoreCandidateRecipe(
  candidate: VaultRecipe,
  config: UserConfig,
  targetMealType: MealType,
  usedIngredientIds: Set<number>,
  catalogMap: Map<number, CatalogItem>,
  ownedPantrySet: Set<number>,
  preferLowestCost = false
): number {
  const recipeTypes = classifyRecipeMealTypes(candidate);
  const mealTypeBonus = recipeTypes.includes(targetMealType) ? 18 : 0;

  const primaryGoalBonus = candidate.goals.includes(config.goal) ? 12 : 0;
  const secondaryGoalBonus =
    config.secondaryGoal && candidate.goals.includes(config.secondaryGoal)
      ? 7
      : 0;

  let sharedCount = 0;
  let incrementalPackCostKes = 0;
  for (const ing of candidate.ingredients) {
    if (usedIngredientIds.has(ing.catalog_id) || ownedPantrySet.has(ing.catalog_id)) {
      sharedCount += ing.is_pantry ? 1 : 2;
    } else {
      const item = catalogMap.get(ing.catalog_id);
      if (item) {
        incrementalPackCostKes += item.price;
      }
    }
  }

  const proteinBonus =
    config.goal === 'high_protein' || config.secondaryGoal === 'high_protein'
      ? Math.min(8, Math.round(candidate.protein_g / 6))
      : 0;
  const speedBonus =
    (config.goal === 'quick_20min' || config.secondaryGoal === 'quick_20min') &&
    candidate.prep_mins <= 20
      ? 6
      : 0;

  const isTightBudget = isTightBudgetConfig(config, preferLowestCost);

  let costPenalty = 0;
  if (isTightBudget) {
    const estCost = estimateRecipeRawCostKes(
      candidate,
      config.householdSize,
      catalogMap,
      ownedPantrySet
    );
    const strictFactor =
      config.goal === 'budget_saver' || preferLowestCost ? 1.25 : 1;
    costPenalty = Math.round(
      (estCost / 35 + incrementalPackCostKes / 55) * strictFactor
    );
  }

  const sharedMultiplier = isTightBudget ? 3 : 2;

  return (
    mealTypeBonus +
    primaryGoalBonus +
    secondaryGoalBonus +
    sharedCount * sharedMultiplier +
    proteinBonus +
    speedBonus -
    costPenalty
  );
}

function pickGreedyForSlots(
  eligiblePool: VaultRecipe[],
  slots: Array<{ day: number; mealType: MealType }>,
  config: UserConfig,
  catalogMap: Map<number, CatalogItem>,
  alreadySelectedIds: Set<string>,
  seedIngredientIds: Set<number>,
  preferLowestCost: boolean,
  forcedFirstRecipe?: VaultRecipe
): Meal[] {
  const ownedPantrySet = new Set<number>(config.pantryInventory || []);
  const usedIds = new Set<string>(alreadySelectedIds);
  const usedIngIds = new Set<number>(seedIngredientIds);
  const pickedMeals: Meal[] = [];

  for (let slotIdx = 0; slotIdx < slots.length; slotIdx++) {
    const slot = slots[slotIdx];
    let best: VaultRecipe | null = null;

    if (slotIdx === 0 && forcedFirstRecipe && !usedIds.has(forcedFirstRecipe.id)) {
      best = forcedFirstRecipe;
    } else {
      const slotCandidates = eligiblePool.filter(
        (r) =>
          !usedIds.has(r.id) &&
          classifyRecipeMealTypes(r).includes(slot.mealType)
      );
      const pool =
        slotCandidates.length > 0
          ? slotCandidates
          : eligiblePool.filter((r) => !usedIds.has(r.id));

      let bestScore = -Infinity;
      for (const candidate of pool) {
        const score = scoreCandidateRecipe(
          candidate,
          config,
          slot.mealType,
          usedIngIds,
          catalogMap,
          ownedPantrySet,
          preferLowestCost
        );
        if (score > bestScore) {
          bestScore = score;
          best = candidate;
        }
      }
    }

    if (!best && eligiblePool.length > 0) {
      best = eligiblePool[pickedMeals.length % eligiblePool.length];
    }

    if (!best) break;

    pickedMeals.push(vaultRecipeToMeal(best, slot.day, slot.mealType));
    usedIds.add(best.id);
    for (const ing of best.ingredients) {
      usedIngIds.add(ing.catalog_id);
    }
  }

  return pickedMeals;
}

export function pickMealsForSlots(
  eligiblePool: VaultRecipe[],
  slots: Array<{ day: number; mealType: MealType }>,
  config: UserConfig,
  catalogMap: Map<number, CatalogItem>,
  alreadySelectedIds: Set<string> = new Set(),
  seedIngredientIds: Set<number> = new Set(),
  preferLowestCost = false
): Meal[] {
  const isTightBudget = isTightBudgetConfig(config, preferLowestCost);

  if (!isTightBudget || alreadySelectedIds.size > 0 || slots.length <= 1 || eligiblePool.length === 0) {
    return pickGreedyForSlots(
      eligiblePool,
      slots,
      config,
      catalogMap,
      alreadySelectedIds,
      seedIngredientIds,
      preferLowestCost
    );
  }

  // Multi-start over cheapest starter recipes for slot 0 so an initial pick never locks in costly packs
  const ownedPantrySet = new Set<number>(config.pantryInventory || []);
  const firstSlotType = slots[0].mealType;
  const firstSlotPool = eligiblePool.filter((r) =>
    classifyRecipeMealTypes(r).includes(firstSlotType)
  );
  const starterPool = (firstSlotPool.length > 0 ? firstSlotPool : eligiblePool)
    .slice()
    .sort((a, b) => {
      const aBasket = estimateConsolidatedBasketKes([a], config.householdSize, catalogMap, ownedPantrySet);
      const bBasket = estimateConsolidatedBasketKes([b], config.householdSize, catalogMap, ownedPantrySet);
      return aBasket - bBasket;
    })
    .slice(0, 12);

  let bestPlan = pickGreedyForSlots(
    eligiblePool,
    slots,
    config,
    catalogMap,
    alreadySelectedIds,
    seedIngredientIds,
    true
  );
  let bestBasket = estimateConsolidatedBasketKes(
    bestPlan,
    config.householdSize,
    catalogMap,
    ownedPantrySet
  );

  for (const starter of starterPool) {
    const plan = pickGreedyForSlots(
      eligiblePool,
      slots,
      config,
      catalogMap,
      alreadySelectedIds,
      seedIngredientIds,
      true,
      starter
    );
    const basket = estimateConsolidatedBasketKes(
      plan,
      config.householdSize,
      catalogMap,
      ownedPantrySet
    );
    if (basket < bestBasket) {
      bestBasket = basket;
      bestPlan = plan;
    }
  }

  return bestPlan;
}

export function optimizeMenuForBudget(
  currentMeals: Meal[],
  config: UserConfig,
  eligibleRecipes: VaultRecipe[],
  catalogMap: Map<number, CatalogItem>
): {
  optimizedMeals: Meal[];
  beforeCostKes: number;
  afterCostKes: number;
  budgetTargetKes: number;
  swappedCount: number;
} {
  const ownedPantrySet = new Set<number>(config.pantryInventory || []);
  const budgetTargetKes = getBudgetTargetKes(
    config.budgetTier,
    config.customBudgetKes
  );
  const beforeCostKes = estimateConsolidatedBasketKes(
    currentMeals,
    config.householdSize,
    catalogMap,
    ownedPantrySet
  );

  let workingMeals = [...currentMeals];
  let currentCost = beforeCostKes;
  let swappedCount = 0;

  if (currentCost <= budgetTargetKes || eligibleRecipes.length === 0) {
    return {
      optimizedMeals: workingMeals,
      beforeCostKes,
      afterCostKes: currentCost,
      budgetTargetKes,
      swappedCount: 0,
    };
  }

  const usedIds = new Set(workingMeals.map((m) => m.id));

  // Iteratively swap the meal slot that yields the greatest consolidated basket drop
  for (let pass = 0; pass < workingMeals.length * 2; pass++) {
    if (currentCost <= budgetTargetKes) break;

    let bestSwapIdx = -1;
    let bestReplacement: Meal | null = null;
    let bestNewCost = currentCost;

    for (let idx = 0; idx < workingMeals.length; idx++) {
      const targetMeal = workingMeals[idx];
      const targetMealType: MealType = targetMeal.mealType || 'dinner';

      const unusedEligible = eligibleRecipes.filter((r) => !usedIds.has(r.id));
      const matchingMealType = unusedEligible.filter((r) =>
        classifyRecipeMealTypes(r).includes(targetMealType)
      );
      const candidates = matchingMealType.length > 0 ? matchingMealType : unusedEligible;

      for (const candidate of candidates) {
        const replaced = vaultRecipeToMeal(
          candidate,
          targetMeal.day,
          targetMealType
        );
        const testMeals = workingMeals.map((m, mIdx) =>
          mIdx === idx ? replaced : m
        );
        const testCost = estimateConsolidatedBasketKes(
          testMeals,
          config.householdSize,
          catalogMap,
          ownedPantrySet
        );
        if (testCost < bestNewCost) {
          bestNewCost = testCost;
          bestReplacement = replaced;
          bestSwapIdx = idx;
        }
      }
    }

    if (bestSwapIdx === -1 || !bestReplacement || bestNewCost >= currentCost) {
      break;
    }

    usedIds.delete(workingMeals[bestSwapIdx].id);
    usedIds.add(bestReplacement.id);
    workingMeals = workingMeals.map((m, mIdx) =>
      mIdx === bestSwapIdx ? bestReplacement! : m
    );
    currentCost = bestNewCost;
    swappedCount++;
  }

  return {
    optimizedMeals: workingMeals,
    beforeCostKes,
    afterCostKes: currentCost,
    budgetTargetKes,
    swappedCount,
  };
}

export function getApplianceFallbackLabel(appliances: ApplianceId[]): string {
  return appliances.length > 0 ? appliances[0] : 'stove';
}
