/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import { Download, Moon, Sun, User, WifiOff } from 'lucide-react';
import { PikaCartLogo } from './components/Logo';
import { ConfiguratorView } from './components/ConfiguratorView';
import { MenuView } from './components/MenuView';
import { CartView } from './components/CartView';
import { CheckoutView } from './components/CheckoutView';
import { AdminDashboardView } from './components/AdminDashboardView';
import { AccountModal } from './components/AccountModal';
import { LegalModal } from './components/LegalModal';
import {
  initPostHog,
  captureEvent,
  identifyUser,
  resetIdentity,
  registerSuperProperties,
} from './utils/posthogHelper';
import { useOnlineStatus, usePWAInstall } from './hooks/usePWAInstall';
import {
  COMPATIBLE_SECONDARY_GOALS,
  getBudgetTargetKes,
} from './utils/plannerShared';
import type {
  ApplianceId,
  AuthUser,
  CartItem,
  CatalogItem,
  DaysCount,
  DeliveryZoneId,
  DietaryFilter,
  GeneratedMenuResponse,
  GoalId,
  HouseholdSize,
  Meal,
  MealType,
  SavedWeeklyFavorite,
  SwapMealResponse,
  UserConfig,
} from './types';
import {
  buildCartFromMenu,
  buildShopifyCartUrl,
  CATALOG,
  CATALOG_MAP,
  CATEGORY_ORDER,
  clampPackQty,
  computeSavingsSummary,
  GOAL_LABELS,
  isPantryStapleItem,
  RECIPE_MAP,
} from './utils/catalogHelper';

type AppView = 'config' | 'menu' | 'cart' | 'checkout';
type ThemeMode = 'dark' | 'light';

const APP_STATE_STORAGE_KEY = 'pikacart_v2_state';
const FAVORITES_STORAGE_KEY = 'pikacart_v2_favorites';
const THEME_STORAGE_KEY = 'pikacart_v2_theme';

const VALID_GOALS = new Set<GoalId>([
  'high_protein',
  'quick_20min',
  'kenyan_comfort',
  'plant_forward',
  'budget_saver',
]);

const VALID_HOUSEHOLDS = new Set<HouseholdSize>([
  '1 Person',
  '2 People',
  '3 People',
  '4+ Family',
]);

const VALID_DAYS = new Set<DaysCount>([3, 5, 7]);

const VALID_DIETARY = new Set<DietaryFilter>([
  'vegetarian',
  'dairy_free',
  'gluten_free',
  'high_calorie',
]);

const VALID_APPLIANCES = new Set<ApplianceId>([
  'stove',
  'air_fryer',
  'oven',
  'blender',
  'microwave',
  'pressure_cooker',
]);

const VALID_MEAL_TYPES = new Set<MealType>([
  'breakfast',
  'lunch',
  'dinner',
  'snacks',
]);

const DEFAULT_CONFIG: UserConfig = {
  goal: 'kenyan_comfort',
  secondaryGoal: undefined,
  householdSize: '2 People',
  days: 3,
  dietaryFilters: [],
  appliances: ['stove'],
  budgetTier: '4000_6000',
  mealTypes: ['dinner'],
  pantryInventory: [],
};

interface PersistedState {
  view: AppView;
  config: UserConfig;
  meals: Meal[];
  savingsSummary: string;
  usedFallback: boolean;
  cartItems: CartItem[];
  ownedPantryIds: number[];
  manualQtyIds: number[];
}

function loadTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return saved === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function sanitizeConfig(raw: unknown): UserConfig {
  if (!raw || typeof raw !== 'object') return DEFAULT_CONFIG;
  const obj = raw as Partial<UserConfig>;
  const goal =
    typeof obj.goal === 'string' && VALID_GOALS.has(obj.goal as GoalId)
      ? (obj.goal as GoalId)
      : DEFAULT_CONFIG.goal;

  const allowedSecondary = COMPATIBLE_SECONDARY_GOALS[goal] || [];
  const secondaryGoal =
    typeof obj.secondaryGoal === 'string' &&
    allowedSecondary.includes(obj.secondaryGoal as GoalId)
      ? (obj.secondaryGoal as GoalId)
      : undefined;

  const householdSize =
    typeof obj.householdSize === 'string' &&
    VALID_HOUSEHOLDS.has(obj.householdSize as HouseholdSize)
      ? (obj.householdSize as HouseholdSize)
      : DEFAULT_CONFIG.householdSize;
  const days =
    typeof obj.days === 'number' && VALID_DAYS.has(obj.days as DaysCount)
      ? (obj.days as DaysCount)
      : DEFAULT_CONFIG.days;
  const dietaryFilters = Array.isArray(obj.dietaryFilters)
    ? obj.dietaryFilters.filter(
        (d): d is DietaryFilter =>
          typeof d === 'string' && VALID_DIETARY.has(d as DietaryFilter)
      )
    : [];
  const appliances = Array.isArray(obj.appliances)
    ? obj.appliances.filter(
        (a): a is ApplianceId =>
          typeof a === 'string' && VALID_APPLIANCES.has(a as ApplianceId)
      )
    : [];
  const budgetTier =
    typeof obj.budgetTier === 'string' &&
    ['1500_2500', '2500_4000', '4000_6000', '6000_10000', 'custom'].includes(
      obj.budgetTier
    )
      ? obj.budgetTier
      : '4000_6000';
  const customBudgetKes =
    typeof obj.customBudgetKes === 'number' && obj.customBudgetKes > 0
      ? obj.customBudgetKes
      : undefined;
  const mealTypes = Array.isArray(obj.mealTypes)
    ? obj.mealTypes.filter(
        (m): m is MealType =>
          typeof m === 'string' && VALID_MEAL_TYPES.has(m as MealType)
      )
    : ['dinner'];
  const pantryInventory = Array.isArray(obj.pantryInventory)
    ? Array.from(
        new Set(
          obj.pantryInventory.filter((id): id is number => Number.isSafeInteger(id))
        )
      )
    : [];

  return {
    goal,
    secondaryGoal,
    householdSize,
    days,
    dietaryFilters,
    appliances: appliances.length > 0 ? appliances : ['stove'],
    budgetTier: budgetTier as UserConfig['budgetTier'],
    customBudgetKes,
    mealTypes: (mealTypes.length > 0 ? mealTypes : ['dinner']) as MealType[],
    pantryInventory,
  };
}

function validateAndHydrateMeals(rawMeals: unknown): Meal[] {
  if (!Array.isArray(rawMeals)) return [];
  const hydrated: Meal[] = [];

  for (let i = 0; i < rawMeals.length; i++) {
    const m = rawMeals[i];
    if (!m || typeof m !== 'object') continue;
    const obj = m as Partial<Meal>;
    const mealType =
      typeof obj.mealType === 'string' &&
      VALID_MEAL_TYPES.has(obj.mealType as MealType)
        ? (obj.mealType as MealType)
        : undefined;

    if (obj.is_dynamic_fallback) {
      const validIngredients = Array.isArray(obj.ingredients)
        ? obj.ingredients.filter(
            (ing) =>
              ing &&
              Number.isSafeInteger(Number(ing.catalog_id)) &&
              CATALOG_MAP.has(Number(ing.catalog_id))
          )
        : [];
      if (validIngredients.length === 0 || typeof obj.title !== 'string') continue;

      hydrated.push({
        day: typeof obj.day === 'number' && obj.day > 0 ? obj.day : hydrated.length + 1,
        mealType,
        id: typeof obj.id === 'string' ? obj.id : `dynamic-${hydrated.length + 1}`,
        title: obj.title,
        tagline: typeof obj.tagline === 'string' ? obj.tagline : '',
        prep_mins: Number(obj.prep_mins) || 20,
        protein_g: Number(obj.protein_g) || 24,
        calories: Number(obj.calories) || 520,
        base_servings: Number(obj.base_servings) || 2,
        appliances: Array.isArray(obj.appliances) ? obj.appliances : ['stove'],
        photo: '',
        is_dynamic_fallback: true,
        ingredients: validIngredients,
        steps: Array.isArray(obj.steps) ? obj.steps.map(String) : [],
      });
      continue;
    }

    if (typeof obj.id === 'string' && RECIPE_MAP.has(obj.id)) {
      const vaultRecipe = RECIPE_MAP.get(obj.id)!;
      hydrated.push({
        day: typeof obj.day === 'number' && obj.day > 0 ? obj.day : hydrated.length + 1,
        mealType,
        id: vaultRecipe.id,
        title: vaultRecipe.title,
        tagline: vaultRecipe.tagline,
        prep_mins: vaultRecipe.prep_mins,
        protein_g: vaultRecipe.protein_g,
        calories: vaultRecipe.calories,
        base_servings: vaultRecipe.base_servings || 2,
        appliances: vaultRecipe.appliances,
        photo: vaultRecipe.photo,
        is_dynamic_fallback: false,
        ingredients: vaultRecipe.ingredients,
        steps: vaultRecipe.steps,
      });
    }
  }

  return hydrated;
}

function hydrateCartItems(rawCart: unknown): CartItem[] {
  if (!Array.isArray(rawCart)) return [];
  const items: CartItem[] = [];
  for (const raw of rawCart) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Partial<CartItem>;
    const id = Number(item.id);
    const live = CATALOG_MAP.get(id);
    if (!live) continue;
    items.push({
      ...live,
      qty: clampPackQty(item.qty),
      included: typeof item.included === 'boolean' ? item.included : true,
      usedInDays: Array.isArray(item.usedInDays) ? item.usedInDays : [],
      isPantryStaple: Boolean(item.isPantryStaple) || isPantryStapleItem(live),
      isExtra: Boolean(item.isExtra),
    });
  }
  return items;
}

function loadFavorites(): SavedWeeklyFavorite[] {
  try {
    const raw = localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const clean: SavedWeeklyFavorite[] = [];
    for (const f of parsed) {
      if (!f || typeof f !== 'object' || typeof f.id !== 'string') continue;
      const validMeals = validateAndHydrateMeals(f.meals);
      if (validMeals.length === 0) continue;
      const validCart = hydrateCartItems(f.cartItems);
      clean.push({
        id: f.id,
        name: typeof f.name === 'string' ? f.name : 'Saved Weekly Plan',
        savedAt: typeof f.savedAt === 'string' ? f.savedAt : new Date().toISOString(),
        config: sanitizeConfig(f.config),
        meals: validMeals,
        savingsSummary:
          typeof f.savingsSummary === 'string'
            ? f.savingsSummary
            : computeSavingsSummary(validMeals),
        cartItems: validCart,
        manualQtyIds: Array.isArray(f.manualQtyIds)
          ? f.manualQtyIds.filter((id: unknown): id is number => Number.isSafeInteger(id))
          : [],
      });
    }
    return clean;
  } catch {
    return [];
  }
}

function getMenuSignature(meals: Meal[], config: UserConfig): string {
  return `${config.goal}|${config.secondaryGoal || ''}|${config.householdSize}|${config.days}|${meals
    .map((m) => `${m.day}:${m.mealType || 'dinner'}:${m.id}`)
    .join('|')}`;
}

function loadPersistedState(): PersistedState {
  try {
    const raw = localStorage.getItem(APP_STATE_STORAGE_KEY);
    if (!raw) {
      return {
        view: 'config',
        config: DEFAULT_CONFIG,
        meals: [],
        savingsSummary: '',
        usedFallback: false,
        cartItems: [],
        ownedPantryIds: [],
        manualQtyIds: [],
      };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    const config = sanitizeConfig(parsed.config);
    const meals = validateAndHydrateMeals(parsed.meals);
    const rawOwned = Array.isArray(parsed.ownedPantryIds)
      ? parsed.ownedPantryIds.filter((id) => Number.isSafeInteger(id))
      : [];
    const ownedPantryIds = Array.from(
      new Set([...rawOwned, ...config.pantryInventory])
    );
    const manualQtyIds = Array.isArray(parsed.manualQtyIds)
      ? parsed.manualQtyIds.filter((id) => Number.isSafeInteger(id))
      : [];
    const cartItems = meals.length > 0 ? hydrateCartItems(parsed.cartItems) : [];
    const restoredView: AppView =
      parsed.view && parsed.view !== 'config' && meals.length > 0
        ? parsed.view
        : 'config';

    return {
      view: restoredView,
      config,
      meals,
      savingsSummary:
        typeof parsed.savingsSummary === 'string' ? parsed.savingsSummary : '',
      usedFallback: Boolean(parsed.usedFallback),
      cartItems:
        cartItems.length > 0
          ? cartItems
          : meals.length > 0
            ? buildCartFromMenu(
                meals,
                config.householdSize,
                undefined,
                new Set(ownedPantryIds),
                new Set(manualQtyIds)
              )
            : [],
      ownedPantryIds,
      manualQtyIds,
    };
  } catch {
    return {
      view: 'config',
      config: DEFAULT_CONFIG,
      meals: [],
      savingsSummary: '',
      usedFallback: false,
      cartItems: [],
      ownedPantryIds: [],
      manualQtyIds: [],
    };
  }
}

export default function App() {
  const [initial] = useState<PersistedState>(loadPersistedState);

  const [theme, setTheme] = useState<ThemeMode>(loadTheme);
  const [view, setView] = useState<AppView>(initial.view);
  const [config, setConfig] = useState<UserConfig>(initial.config);
  const [meals, setMeals] = useState<Meal[]>(initial.meals);
  const [savingsSummary, setSavingsSummary] = useState<string>(
    initial.savingsSummary
  );
  const [usedFallback, setUsedFallback] = useState<boolean>(
    initial.usedFallback
  );
  const [cartItems, setCartItems] = useState<CartItem[]>(initial.cartItems);
  const [ownedPantryIds, setOwnedPantryIds] = useState<number[]>(
    initial.ownedPantryIds
  );
  const [manualQtyIds, setManualQtyIds] = useState<number[]>(
    initial.manualQtyIds
  );
  const [savedFavorites, setSavedFavorites] = useState<SavedWeeklyFavorite[]>(
    loadFavorites
  );

  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isOptimizingBudget, setIsOptimizingBudget] = useState<boolean>(false);
  const [swappingSlot, setSwappingSlot] = useState<{
    day: number;
    mealType?: MealType;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [swapError, setSwapError] = useState<string | null>(null);

  // Kept strictly in React state (never persisted to browser storage)
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authToken, setAuthToken] = useState<string>('');
  const [accountOpen, setAccountOpen] = useState<boolean>(false);
  const [legalOpen, setLegalOpen] = useState<boolean>(false);
  const [adminOpen, setAdminOpen] = useState<boolean>(false);
  const [iosInstallHint, setIosInstallHint] = useState<boolean>(false);

  const isOnline = useOnlineStatus();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  const refreshLiveCatalog = useCallback(async () => {
    try {
      const res = await fetch('/api/catalog');
      if (!res.ok) return;
      const data = (await res.json()) as { items?: CatalogItem[] };
      if (!Array.isArray(data.items) || data.items.length === 0) return;

      CATALOG.splice(0, CATALOG.length, ...data.items);
      CATALOG_MAP.clear();
      for (const item of data.items) {
        CATALOG_MAP.set(item.id, item);
      }

      setCartItems((prev) =>
        prev.map((ci) => {
          const updated = CATALOG_MAP.get(ci.id);
          return updated
            ? {
                ...ci,
                price: updated.price,
                in_stock: updated.in_stock,
                synced_at: updated.synced_at,
                name: updated.name,
                unit: updated.unit,
                img: updated.img,
              }
            : ci;
        })
      );
    } catch {
      // Offline or unavailable: keep local bundled catalog
    }
  }, []);

  useEffect(() => {
    void initPostHog();
    void refreshLiveCatalog();

    const params = new URLSearchParams(window.location.search);
    if (params.get('admin') === 'true') {
      setAdminOpen(true);
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setAdminOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [refreshLiveCatalog]);

  useEffect(() => {
    document.documentElement.classList.toggle('theme-light', theme === 'light');
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage quota errors
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(
        FAVORITES_STORAGE_KEY,
        JSON.stringify(savedFavorites)
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [savedFavorites]);

  useEffect(() => {
    try {
      const payload: PersistedState = {
        view,
        config,
        meals,
        savingsSummary,
        usedFallback,
        cartItems,
        ownedPantryIds,
        manualQtyIds,
      };
      localStorage.setItem(APP_STATE_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [
    view,
    config,
    meals,
    savingsSummary,
    usedFallback,
    cartItems,
    ownedPantryIds,
    manualQtyIds,
  ]);

  const syncPantryToServer = useCallback(
    async (pantryIds: number[]) => {
      if (!authToken) return;
      try {
        await fetch('/api/user/pantry', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({ pantryInventory: pantryIds }),
        });
      } catch {
        // Ignore transient offline sync error
      }
    },
    [authToken]
  );

  useEffect(() => {
    registerSuperProperties({
      primary_goal: config.goal,
      secondary_goal: config.secondaryGoal || null,
      household_size: config.householdSize,
      days: config.days,
      budget_tier: config.budgetTier,
    });
  }, [
    config.goal,
    config.secondaryGoal,
    config.householdSize,
    config.days,
    config.budgetTier,
  ]);

  const handleConfigChange = (nextConfig: UserConfig) => {
    const prevSet = new Set(config.pantryInventory);
    const nextSet = new Set(nextConfig.pantryInventory);
    const pantryChanged =
      prevSet.size !== nextSet.size ||
      nextConfig.pantryInventory.some((id) => !prevSet.has(id));

    let changedField = 'preferences';
    if (nextConfig.goal !== config.goal) changedField = 'goal';
    else if (nextConfig.secondaryGoal !== config.secondaryGoal)
      changedField = 'secondary_goal';
    else if (nextConfig.householdSize !== config.householdSize)
      changedField = 'household_size';
    else if (nextConfig.days !== config.days) changedField = 'days';
    else if (
      nextConfig.budgetTier !== config.budgetTier ||
      nextConfig.customBudgetKes !== config.customBudgetKes
    )
      changedField = 'budget';
    else if (nextConfig.mealTypes.length !== config.mealTypes.length)
      changedField = 'meal_types';
    else if (nextConfig.dietaryFilters.length !== config.dietaryFilters.length)
      changedField = 'dietary_filters';
    else if (nextConfig.appliances.length !== config.appliances.length)
      changedField = 'appliances';
    else if (pantryChanged) changedField = 'pantry_inventory';

    setConfig(nextConfig);

    if (pantryChanged) {
      captureEvent('pantry_staples_toggled', {
        pantry_count: nextConfig.pantryInventory.length,
        action: nextSet.size >= prevSet.size ? 'add' : 'remove',
      });
      setOwnedPantryIds(nextConfig.pantryInventory);
      setCartItems((prev) =>
        prev.map((item) => {
          if (nextSet.has(item.id)) {
            return { ...item, included: false, isPantryStaple: true };
          }
          if (prevSet.has(item.id) && !nextSet.has(item.id)) {
            return { ...item, included: true };
          }
          return item;
        })
      );
      void syncPantryToServer(nextConfig.pantryInventory);
    } else {
      captureEvent('config_updated', {
        field: changedField,
        goal: nextConfig.goal,
        secondary_goal: nextConfig.secondaryGoal || null,
        household_size: nextConfig.householdSize,
        days: nextConfig.days,
        budget_tier: nextConfig.budgetTier,
        meal_types_count: nextConfig.mealTypes.length,
      });
    }
  };

  const handleAuthenticated = async (user: AuthUser, token: string) => {
    setAuthUser(user);
    setAuthToken(token);
    try {
      const res = await fetch('/api/user/sync', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        savedFavorites?: SavedWeeklyFavorite[];
        pantryInventory?: number[];
      };

      if (Array.isArray(data.pantryInventory) && data.pantryInventory.length > 0) {
        const mergedPantry = Array.from(
          new Set([...config.pantryInventory, ...data.pantryInventory])
        );
        setConfig((prev) => ({ ...prev, pantryInventory: mergedPantry }));
        setOwnedPantryIds((prev) => Array.from(new Set([...prev, ...mergedPantry])));
      } else if (config.pantryInventory.length > 0) {
        await fetch('/api/user/pantry', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ pantryInventory: config.pantryInventory }),
        });
      }

      let syncedPlansCount = 0;
      if (Array.isArray(data.savedFavorites)) {
        const cloudPlans: SavedWeeklyFavorite[] = [];
        for (const f of data.savedFavorites) {
          const validMeals = validateAndHydrateMeals(f.meals);
          if (validMeals.length === 0) continue;
          cloudPlans.push({
            id: f.id,
            name: f.name,
            savedAt: f.savedAt,
            config: sanitizeConfig(f.config),
            meals: validMeals,
            savingsSummary:
              f.savingsSummary || computeSavingsSummary(validMeals),
            cartItems: hydrateCartItems(f.cartItems),
            manualQtyIds: Array.isArray(f.manualQtyIds) ? f.manualQtyIds : [],
          });
        }
        syncedPlansCount = cloudPlans.length;
        setSavedFavorites((prev) => {
          const seenIds = new Set(cloudPlans.map((p) => p.id));
          const merged = [
            ...cloudPlans,
            ...prev.filter((p) => !seenIds.has(p.id)),
          ];
          return merged.slice(0, 12);
        });
      }

      await identifyUser(user.id, {
        auth_provider: 'account',
        has_saved_plans: syncedPlansCount > 0,
      });
      captureEvent('auth_completed', {
        action: 'sign_in',
        synced_plans_count: syncedPlansCount,
      });
    } catch {
      // Non-fatal sync issue
    }
  };

  const handleLogout = () => {
    captureEvent('auth_completed', { action: 'sign_out' });
    resetIdentity();
    setAuthUser(null);
    setAuthToken('');
  };

  const handleGenerateMenu = async () => {
    setIsGenerating(true);
    setError(null);
    setSwapError(null);
    try {
      const response = await fetch('/api/menu/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });

      if (!response.ok) {
        const errBody = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          errBody?.error || 'Could not generate your meal plan. Please try again.'
        );
      }

      const data = (await response.json()) as GeneratedMenuResponse;
      const ownedSet = new Set<number>([
        ...ownedPantryIds,
        ...config.pantryInventory,
      ]);
      const hydratedCart = buildCartFromMenu(
        data.meals,
        config.householdSize,
        undefined,
        ownedSet,
        new Set<number>()
      );

      const estimatedBasketKes = hydratedCart
        .filter((i) => i.included)
        .reduce((sum, i) => sum + i.price * i.qty, 0);
      const budgetTargetKes = getBudgetTargetKes(
        config.budgetTier,
        config.customBudgetKes
      );

      setMeals(data.meals);
      setSavingsSummary(data.savings_summary);
      setUsedFallback(Boolean(data.usedFallback));
      setCartItems(hydratedCart);
      setManualQtyIds([]);
      captureEvent('menu_generated', {
        goal: config.goal,
        secondary_goal: config.secondaryGoal || null,
        household_size: config.householdSize,
        days: config.days,
        budget_tier: config.budgetTier,
        meal_types: config.mealTypes,
        meals_count: data.meals.length,
        estimated_basket_kes: data.estimatedBasketKes ?? estimatedBasketKes,
        budget_target_kes: data.budgetTargetKes ?? budgetTargetKes,
        over_budget_kes:
          data.overBudgetKes ?? Math.max(0, estimatedBasketKes - budgetTargetKes),
        model_used: data.model_used,
        used_fallback: Boolean(data.usedFallback),
      });
      navigateToView('menu');
    } catch (err) {
      captureEvent('planner_error', {
        stage: 'generate',
        error_category: 'menu_generation_failed',
      });
      setError(
        err instanceof Error
          ? err.message
          : 'Something went wrong while building your menu.'
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleSwapMeal = async (dayToReplace: number, mealType?: MealType) => {
    setSwappingSlot({ day: dayToReplace, mealType });
    setSwapError(null);
    try {
      const response = await fetch('/api/menu/swap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config,
          dayToReplace,
          mealTypeToReplace: mealType,
          currentMeals: meals,
        }),
      });

      if (!response.ok) {
        const errBody = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          errBody?.error ||
            'Could not swap that meal right now. Please try again.'
        );
      }

      const data = (await response.json()) as SwapMealResponse;
      const updatedMeals = meals.map((m) => {
        const matchesDay = m.day === dayToReplace;
        const matchesType =
          !mealType || !m.mealType || m.mealType === mealType;
        return matchesDay && matchesType ? data.meal : m;
      });

      const ownedSet = new Set<number>([
        ...ownedPantryIds,
        ...config.pantryInventory,
      ]);
      const manualSet = new Set<number>(manualQtyIds);
      const updatedCart = buildCartFromMenu(
        updatedMeals,
        config.householdSize,
        cartItems,
        ownedSet,
        manualSet
      );

      const activeIds = new Set(updatedCart.map((i) => i.id));
      setMeals(updatedMeals);
      setSavingsSummary(computeSavingsSummary(updatedMeals));
      setCartItems(updatedCart);
      setManualQtyIds((prev) => prev.filter((id) => activeIds.has(id)));
      if (data.usedFallback) {
        setUsedFallback(true);
      }
      const replacedMeal = meals.find(
        (m) =>
          m.day === dayToReplace &&
          (!mealType || !m.mealType || m.mealType === mealType)
      );
      captureEvent('meal_swapped', {
        day: dayToReplace,
        meal_type: mealType || 'dinner',
        old_recipe_id: replacedMeal?.id,
        new_recipe_id: data.meal.id,
        used_fallback: Boolean(data.usedFallback),
      });
    } catch (err) {
      captureEvent('planner_error', {
        stage: 'swap',
        error_category: 'meal_swap_failed',
      });
      setSwapError(
        err instanceof Error
          ? err.message
          : 'Could not swap that meal right now. Please try again.'
      );
    } finally {
      setSwappingSlot(null);
    }
  };

  const handleOptimizeBudget = async () => {
    if (meals.length === 0) return;
    setIsOptimizingBudget(true);
    setSwapError(null);
    try {
      const response = await fetch('/api/menu/optimize-budget', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config,
          currentMeals: meals,
        }),
      });

      if (!response.ok) {
        const errBody = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          errBody?.error || 'Could not optimise the menu budget right now.'
        );
      }

      const data = (await response.json()) as {
        meals: Meal[];
        beforeCostKes: number;
        afterCostKes: number;
        swappedCount: number;
        savings_summary: string;
      };

      const ownedSet = new Set<number>([
        ...ownedPantryIds,
        ...config.pantryInventory,
      ]);
      const manualSet = new Set<number>(manualQtyIds);
      const updatedCart = buildCartFromMenu(
        data.meals,
        config.householdSize,
        cartItems,
        ownedSet,
        manualSet
      );

      setMeals(data.meals);
      setSavingsSummary(
        data.savings_summary || computeSavingsSummary(data.meals)
      );
      setCartItems(updatedCart);

      captureEvent('budget_optimized', {
        before_cost_kes: data.beforeCostKes,
        after_cost_kes: data.afterCostKes,
        budget_target_kes: getBudgetTargetKes(
          config.budgetTier,
          config.customBudgetKes
        ),
        swapped_count: data.swappedCount,
        savings_kes: Math.max(0, data.beforeCostKes - data.afterCostKes),
      });
    } catch (err) {
      captureEvent('planner_error', {
        stage: 'optimize',
        error_category: 'budget_optimization_failed',
      });
      setSwapError(
        err instanceof Error
          ? err.message
          : 'Could not optimise your menu budget right now.'
      );
    } finally {
      setIsOptimizingBudget(false);
    }
  };

  const handleToggleInclude = (id: number) => {
    setCartItems((prev) => {
      const next = prev.map((item) =>
        item.id === id ? { ...item, included: !item.included } : item
      );
      const toggled = next.find((i) => i.id === id);
      if (toggled && toggled.isPantryStaple) {
        setOwnedPantryIds((prevOwned) => {
          const set = new Set(prevOwned);
          if (toggled.included) {
            set.delete(id);
          } else {
            set.add(id);
          }
          const updatedIds = Array.from(set);
          setConfig((prevCfg) => ({
            ...prevCfg,
            pantryInventory: updatedIds,
          }));
          void syncPantryToServer(updatedIds);
          return updatedIds;
        });
      }
      const includedItems = next.filter((i) => i.included);
      captureEvent('cart_item_toggled', {
        action: 'toggle_item',
        included_count: includedItems.length,
        basket_total_kes: includedItems.reduce((sum, i) => sum + i.price * i.qty, 0),
      });
      return next;
    });
  };

  const handleUpdateQty = (id: number, delta: number) => {
    setCartItems((prev) => {
      const next = prev.map((item) =>
        item.id === id ? { ...item, qty: clampPackQty(item.qty + delta) } : item
      );
      const includedItems = next.filter((i) => i.included);
      captureEvent('cart_item_toggled', {
        action: 'qty_change',
        included_count: includedItems.length,
        basket_total_kes: includedItems.reduce((sum, i) => sum + i.price * i.qty, 0),
      });
      return next;
    });
    setManualQtyIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  };

  const handleAddExtraItem = (catalogItem: CatalogItem) => {
    setCartItems((prev) => {
      const existing = prev.find((i) => i.id === catalogItem.id);
      let next: CartItem[];
      if (existing) {
        next = prev.map((item) =>
          item.id === catalogItem.id
            ? {
                ...item,
                qty: clampPackQty(item.qty + 1),
                included: true,
              }
            : item
        );
      } else {
        const nextItem: CartItem = {
          ...catalogItem,
          qty: 1,
          included: true,
          usedInDays: [],
          isPantryStaple: isPantryStapleItem(catalogItem),
          isExtra: true,
        };

        next = [...prev, nextItem];
        next.sort((a, b) => {
          const catDiff =
            CATEGORY_ORDER.indexOf(a.cat) - CATEGORY_ORDER.indexOf(b.cat);
          if (catDiff !== 0) return catDiff;
          return a.name.localeCompare(b.name);
        });
      }
      const includedItems = next.filter((i) => i.included);
      captureEvent('cart_item_toggled', {
        action: 'add_extra',
        included_count: includedItems.length,
        basket_total_kes: includedItems.reduce((sum, i) => sum + i.price * i.qty, 0),
      });
      return next;
    });
    setManualQtyIds((prev) =>
      prev.includes(catalogItem.id) ? prev : [...prev, catalogItem.id]
    );
  };

  const handleRemoveExtraItem = (id: number) => {
    setCartItems((prev) =>
      prev.filter((item) => !(item.id === id && item.isExtra))
    );
    setManualQtyIds((prev) => prev.filter((mId) => mId !== id));
  };

  const handleSwapCartItem = (oldId: number, newItem: CatalogItem) => {
    if (oldId === newItem.id) return;

    const nextMeals = meals.map((meal) => {
      const hasOld = meal.ingredients.some((ing) => ing.catalog_id === oldId);
      if (!hasOld) return meal;
      const seen = new Set<number>();
      const nextIngredients = [];
      for (const ing of meal.ingredients) {
        const mappedId = ing.catalog_id === oldId ? newItem.id : ing.catalog_id;
        if (seen.has(mappedId)) continue;
        seen.add(mappedId);
        nextIngredients.push({ ...ing, catalog_id: mappedId });
      }
      return { ...meal, ingredients: nextIngredients };
    });

    const newUsedInDays = Array.from(
      new Set(
        nextMeals
          .filter((m) => m.ingredients.some((ing) => ing.catalog_id === newItem.id))
          .map((m) => m.day)
      )
    ).sort((a, b) => a - b);

    setMeals(nextMeals);
    setSavingsSummary(computeSavingsSummary(nextMeals));

    setCartItems((prev) => {
      const oldItem = prev.find((i) => i.id === oldId);
      if (!oldItem) return prev;
      const existingNew = prev.find((i) => i.id === newItem.id);

      let next: CartItem[];
      if (existingNew) {
        next = prev
          .filter((i) => i.id !== oldId)
          .map((i) =>
            i.id === newItem.id
              ? {
                  ...i,
                  qty: clampPackQty(i.qty + oldItem.qty),
                  included: true,
                  usedInDays: newUsedInDays,
                  isPantryStaple: isPantryStapleItem(newItem),
                  isExtra: newUsedInDays.length === 0,
                }
              : i
          );
      } else {
        const swapped: CartItem = {
          ...newItem,
          qty: oldItem.qty,
          included: oldItem.included,
          usedInDays: newUsedInDays,
          isPantryStaple: isPantryStapleItem(newItem),
          isExtra: Boolean(oldItem.isExtra && newUsedInDays.length === 0),
        };
        next = prev.map((i) => (i.id === oldId ? swapped : i));
      }

      next.sort((a, b) => {
        const catDiff =
          CATEGORY_ORDER.indexOf(a.cat) - CATEGORY_ORDER.indexOf(b.cat);
        if (catDiff !== 0) return catDiff;
        return a.name.localeCompare(b.name);
      });
      return next;
    });

    setManualQtyIds((prev) => {
      const hadOld = prev.includes(oldId);
      const filtered = prev.filter((id) => id !== oldId);
      if (hadOld && !filtered.includes(newItem.id)) {
        return [...filtered, newItem.id];
      }
      return filtered;
    });

    setOwnedPantryIds((prev) => prev.filter((id) => id !== oldId));
  };

  const handleExcludeAllPantry = () => {
    setCartItems((prev) => {
      const pantryItems = prev.filter((i) => i.isPantryStaple);
      const allExcluded =
        pantryItems.length > 0 && pantryItems.every((i) => !i.included);
      const targetIncluded = allExcluded;

      setOwnedPantryIds((prevOwned) => {
        const set = new Set(prevOwned);
        for (const p of pantryItems) {
          if (targetIncluded) {
            set.delete(p.id);
          } else {
            set.add(p.id);
          }
        }
        const updatedIds = Array.from(set);
        setConfig((prevCfg) => ({
          ...prevCfg,
          pantryInventory: updatedIds,
        }));
        void syncPantryToServer(updatedIds);
        return updatedIds;
      });

      const next = prev.map((item) =>
        item.isPantryStaple ? { ...item, included: targetIncluded } : item
      );
      const includedItems = next.filter((i) => i.included);
      captureEvent('cart_item_toggled', {
        action: 'exclude_all_pantry',
        included_count: includedItems.length,
        basket_total_kes: includedItems.reduce((sum, i) => sum + i.price * i.qty, 0),
      });
      return next;
    });
  };

  const handleCheckoutClick = async (
    totalKes: number,
    deliveryZone: DeliveryZoneId,
    activeItems: CartItem[],
    referralCode?: string
  ): Promise<string> => {
    captureEvent('zucchini_checkout_clicked', {
      total_kes: totalKes,
      items_count: activeItems.length,
      delivery_zone: deliveryZone,
      referral_code: referralCode,
    });

    try {
      const res = await fetch('/api/referrals/checkout', {
        method: 'POST',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          basketTotalKes: totalKes,
          itemsCount: activeItems.length,
          deliveryZone,
          referralCode,
          lineItems: activeItems.map((i) => ({ id: i.id, qty: i.qty })),
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          referralCode?: string;
          checkoutUrl?: string;
        };
        if (data.checkoutUrl) {
          return data.checkoutUrl;
        }
      }
    } catch {
      // Offline fallback to deterministic attributed cart URL
    }

    return buildShopifyCartUrl(activeItems, referralCode);
  };

  const currentMenuSig =
    meals.length > 0 ? getMenuSignature(meals, config) : '';

  const isCurrentMenuSaved = Boolean(
    currentMenuSig &&
      savedFavorites.some(
        (fav) => getMenuSignature(fav.meals, fav.config) === currentMenuSig
      )
  );

  const handleToggleSaveFavorite = () => {
    if (meals.length === 0) return;

    if (isCurrentMenuSaved) {
      const toRemove = savedFavorites.filter(
        (fav) => getMenuSignature(fav.meals, fav.config) === currentMenuSig
      );
      setSavedFavorites((prev) =>
        prev.filter(
          (fav) => getMenuSignature(fav.meals, fav.config) !== currentMenuSig
        )
      );
      if (authToken) {
        for (const rem of toRemove) {
          void fetch(`/api/user/plans/${encodeURIComponent(rem.id)}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${authToken}` },
          }).catch(() => {});
        }
      }
      return;
    }

    const fav: SavedWeeklyFavorite = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: `${GOAL_LABELS[config.goal]} · ${config.days} days`,
      savedAt: new Date().toISOString(),
      config,
      meals,
      savingsSummary,
      cartItems,
      manualQtyIds,
    };

    setSavedFavorites((prev) => [fav, ...prev].slice(0, 12));
    captureEvent('week_saved', {
      meals_count: meals.length,
      is_signed_in: Boolean(authToken),
    });

    if (authToken) {
      void fetch('/api/user/plans', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(fav),
      }).catch(() => {});
    }
  };

  const handleLoadFavorite = (
    fav: SavedWeeklyFavorite,
    goToCart = false
  ) => {
    const hydratedFavoriteCart = hydrateCartItems(fav.cartItems);

    setConfig(fav.config);
    setMeals(fav.meals);
    setSavingsSummary(fav.savingsSummary);
    setUsedFallback(false);
    setCartItems(hydratedFavoriteCart);
    setManualQtyIds(fav.manualQtyIds || []);
    setError(null);
    setSwapError(null);
    captureEvent('week_loaded', {
      meals_count: fav.meals.length,
      is_signed_in: Boolean(authToken),
    });
    navigateToView(goToCart ? 'cart' : 'menu');
  };

  const handleDeleteFavorite = (id: string) => {
    setSavedFavorites((prev) => prev.filter((fav) => fav.id !== id));
    if (authToken) {
      void fetch(`/api/user/plans/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      }).catch(() => {});
    }
  };

  const hasMenu = meals.length > 0;

  const navItems: { id: AppView; label: string; enabled: boolean }[] = [
    { id: 'config', label: 'Plan', enabled: true },
    { id: 'menu', label: 'Menu', enabled: hasMenu },
    { id: 'cart', label: 'Cart', enabled: hasMenu },
    { id: 'checkout', label: 'Checkout', enabled: hasMenu },
  ];

  function navigateToView(target: AppView, pushHistory = true) {
    setView(target);
    if (target === 'cart') {
      const includedItems = cartItems.filter((i) => i.included);
      captureEvent('cart_viewed', {
        items_count: cartItems.length,
        included_count: includedItems.length,
        basket_total_kes: includedItems.reduce((sum, i) => sum + i.price * i.qty, 0),
      });
    }
    if (pushHistory && typeof window !== 'undefined') {
      const nextHash = `#${target}`;
      if (window.location.hash !== nextHash) {
        window.history.pushState({ view: target }, '', nextHash);
      }
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  useEffect(() => {
    const VALID_VIEWS = new Set<AppView>(['config', 'menu', 'cart', 'checkout']);
    const initialHash = window.location.hash.replace('#', '') as AppView;
    if (VALID_VIEWS.has(initialHash)) {
      if (initialHash !== 'config' && meals.length > 0) {
        setView(initialHash);
      }
    } else {
      window.history.replaceState({ view }, '', `#${view}`);
    }

    const onPopState = (event: PopStateEvent) => {
      const stateView = (event.state as { view?: AppView } | null)?.view;
      const hashView = window.location.hash.replace('#', '') as AppView;
      const candidate = stateView || hashView || 'config';
      if (
        !VALID_VIEWS.has(candidate) ||
        (candidate !== 'config' && meals.length === 0)
      ) {
        setView('config');
        return;
      }
      setView(candidate);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meals.length]);

  const handleNavigate = (target: AppView) => {
    if (!hasMenu && target !== 'config') return;
    navigateToView(target);
  };

  const hasStickyBottomBar = view !== 'checkout';
  const budgetTargetKes = getBudgetTargetKes(
    config.budgetTier,
    config.customBudgetKes
  );

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg)] text-[var(--text)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2.5 focus:rounded-xl focus:bg-[var(--accent-basil-solid)] focus:text-white focus:text-sm focus:font-semibold focus:outline-none focus:ring-2 focus:ring-white"
      >
        Skip to main content
      </a>

      {/* Sticky Header */}
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg)]">
        <div className="mx-auto max-w-5xl px-4 h-16 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => handleNavigate('config')}
            className="text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)] rounded-lg"
          >
            <PikaCartLogo />
          </button>

          {/* Desktop step tabs */}
          <nav
            aria-label="Meal planning steps"
            className="hidden md:flex items-center gap-6 text-sm font-medium"
          >
            {navItems.map((tab) => {
              const active = view === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  disabled={!tab.enabled}
                  aria-current={active ? 'step' : undefined}
                  onClick={() => handleNavigate(tab.id)}
                  className={`py-2 px-1 transition-colors duration-150 whitespace-nowrap shrink-0 border-b-2 rounded-t focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)] ${
                    active
                      ? 'border-[var(--accent-basil)] text-[var(--accent-basil)] font-semibold'
                      : tab.enabled
                        ? 'border-transparent text-[var(--text-muted)] hover:text-[var(--text)]'
                        : 'border-transparent text-[var(--text-muted)]/40 cursor-not-allowed'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {/* Right Header Controls */}
          <div className="flex items-center gap-2 shrink-0">
            {!isInstalled && (isInstallable || isIOS) && (
              <button
                type="button"
                onClick={() => {
                  if (isInstallable) {
                    void install();
                  } else {
                    setIosInstallHint((prev) => !prev);
                  }
                }}
                className="h-11 sm:h-10 px-3 rounded-xl border border-[var(--accent-basil-border)] bg-[var(--accent-basil-tint)] text-xs font-semibold text-[var(--accent-basil)] inline-flex items-center gap-1.5 transition-colors hover:bg-[var(--accent-basil-solid)] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)]"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Install</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setAccountOpen(true)}
              aria-label={authUser ? `Signed in as ${authUser.name}` : 'Sign in or sync account'}
              title={authUser ? `Account: ${authUser.name}` : 'Sync saved plans & pantry'}
              className={`h-11 sm:h-10 px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)] ${
                authUser
                  ? 'border-[var(--accent-basil-border)] bg-[var(--accent-basil-tint)] text-[var(--accent-basil)]'
                  : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              <User className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">
                {authUser ? authUser.name.split(' ')[0] : 'Sync'}
              </span>
            </button>

            <button
              type="button"
              onClick={() =>
                setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))
              }
              aria-label={
                theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
              }
              title={
                theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
              }
              className="h-11 w-11 sm:h-10 sm:w-10 rounded-xl border border-[var(--border)] bg-[var(--surface)] hover:border-[var(--accent-ember-border)] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)]"
            >
              {theme === 'dark' ? (
                <Sun
                  className="h-4 w-4 text-[var(--accent-ember)]"
                  aria-hidden="true"
                />
              ) : (
                <Moon className="h-4 w-4 text-[var(--text)]" aria-hidden="true" />
              )}
            </button>

            <div className="hidden sm:inline-flex items-center rounded-full border border-[var(--accent-basil-border)] bg-[var(--surface)] px-3 py-1 text-xs font-medium text-[var(--accent-basil)] whitespace-nowrap shrink-0">
              Zucchini Nairobi
            </div>
          </div>
        </div>

        {!isOnline && (
          <div
            role="status"
            className="border-t border-[var(--accent-ember-border)] bg-[var(--accent-ember-tint)] px-4 py-2 text-center text-xs text-[var(--accent-ember)] flex items-center justify-center gap-2"
          >
            <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              You’re offline — your saved weekly menus, pantry items, and shopping list remain available.
            </span>
          </div>
        )}

        {iosInstallHint && !isInstalled && (
          <div className="border-t border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-center text-xs text-[var(--text-muted)]">
            On iPhone or iPad, tap <strong className="text-[var(--text)]">Share</strong> in Safari then{' '}
            <strong className="text-[var(--text)]">Add to Home Screen</strong> to install PikaCart.
          </div>
        )}
      </header>

      {/* Mobile compact step bar */}
      {hasMenu && (
        <nav
          aria-label="Mobile meal planning steps"
          className="md:hidden border-b border-[var(--border)] bg-[var(--surface)]"
        >
          <div className="mx-auto max-w-5xl px-4 flex items-center justify-between gap-1">
            {navItems.map((tab) => {
              const active = view === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-current={active ? 'step' : undefined}
                  onClick={() => handleNavigate(tab.id)}
                  className={`flex-1 min-h-[44px] py-2.5 text-xs font-semibold text-center border-b-2 transition-colors duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)] ${
                    active
                      ? 'border-[var(--accent-basil)] text-[var(--accent-basil)]'
                      : 'border-transparent text-[var(--text-muted)]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </nav>
      )}

      {/* Main Content */}
      <main
        id="main-content"
        tabIndex={-1}
        className="flex-1 mx-auto w-full max-w-5xl px-4 pt-6 sm:pt-8 focus:outline-none"
      >
        {view === 'config' && (
          <ConfiguratorView
            config={config}
            savedFavorites={savedFavorites}
            onChange={handleConfigChange}
            onGenerate={handleGenerateMenu}
            onLoadFavorite={handleLoadFavorite}
            onDeleteFavorite={handleDeleteFavorite}
            isLoading={isGenerating}
            error={error}
          />
        )}

        {view === 'menu' && (
          <MenuView
            meals={meals}
            days={config.days}
            householdSize={config.householdSize}
            budgetTargetKes={budgetTargetKes}
            savingsSummary={savingsSummary}
            usedFallback={usedFallback}
            cartItems={cartItems}
            swappingSlot={swappingSlot}
            isOptimizingBudget={isOptimizingBudget}
            swapError={swapError}
            isSavedFavorite={isCurrentMenuSaved}
            onToggleSaveFavorite={handleToggleSaveFavorite}
            onDismissSwapError={() => setSwapError(null)}
            onSwapMeal={handleSwapMeal}
            onOptimizeBudget={handleOptimizeBudget}
            onReviewCart={() => handleNavigate('cart')}
            onBackToConfig={() => handleNavigate('config')}
            onRetryAi={handleGenerateMenu}
          />
        )}

        {view === 'cart' && (
          <CartView
            items={cartItems}
            meals={meals}
            onToggleInclude={handleToggleInclude}
            onUpdateQty={handleUpdateQty}
            onExcludeAllPantry={handleExcludeAllPantry}
            onAddExtraItem={handleAddExtraItem}
            onRemoveExtraItem={handleRemoveExtraItem}
            onSwapCartItem={handleSwapCartItem}
            onBackToMenu={() => handleNavigate('menu')}
            onProceedToCheckout={() => handleNavigate('checkout')}
          />
        )}

        {view === 'checkout' && (
          <CheckoutView
            config={config}
            meals={meals}
            items={cartItems}
            onBackToCart={() => handleNavigate('cart')}
            onStartOver={() => handleNavigate('config')}
            onCheckoutClick={handleCheckoutClick}
          />
        )}

        {adminOpen && (
          <div className="fixed inset-0 z-50 overflow-y-auto bg-[var(--bg)] px-4 py-8">
            <AdminDashboardView
              onClose={() => setAdminOpen(false)}
              onCatalogSynced={() => void refreshLiveCatalog()}
            />
          </div>
        )}
      </main>

      {/* Footer */}
      <footer
        className={`border-t border-[var(--border)] bg-[var(--bg)] py-5 ${
          hasStickyBottomBar ? 'mb-16 sm:mb-14' : ''
        }`}
      >
        <div className="mx-auto max-w-5xl px-4 flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--text-muted)]">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="font-medium text-[var(--text)]">PikaCart</span>
            <span aria-hidden="true">·</span>
            <span>Weekly Meal &amp; Grocery Planner · Nairobi</span>
            <span aria-hidden="true">·</span>
            <span>&copy; {new Date().getFullYear()} PikaCart</span>
          </div>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setLegalOpen(true)}
              className="min-h-[44px] px-1 font-medium text-[var(--text-muted)] hover:text-[var(--text)] underline underline-offset-4 transition-colors duration-150 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)]"
            >
              Terms &amp; Privacy
            </button>
          </div>
        </div>
      </footer>

      <AccountModal
        open={accountOpen}
        user={authUser}
        onClose={() => setAccountOpen(false)}
        onAuthenticated={handleAuthenticated}
        onLogout={handleLogout}
      />

      <LegalModal open={legalOpen} onClose={() => setLegalOpen(false)} />
    </div>
  );
}
