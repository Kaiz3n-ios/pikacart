export type CatalogCategory =
  | 'protein'
  | 'produce'
  | 'dairy'
  | 'pantry_grains'
  | 'spices_sauces'
  | 'bakery';

export interface CatalogItem {
  id: number;
  name: string;
  cat: CatalogCategory;
  unit: string;
  price: number;
  img: string;
  in_stock?: boolean;
  synced_at?: string;
}

export type GoalId =
  | 'high_protein'
  | 'quick_20min'
  | 'kenyan_comfort'
  | 'plant_forward'
  | 'budget_saver';

export type HouseholdSize = '1 Person' | '2 People' | '3 People' | '4+ Family';

export type DaysCount = 3 | 5 | 7;

export type DietaryFilter =
  | 'vegetarian'
  | 'dairy_free'
  | 'gluten_free'
  | 'high_calorie';

export type ApplianceId =
  | 'stove'
  | 'air_fryer'
  | 'oven'
  | 'blender'
  | 'microwave'
  | 'pressure_cooker';

export type BudgetTier =
  | '1500_2500'
  | '2500_4000'
  | '4000_6000'
  | '6000_10000'
  | 'custom';

export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snacks';

export type DeliveryZoneId =
  | 'westlands'
  | 'kilimani'
  | 'cbd'
  | 'karen'
  | 'runda'
  | 'other_nairobi';

export interface RecipeIngredient {
  catalog_id: number;
  qty_base: number;
  display: string;
  is_pantry: boolean;
}

export interface VaultRecipe {
  id: string;
  title: string;
  tagline: string;
  goals: GoalId[];
  appliances: ApplianceId[];
  dietary: DietaryFilter[];
  prep_mins: number;
  protein_g: number;
  calories: number;
  base_servings: number;
  photo: string;
  photo_search_query?: string;
  source_inspiration?: string;
  ingredients: RecipeIngredient[];
  steps: string[];
}

export interface Meal {
  day: number;
  mealType?: MealType;
  id: string;
  title: string;
  tagline: string;
  prep_mins: number;
  protein_g: number;
  calories: number;
  base_servings: number;
  appliances: ApplianceId[];
  photo: string;
  is_dynamic_fallback?: boolean;
  ingredients: RecipeIngredient[];
  steps: string[];
}

export interface GeneratedMenuResponse {
  savings_summary: string;
  meals: Meal[];
  model_used?: string;
  usedFallback?: boolean;
  hasDynamicFallback?: boolean;
  estimatedBasketKes?: number;
  budgetTargetKes?: number;
  overBudgetKes?: number;
}

export interface SwapMealResponse {
  meal: Meal;
  model_used?: string;
  usedFallback?: boolean;
}

export interface CartItem extends CatalogItem {
  qty: number;
  included: boolean;
  usedInDays: number[];
  isPantryStaple: boolean;
  isExtra?: boolean;
}

export interface UserConfig {
  goal: GoalId;
  secondaryGoal?: GoalId;
  householdSize: HouseholdSize;
  days: DaysCount;
  dietaryFilters: DietaryFilter[];
  appliances: ApplianceId[];
  budgetTier: BudgetTier;
  customBudgetKes?: number;
  mealTypes: MealType[];
  pantryInventory: number[]; // catalog IDs of owned pantry items
}

export interface SessionAnalytics {
  menusGenerated: number;
  checkoutClicks: number;
  totalKesRouted: number;
}

export interface SavedWeeklyFavorite {
  id: string;
  name: string;
  savedAt: string;
  config: UserConfig;
  meals: Meal[];
  savingsSummary: string;
  cartItems: CartItem[];
  manualQtyIds: number[];
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: 'customer' | 'admin';
}

export interface AdminOverviewData {
  menusGenerated: number;
  checkoutClicks: number;
  totalKesRouted: number;
  confirmedOrders: number;
  totalCommissionKes: number;
  conversionRate: number;
  avgOrderValueKes: number;
  catalogStats: {
    total: number;
    inStock: number;
    lastSyncedAt: string | null;
  };
  recentReferrals: Array<{
    id: string;
    referralCode: string;
    basketTotalKes: number;
    itemsCount: number;
    deliveryZone: string;
    orderConfirmed: boolean;
    commissionKes: number;
    createdAt: string;
  }>;
}
