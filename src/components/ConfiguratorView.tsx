import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  Check,
  Clock,
  Flame,
  Leaf,
  Plus,
  Search,
  Trash2,
  UtensilsCrossed,
  Wallet,
  X,
} from 'lucide-react';
import type {
  ApplianceId,
  DaysCount,
  DietaryFilter,
  GoalId,
  HouseholdSize,
  MealType,
  SavedWeeklyFavorite,
  UserConfig,
} from '../types';
import {
  APPLIANCE_LABELS,
  CATALOG,
  CATALOG_MAP,
  DIETARY_LABELS,
  formatKes,
  GOAL_LABELS,
} from '../utils/catalogHelper';
import {
  BUDGET_TIERS,
  COMPATIBLE_SECONDARY_GOALS,
  getBudgetTargetKes,
  MEAL_TYPE_OPTIONS,
  PANTRY_PRESET_ITEMS,
} from '../utils/plannerShared';
import { ApplianceIllustration } from './ApplianceIcons';

interface ConfiguratorViewProps {
  config: UserConfig;
  savedFavorites: SavedWeeklyFavorite[];
  onChange: (next: UserConfig) => void;
  onGenerate: () => void;
  onLoadFavorite: (fav: SavedWeeklyFavorite, goToCart?: boolean) => void;
  onDeleteFavorite: (id: string) => void;
  isLoading: boolean;
  error: string | null;
}

const GOALS: {
  id: GoalId;
  label: string;
  tagline: string;
  photo: string;
  icon: typeof Flame;
}[] = [
  {
    id: 'high_protein',
    label: 'High-Protein Gym',
    tagline: 'Lean cuts, eggs, and protein-dense plates (26g to 52g)',
    photo: '/dishes/lemon-pepper-chicken-sweet-potato-skillet.jpg',
    icon: Flame,
  },
  {
    id: 'quick_20min',
    label: '20-Min Quick',
    tagline: 'Weeknight skillets and stir-fries ready in 20 minutes or less',
    photo: '/dishes/teriyaki-chicken-udon.jpg',
    icon: Clock,
  },
  {
    id: 'kenyan_comfort',
    label: 'Kenyan Comfort',
    tagline: 'Rich tomato stews, sukuma, and warm matoke',
    photo: '/dishes/kenyan-tomato-chicken-stew.jpg',
    icon: UtensilsCrossed,
  },
  {
    id: 'plant_forward',
    label: 'Clean & Plant-Forward',
    tagline: 'Greens, chickpeas, avocado, and tofu',
    photo: '/dishes/smashed-chickpea-avocado-toast.jpg',
    icon: Leaf,
  },
  {
    id: 'budget_saver',
    label: 'Budget Saver',
    tagline: 'Lowest cost per serving with ingredient reuse',
    photo: '/dishes/paprika-drumstick-potato-stew.jpg',
    icon: Wallet,
  },
];

const HOUSEHOLD_OPTIONS: HouseholdSize[] = [
  '1 Person',
  '2 People',
  '3 People',
  '4+ Family',
];
const DAY_OPTIONS: DaysCount[] = [3, 5, 7];
const DIETARY_OPTIONS: DietaryFilter[] = [
  'vegetarian',
  'dairy_free',
  'gluten_free',
  'high_calorie',
];

const APPLIANCE_OPTIONS: ApplianceId[] = [
  'stove',
  'air_fryer',
  'oven',
  'blender',
  'microwave',
  'pressure_cooker',
];

const LOADING_MESSAGES = [
  'Matching meals to your preferences...',
  'Balancing ingredients and budget...',
  'Preparing your weekly menu...',
];

export function ConfiguratorView({
  config,
  savedFavorites,
  onChange,
  onGenerate,
  onLoadFavorite,
  onDeleteFavorite,
  isLoading,
  error,
}: ConfiguratorViewProps) {
  const [loadingIdx, setLoadingIdx] = useState(0);
  const [pantryQuery, setPantryQuery] = useState('');

  useEffect(() => {
    if (!isLoading) {
      setLoadingIdx(0);
      return;
    }
    const timer = window.setInterval(() => {
      setLoadingIdx((prev) => (prev + 1) % LOADING_MESSAGES.length);
    }, 1400);
    return () => window.clearInterval(timer);
  }, [isLoading]);

  const compatibleSecondary = useMemo(
    () => COMPATIBLE_SECONDARY_GOALS[config.goal] || [],
    [config.goal]
  );

  const selectPrimaryGoal = (goalId: GoalId) => {
    const allowedNext = COMPATIBLE_SECONDARY_GOALS[goalId] || [];
    const nextSecondary =
      config.secondaryGoal &&
      config.secondaryGoal !== goalId &&
      allowedNext.includes(config.secondaryGoal)
        ? config.secondaryGoal
        : undefined;
    onChange({ ...config, goal: goalId, secondaryGoal: nextSecondary });
  };

  const toggleSecondaryGoal = (goalId: GoalId) => {
    onChange({
      ...config,
      secondaryGoal: config.secondaryGoal === goalId ? undefined : goalId,
    });
  };

  const toggleMealType = (mealType: MealType) => {
    const exists = config.mealTypes.includes(mealType);
    if (exists && config.mealTypes.length === 1) return;
    const next = exists
      ? config.mealTypes.filter((m) => m !== mealType)
      : [...config.mealTypes, mealType];
    onChange({ ...config, mealTypes: next });
  };

  const toggleDietary = (item: DietaryFilter) => {
    const exists = config.dietaryFilters.includes(item);
    const next = exists
      ? config.dietaryFilters.filter((f) => f !== item)
      : [...config.dietaryFilters, item];
    onChange({ ...config, dietaryFilters: next });
  };

  const toggleAppliance = (id: ApplianceId) => {
    const exists = config.appliances.includes(id);
    if (exists && config.appliances.length === 1) {
      return;
    }
    const next = exists
      ? config.appliances.filter((a) => a !== id)
      : [...config.appliances, id];
    onChange({ ...config, appliances: next });
  };

  const togglePantryItem = (catalogId: number) => {
    const exists = config.pantryInventory.includes(catalogId);
    const next = exists
      ? config.pantryInventory.filter((id) => id !== catalogId)
      : [...config.pantryInventory, catalogId];
    onChange({ ...config, pantryInventory: next });
  };

  const pantrySearchResults = useMemo(() => {
    const q = pantryQuery.trim().toLowerCase();
    if (!q) return [];
    const presetSet = new Set(PANTRY_PRESET_ITEMS.map((p) => p.catalogId));
    return CATALOG.filter(
      (item) =>
        item.name.toLowerCase().includes(q) &&
        (!presetSet.has(item.id) || config.pantryInventory.includes(item.id))
    ).slice(0, 6);
  }, [pantryQuery, config.pantryInventory]);

  const customOwnedPantryItems = useMemo(() => {
    const presetSet = new Set(PANTRY_PRESET_ITEMS.map((p) => p.catalogId));
    return config.pantryInventory
      .filter((id) => !presetSet.has(id))
      .map((id) => CATALOG_MAP.get(id))
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [config.pantryInventory]);

  const activeBudgetTarget = getBudgetTargetKes(
    config.budgetTier,
    config.customBudgetKes
  );

  return (
    <div className="space-y-8 pb-24">
      <section className="space-y-2">
        <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[var(--text)] text-balance">
          What are we cooking this week?
        </h1>
        <p className="text-sm sm:text-base text-[var(--text-muted)] max-w-2xl">
          Tell us your food goals, weekly budget, and what’s already in your
          kitchen. PikaCart plans your meals and builds your Zucchini Nairobi
          grocery cart automatically.
        </p>
      </section>

      {/* Saved Weekly Favorites */}
      {savedFavorites.length > 0 && (
        <section
          className="space-y-3"
          aria-labelledby="saved-favorites-heading"
        >
          <div className="flex items-baseline justify-between">
            <h2
              id="saved-favorites-heading"
              className="font-display text-base font-semibold text-[var(--text)] inline-flex items-center gap-2"
            >
              <Bookmark
                className="h-4 w-4 text-[var(--accent-basil)]"
                aria-hidden="true"
              />
              <span>Saved weekly favorites</span>
            </h2>
            <span className="text-xs text-[var(--text-muted)] tabular-nums">
              {savedFavorites.length} saved
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {savedFavorites.map((fav) => {
              const activeItems = fav.cartItems.filter(
                (i) => i.included && i.qty > 0
              );
              const totalKes = activeItems.reduce(
                (sum, i) => sum + i.price * i.qty,
                0
              );
              return (
                <div
                  key={fav.id}
                  className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="font-display text-sm font-semibold text-[var(--text)] truncate">
                        {fav.name}
                      </h3>
                      <p className="mt-0.5 text-xs text-[var(--text-muted)] tabular-nums">
                        {fav.meals.length} meals · {fav.config.householdSize} ·{' '}
                        <span className="font-semibold text-[var(--text)]">
                          {formatKes(totalKes)}
                        </span>
                      </p>
                      <p className="mt-1 text-xs text-[var(--text-muted)] truncate">
                        {fav.meals.map((m) => m.title).join(', ')}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteFavorite(fav.id)}
                      aria-label={`Remove saved favorite ${fav.name}`}
                      className="h-11 w-11 shrink-0 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] hover:border-[var(--accent-ember-border)] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--accent-ember)] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ember)]"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="flex items-center gap-2 pt-2 border-t border-[var(--border)]">
                    <button
                      type="button"
                      onClick={() => onLoadFavorite(fav, false)}
                      className="flex-1 h-11 px-3 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] hover:border-[var(--text-muted)] active:scale-[0.98] text-xs font-semibold text-[var(--text)] transition-[border-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)]"
                    >
                      Open menu
                    </button>
                    <button
                      type="button"
                      onClick={() => onLoadFavorite(fav, true)}
                      className="flex-1 h-11 px-3 rounded-xl bg-[var(--accent-basil-solid)] hover:bg-[var(--accent-basil-solid-hover)] active:scale-[0.98] text-xs font-semibold text-white transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface)]"
                    >
                      Reorder cart
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Step 1: Primary & Compatible Secondary Vibe */}
      <section className="space-y-4" aria-labelledby="step-goal">
        <div className="flex items-baseline justify-between">
          <h2
            id="step-goal"
            className="font-display text-base font-semibold text-[var(--text)]"
          >
            1. Pick your meal style
          </h2>
          <span className="text-xs text-[var(--text-muted)]">
            Primary + optional compatible blend
          </span>
        </div>

        <div
          role="radiogroup"
          aria-labelledby="step-goal"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4"
        >
          {GOALS.map((goal) => {
            const Icon = goal.icon;
            const active = config.goal === goal.id;
            return (
              <button
                key={goal.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => selectPrimaryGoal(goal.id)}
                className={`relative h-40 rounded-2xl overflow-hidden border text-left transition-[border-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ember)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg)] ${
                  active
                    ? 'border-[var(--accent-ember-solid)] ring-1 ring-[var(--accent-ember-solid)]'
                    : 'border-[var(--border)] hover:border-[var(--accent-ember-border)]'
                }`}
              >
                <img
                  src={goal.photo}
                  alt={goal.label}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 h-full w-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#12100E]/95 via-[#12100E]/60 to-[#12100E]/20" />

                <div className="relative z-10 h-full p-4 flex flex-col justify-between">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      aria-hidden="true"
                      className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border transition-colors duration-150 ${
                        active
                          ? 'bg-[var(--accent-ember-solid)] border-[var(--accent-ember-solid)] text-white'
                          : 'bg-[#12100E]/80 border-white/15 text-[#FAF5EE]'
                      }`}
                    >
                      <Icon className="h-4 w-4" strokeWidth={2.1} />
                    </span>

                    {active && (
                      <span
                        className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent-ember-solid)] text-white"
                        aria-hidden="true"
                      >
                        <Check className="h-3.5 w-3.5" strokeWidth={2.6} />
                      </span>
                    )}
                  </div>

                  <div>
                    <div className="font-display text-base font-semibold text-[#FAF5EE] leading-snug">
                      {goal.label}
                    </div>
                    <p className="mt-0.5 text-xs text-[#E7E5E4] leading-relaxed">
                      {goal.tagline}
                    </p>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Compatible Secondary Goal Pairing */}
        {compatibleSecondary.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-xs font-medium text-[var(--text-muted)] mr-1">
              Combine with:
            </span>
            {compatibleSecondary.map((secId) => {
              const active = config.secondaryGoal === secId;
              return (
                <button
                  key={secId}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleSecondaryGoal(secId)}
                  className={`inline-flex items-center gap-1.5 h-11 sm:h-10 px-3.5 rounded-xl border text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ember)] ${
                    active
                      ? 'bg-[var(--accent-ember-tint)] border-[var(--accent-ember-border)] text-[var(--accent-ember)]'
                      : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {active && (
                    <Check className="h-3 w-3" strokeWidth={2.5} aria-hidden="true" />
                  )}
                  <span>+ {GOAL_LABELS[secId]}</span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Step 2: Household Size & Plan Length */}
      <section
        className="grid grid-cols-1 md:grid-cols-2 gap-6"
        aria-labelledby="step-household"
      >
        <div className="space-y-3">
          <h2
            id="step-household"
            className="font-display text-base font-semibold text-[var(--text)]"
          >
            2. Household size
          </h2>
          <div
            role="radiogroup"
            aria-labelledby="step-household"
            className="grid grid-cols-2 sm:grid-cols-4 gap-2.5"
          >
            {HOUSEHOLD_OPTIONS.map((size) => {
              const active = config.householdSize === size;
              return (
                <button
                  key={size}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onChange({ ...config, householdSize: size })}
                  className={`h-12 px-3 rounded-xl border text-sm font-medium transition-[border-color,background-color,color,transform] duration-150 active:scale-[0.98] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ember)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg)] ${
                    active
                      ? 'bg-[var(--accent-ember-solid)] border-[var(--accent-ember-solid)] text-white shadow-[0_1px_2px_rgb(0_0_0/0.05)]'
                      : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text)] hover:border-[var(--accent-ember-border)]'
                  }`}
                >
                  {size}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-3">
          <h2
            id="step-days"
            className="font-display text-base font-semibold text-[var(--text)]"
          >
            Plan length
          </h2>
          <div
            role="radiogroup"
            aria-labelledby="step-days"
            className="grid grid-cols-3 gap-3"
          >
            {DAY_OPTIONS.map((days) => {
              const active = config.days === days;
              return (
                <button
                  key={days}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onChange({ ...config, days })}
                  className={`h-12 px-3 rounded-xl border text-sm font-medium transition-[border-color,background-color,color,transform] duration-150 active:scale-[0.98] whitespace-nowrap tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ember)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg)] ${
                    active
                      ? 'bg-[var(--accent-ember-solid)] border-[var(--accent-ember-solid)] text-white shadow-[0_1px_2px_rgb(0_0_0/0.05)]'
                      : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text)] hover:border-[var(--accent-ember-border)]'
                  }`}
                >
                  {days} days
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Step 3: Weekly Food Budget */}
      <section className="space-y-3" aria-labelledby="step-budget">
        <div className="flex items-baseline justify-between gap-2">
          <h2
            id="step-budget"
            className="font-display text-base font-semibold text-[var(--text)]"
          >
            3. What’s your weekly food budget?
          </h2>
          <span className="text-xs text-[var(--text-muted)] tabular-nums">
            Target cap: {formatKes(activeBudgetTarget)}
          </span>
        </div>

        <div
          role="radiogroup"
          aria-labelledby="step-budget"
          className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5"
        >
          {BUDGET_TIERS.map((tier) => {
            const active = config.budgetTier === tier.id;
            return (
              <button
                key={tier.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onChange({ ...config, budgetTier: tier.id })}
                className={`h-12 px-3 rounded-xl border text-xs sm:text-sm font-medium transition-[border-color,background-color,color,transform] duration-150 active:scale-[0.98] whitespace-nowrap tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)] ${
                  active
                    ? 'bg-[var(--accent-basil-solid)] border-[var(--accent-basil-solid)] text-white'
                    : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text)] hover:border-[var(--accent-basil-border)]'
                }`}
              >
                {tier.label}
              </button>
            );
          })}
        </div>

        {config.budgetTier === 'custom' && (
          <div className="max-w-xs space-y-1.5 pt-1">
            <label
              htmlFor="custom-budget-kes"
              className="text-xs font-medium text-[var(--text-muted)]"
            >
              Enter custom weekly budget (KES)
            </label>
            <input
              id="custom-budget-kes"
              type="number"
              min={500}
              max={100000}
              step={100}
              value={config.customBudgetKes ?? 5000}
              onChange={(e) =>
                onChange({
                  ...config,
                  customBudgetKes: Math.max(500, Number(e.target.value) || 500),
                })
              }
              className="w-full h-11 px-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-sm font-semibold tabular-nums text-[var(--text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-basil)]"
            />
          </div>
        )}
      </section>

      {/* Step 4: Meal Frequency */}
      <section className="space-y-3" aria-labelledby="step-meal-types">
        <div className="flex items-baseline justify-between">
          <h2
            id="step-meal-types"
            className="font-display text-base font-semibold text-[var(--text)]"
          >
            4. Which meals should we plan?
          </h2>
          <span className="text-xs text-[var(--text-muted)]">
            Select one or more
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {MEAL_TYPE_OPTIONS.map((opt) => {
            const active = config.mealTypes.includes(opt.id);
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                onClick={() => toggleMealType(opt.id)}
                className={`p-3.5 rounded-2xl border text-left transition-[border-color,background-color,transform] duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)] ${
                  active
                    ? 'bg-[var(--accent-basil-tint)] border-[var(--accent-basil-border)] text-[var(--text)]'
                    : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--accent-basil-border)] hover:text-[var(--text)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-sm font-semibold text-[var(--text)]">
                    {opt.label}
                  </span>
                  {active && (
                    <Check
                      className="h-4 w-4 text-[var(--accent-basil)] shrink-0"
                      strokeWidth={2.5}
                      aria-hidden="true"
                    />
                  )}
                </div>
                <p className="mt-1 text-xs text-[var(--text-muted)] leading-snug">
                  {opt.description}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Step 5: Dietary Filters */}
      <section className="space-y-3" aria-labelledby="step-dietary">
        <div className="flex items-baseline justify-between">
          <h2
            id="step-dietary"
            className="font-display text-base font-semibold text-[var(--text)]"
          >
            5. Dietary filters
          </h2>
          <span className="text-xs text-[var(--text-muted)]">Optional</span>
        </div>

        <div className="flex flex-wrap gap-2">
          {DIETARY_OPTIONS.map((filter) => {
            const active = config.dietaryFilters.includes(filter);
            return (
              <button
                key={filter}
                type="button"
                aria-pressed={active}
                onClick={() => toggleDietary(filter)}
                className={`inline-flex items-center gap-2 h-11 px-4 rounded-xl border text-sm font-medium transition-[border-color,background-color,color,transform] duration-150 active:scale-[0.98] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ember)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg)] ${
                  active
                    ? 'bg-[var(--accent-ember-tint)] border-[var(--accent-ember-border)] text-[var(--accent-ember)]'
                    : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--accent-ember-border)] hover:text-[var(--text)]'
                }`}
              >
                {active && (
                  <Check
                    className="h-3.5 w-3.5 text-[var(--accent-ember)]"
                    strokeWidth={2.5}
                    aria-hidden="true"
                  />
                )}
                <span>{DIETARY_LABELS[filter]}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Step 6: Kitchen Equipment */}
      <section className="space-y-3" aria-labelledby="step-appliances">
        <div className="flex items-baseline justify-between">
          <h2
            id="step-appliances"
            className="font-display text-base font-semibold text-[var(--text)]"
          >
            6. Kitchen equipment you own
          </h2>
          <span className="text-xs text-[var(--text-muted)]">
            Filters compatible recipes
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {APPLIANCE_OPTIONS.map((applianceId) => {
            const active = config.appliances.includes(applianceId);
            return (
              <button
                key={applianceId}
                type="button"
                aria-pressed={active}
                onClick={() => toggleAppliance(applianceId)}
                className={`relative flex flex-col items-center justify-center gap-2.5 p-5 rounded-2xl border text-center transition-[border-color,background-color,transform] duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ember)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg)] ${
                  active
                    ? 'bg-[var(--surface)] border-[var(--accent-ember-solid)] ring-1 ring-[var(--accent-ember-border)] shadow-[0_1px_2px_rgb(0_0_0/0.05)]'
                    : 'bg-[var(--surface)] border-[var(--border)] hover:border-[var(--accent-ember-border)]'
                }`}
              >
                {active && (
                  <span
                    className="absolute top-3 right-3 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--accent-ember-solid)] text-white"
                    aria-hidden="true"
                  >
                    <Check className="h-3 w-3" strokeWidth={2.5} />
                  </span>
                )}
                <ApplianceIllustration id={applianceId} active={active} />
                <span
                  className={`text-xs sm:text-sm font-medium leading-snug ${
                    active
                      ? 'text-[var(--accent-ember)] font-semibold'
                      : 'text-[var(--text)]'
                  }`}
                >
                  {APPLIANCE_LABELS[applianceId]}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Step 7: Kitchen Pantry Inventory (Deducted from Shopping List) */}
      <section className="space-y-3" aria-labelledby="step-pantry">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2
              id="step-pantry"
              className="font-display text-base font-semibold text-[var(--text)]"
            >
              7. Ingredients already in your kitchen
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Tap items you already have at home. We’ll exclude them from your
              Zucchini grocery basket and save this list for next week.
            </p>
          </div>
          {config.pantryInventory.length > 0 && (
            <span className="text-xs font-medium text-[var(--accent-basil)] tabular-nums">
              {config.pantryInventory.length} owned
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {PANTRY_PRESET_ITEMS.map((preset) => {
            const active = config.pantryInventory.includes(preset.catalogId);
            return (
              <button
                key={preset.catalogId}
                type="button"
                aria-pressed={active}
                onClick={() => togglePantryItem(preset.catalogId)}
                className={`inline-flex items-center gap-1.5 h-11 sm:h-10 px-3.5 rounded-xl border text-xs sm:text-sm font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)] ${
                  active
                    ? 'bg-[var(--accent-basil-tint)] border-[var(--accent-basil-border)] text-[var(--accent-basil)]'
                    : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {active && (
                  <Check className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
                )}
                <span>{preset.shortLabel}</span>
              </button>
            );
          })}

          {customOwnedPantryItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => togglePantryItem(item.id)}
              className="inline-flex items-center gap-1.5 h-11 sm:h-10 px-3.5 rounded-xl border bg-[var(--accent-basil-tint)] border-[var(--accent-basil-border)] text-[var(--accent-basil)] text-xs sm:text-sm font-medium whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)]"
            >
              <span>{item.name.split(' - ')[0]}</span>
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ))}
        </div>

        <div className="max-w-md space-y-2 pt-1">
          <div className="relative">
            <label htmlFor="pantry-search-input" className="sr-only">
              Add other pantry ingredients you already own
            </label>
            <Search
              className="h-4 w-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="pantry-search-input"
              type="search"
              value={pantryQuery}
              onChange={(e) => setPantryQuery(e.target.value)}
              placeholder="Search any other ingredient at home (e.g. rice, butter, honey)..."
              className="w-full h-11 pl-10 pr-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-xs sm:text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-basil)]"
            />
          </div>

          {pantrySearchResults.length > 0 && (
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] divide-y divide-[var(--border)] overflow-hidden">
              {pantrySearchResults.map((item) => {
                const owned = config.pantryInventory.includes(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      togglePantryItem(item.id);
                      setPantryQuery('');
                    }}
                    className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-left text-xs hover:bg-[var(--surface-elevated)] transition-colors"
                  >
                    <span className="text-[var(--text)] truncate">
                      {item.name}
                    </span>
                    <span className="inline-flex items-center gap-1 font-semibold text-[var(--accent-basil)] shrink-0">
                      {owned ? (
                        <>
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Owned</span>
                        </>
                      ) : (
                        <>
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Mark owned</span>
                        </>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[var(--accent-ember-border)] bg-[var(--accent-ember-tint)] px-4 py-3 text-sm text-[var(--accent-ember)]"
        >
          {error}
        </div>
      )}

      {/* Sticky Bottom Primary CTA */}
      <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-[var(--border)] bg-[var(--bg)]">
        <div className="mx-auto max-w-5xl px-4 py-3 flex items-center justify-between gap-4">
          <div className="hidden sm:block text-xs text-[var(--text-muted)] tabular-nums">
            <span className="font-medium text-[var(--text)]">
              {config.days} days
            </span>
            <span className="mx-1.5" aria-hidden="true">
              ·
            </span>
            <span>{config.householdSize}</span>
            <span className="mx-1.5" aria-hidden="true">
              ·
            </span>
            <span>
              {config.days * config.mealTypes.length} meals
            </span>
            <span className="mx-1.5" aria-hidden="true">
              ·
            </span>
            <span>Budget {formatKes(activeBudgetTarget)}</span>
          </div>
          <button
            type="button"
            disabled={isLoading}
            onClick={onGenerate}
            className="w-full sm:w-auto sm:min-w-64 h-12 px-6 rounded-xl bg-[var(--accent-basil-solid)] hover:bg-[var(--accent-basil-solid-hover)] active:scale-[0.98] disabled:opacity-80 text-white font-display font-semibold text-sm sm:text-base inline-flex items-center justify-center gap-2 shadow-[0_1px_2px_rgb(0_0_0/0.05)] transition-[background-color,transform] duration-150 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg)]"
          >
            {isLoading ? (
              <>
                <span
                  aria-hidden="true"
                  className="h-4 w-4 rounded-full border-2 border-white/30 border-t-white animate-spin"
                />
                <span>{LOADING_MESSAGES[loadingIdx]}</span>
              </>
            ) : (
              <>
                <span>Generate my menu</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
