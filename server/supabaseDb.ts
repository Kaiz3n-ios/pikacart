import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AuthUser } from '../src/types.ts';
import type { PikaCartDb } from './dbTypes.ts';

function safeJsonParse(raw: string, fallback: unknown): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function asJsonString(value: unknown, fallback: string): string {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return fallback;
  return JSON.stringify(value);
}

export function createSupabaseDatabase(
  supabaseUrl: string,
  serviceRoleKey: string
): PikaCartDb {
  const normalizedUrl = supabaseUrl
    .trim()
    .replace(/\/rest\/v1\/?$/i, '')
    .replace(/\/+$/, '');
  const client: SupabaseClient = createClient(normalizedUrl, serviceRoleKey.trim(), {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  const nowIso = () => new Date().toISOString();

  return {
    healthCheck: async () => {
      const { error } = await client
        .from('app_settings')
        .select('key')
        .limit(1);
      return !error;
    },
    close: async () => {},
    getSetting: async (key) => {
      const { data, error } = await client
        .from('app_settings')
        .select('value')
        .eq('key', key)
        .maybeSingle();
      if (error || !data) return null;
      return typeof data.value === 'string' ? data.value : null;
    },
    setSetting: async (key, value) => {
      const { error } = await client.from('app_settings').upsert(
        {
          key,
          value,
          updated_at: nowIso(),
        },
        { onConflict: 'key' }
      );
      if (error) {
        throw new Error(`Supabase setSetting failed: ${error.message}`);
      }
    },
    setSettingIfMissing: async (key, value) => {
      const existing = await client
        .from('app_settings')
        .select('key')
        .eq('key', key)
        .maybeSingle();
      if (existing.data) return false;

      const { error } = await client.from('app_settings').insert({
        key,
        value,
        updated_at: nowIso(),
      });
      if (error) {
        if (error.code === '23505') return false;
        throw new Error(`Supabase setSettingIfMissing failed: ${error.message}`);
      }
      return true;
    },
    createUser: async ({ id, email, name, passwordHash, role = 'customer' }) => {
      const normalizedEmail = email.trim().toLowerCase();
      const trimmedName = name.trim();
      const { error } = await client.from('users').insert({
        id,
        email: normalizedEmail,
        name: trimmedName,
        password_hash: passwordHash,
        role,
        created_at: nowIso(),
      });
      if (error) {
        throw new Error(`Supabase createUser failed: ${error.message}`);
      }
      return { id, email: normalizedEmail, name: trimmedName, role };
    },
    findUserByEmail: async (email) => {
      const normalizedEmail = email.trim().toLowerCase();
      const { data, error } = await client
        .from('users')
        .select('id, email, name, password_hash, role')
        .eq('email', normalizedEmail)
        .maybeSingle();
      if (error || !data) return null;
      return {
        id: data.id as string,
        email: data.email as string,
        name: data.name as string,
        role: (data.role as 'customer' | 'admin') || 'customer',
        passwordHash: data.password_hash as string,
      };
    },
    findUserById: async (id) => {
      const { data, error } = await client
        .from('users')
        .select('id, email, name, role')
        .eq('id', id)
        .maybeSingle();
      if (error || !data) return null;
      return {
        id: data.id as string,
        email: data.email as string,
        name: data.name as string,
        role: ((data.role as string) || 'customer') as AuthUser['role'],
      };
    },
    saveUserPlan: async ({
      id,
      userId,
      name,
      configJson,
      mealsJson,
      savingsSummary,
      cartJson,
      manualQtyIdsJson,
    }) => {
      const { data: existing, error: lookupError } = await client
        .from('user_saved_plans')
        .select('user_id')
        .eq('id', id)
        .maybeSingle();
      if (lookupError) {
        throw new Error(`Supabase saveUserPlan lookup failed: ${lookupError.message}`);
      }
      if (existing && existing.user_id !== userId) {
        return false;
      }

      const payload = {
        name,
        config_json: safeJsonParse(configJson, {}),
        meals_json: safeJsonParse(mealsJson, []),
        savings_summary: savingsSummary,
        cart_json: safeJsonParse(cartJson, []),
        manual_qty_ids_json: safeJsonParse(manualQtyIdsJson, []),
      };

      if (existing) {
        const { data: updated, error } = await client
          .from('user_saved_plans')
          .update(payload)
          .eq('id', id)
          .eq('user_id', userId)
          .select('id');
        if (error) {
          throw new Error(`Supabase saveUserPlan failed: ${error.message}`);
        }
        return Array.isArray(updated) && updated.length > 0;
      }

      const { error } = await client.from('user_saved_plans').insert({
        id,
        user_id: userId,
        ...payload,
        created_at: nowIso(),
      });
      if (error) {
        if (error.code === '23505') {
          return false;
        }
        throw new Error(`Supabase saveUserPlan failed: ${error.message}`);
      }
      return true;
    },
    listUserPlans: async (userId) => {
      const { data, error } = await client
        .from('user_saved_plans')
        .select(
          'id, name, created_at, config_json, meals_json, savings_summary, cart_json, manual_qty_ids_json'
        )
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(20);
      if (error || !data) return [];
      return data.map((r) => ({
        id: r.id as string,
        name: r.name as string,
        savedAt: r.created_at as string,
        configJson: asJsonString(r.config_json, '{}'),
        mealsJson: asJsonString(r.meals_json, '[]'),
        savingsSummary: (r.savings_summary as string) || '',
        cartJson: asJsonString(r.cart_json, '[]'),
        manualQtyIdsJson: asJsonString(r.manual_qty_ids_json, '[]'),
      }));
    },
    deleteUserPlan: async (userId, planId) => {
      const { data, error } = await client
        .from('user_saved_plans')
        .delete()
        .eq('id', planId)
        .eq('user_id', userId)
        .select('id');
      if (error) return false;
      return Array.isArray(data) && data.length > 0;
    },
    getUserPantry: async (userId) => {
      const { data, error } = await client
        .from('user_pantry')
        .select('catalog_ids_json')
        .eq('user_id', userId)
        .maybeSingle();
      if (error || !data) return [];
      const raw =
        typeof data.catalog_ids_json === 'string'
          ? safeJsonParse(data.catalog_ids_json, [])
          : data.catalog_ids_json;
      return Array.isArray(raw)
        ? raw.filter((n): n is number => Number.isSafeInteger(n))
        : [];
    },
    setUserPantry: async (userId, catalogIds) => {
      const clean = Array.from(
        new Set(catalogIds.filter((n) => Number.isSafeInteger(n)))
      );
      const { error } = await client.from('user_pantry').upsert(
        {
          user_id: userId,
          catalog_ids_json: clean,
          updated_at: nowIso(),
        },
        { onConflict: 'user_id' }
      );
      if (error) {
        throw new Error(`Supabase setUserPantry failed: ${error.message}`);
      }
    },
    recordAnalyticsEvent: async ({
      id,
      eventType,
      sessionId = '',
      userId = '',
      payloadJson = '{}',
    }) => {
      const { error } = await client.from('analytics_events').insert({
        id,
        event_type: eventType,
        session_id: sessionId,
        user_id: userId,
        payload_json: safeJsonParse(payloadJson, {}),
        created_at: nowIso(),
      });
      if (error) {
        console.warn('Supabase recordAnalyticsEvent warning:', error.message);
      }
    },
    recordReferralClick: async ({
      id,
      referralCode,
      basketTotalKes,
      itemsCount,
      deliveryZone,
    }) => {
      const { error } = await client.from('referral_clicks').insert({
        id,
        referral_code: referralCode,
        basket_total_kes: Math.max(0, Math.round(basketTotalKes)),
        items_count: Math.max(0, Math.round(itemsCount)),
        delivery_zone: deliveryZone,
        order_confirmed: false,
        commission_kes: 0,
        created_at: nowIso(),
      });
      if (error && error.code !== '23505') {
        console.warn('Supabase recordReferralClick warning:', error.message);
      }
    },
    confirmReferralOrder: async (
      referralCode,
      orderId,
      orderTotalKes,
      commissionRate = 0.06
    ) => {
      const commissionKes = Math.max(
        0,
        Math.round(orderTotalKes * commissionRate)
      );
      const { data, error } = await client
        .from('referral_clicks')
        .update({
          order_confirmed: true,
          order_id: orderId,
          commission_kes: commissionKes,
        })
        .eq('referral_code', referralCode)
        .select('id');
      if (error) return false;
      return Array.isArray(data) && data.length > 0;
    },
    upsertCatalogOverride: async ({ catalogId, livePrice, inStock, syncedAt }) => {
      const { error } = await client.from('catalog_overrides').upsert(
        {
          catalog_id: catalogId,
          live_price: Math.round(livePrice),
          in_stock: inStock,
          synced_at: syncedAt,
        },
        { onConflict: 'catalog_id' }
      );
      if (error) {
        throw new Error(`Supabase upsertCatalogOverride failed: ${error.message}`);
      }
    },
    getCatalogOverrides: async () => {
      const { data, error } = await client
        .from('catalog_overrides')
        .select('catalog_id, live_price, in_stock, synced_at');
      const map = new Map<
        number,
        { livePrice: number; inStock: boolean; syncedAt: string }
      >();
      if (error || !data) return map;
      for (const r of data) {
        map.set(Number(r.catalog_id), {
          livePrice: Number(r.live_price),
          inStock: Boolean(r.in_stock),
          syncedAt: String(r.synced_at),
        });
      }
      return map;
    },
    getAdminOverview: async (totalCatalogCount) => {
      const [menuRes, refRes, oosRes, lastSyncSettingRes, lastOverrideSyncRes] =
        await Promise.all([
          client
            .from('analytics_events')
            .select('id', { count: 'exact', head: true })
            .eq('event_type', 'menu_generated'),
          client
            .from('referral_clicks')
            .select(
              'id, referral_code, basket_total_kes, items_count, delivery_zone, order_confirmed, commission_kes, created_at'
            )
            .order('created_at', { ascending: false }),
          client
            .from('catalog_overrides')
            .select('catalog_id', { count: 'exact', head: true })
            .eq('in_stock', false),
          client
            .from('app_settings')
            .select('value')
            .eq('key', 'last_catalog_sync')
            .maybeSingle(),
          client
            .from('catalog_overrides')
            .select('synced_at')
            .order('synced_at', { ascending: false })
            .limit(1)
            .maybeSingle(),
        ]);

      const menusGenerated = Number(menuRes.count || 0);
      const referrals = Array.isArray(refRes.data) ? refRes.data : [];
      const checkoutClicks = referrals.length;
      const totalKesRouted = referrals.reduce(
        (sum, r) => sum + Number(r.basket_total_kes || 0),
        0
      );
      const confirmedOrders = referrals.filter((r) =>
        Boolean(r.order_confirmed)
      ).length;
      const totalCommissionKes = referrals.reduce(
        (sum, r) => sum + Number(r.commission_kes || 0),
        0
      );
      const conversionRate =
        menusGenerated > 0
          ? Math.min(100, Math.round((checkoutClicks / menusGenerated) * 100))
          : 0;
      const avgOrderValueKes =
        checkoutClicks > 0 ? Math.round(totalKesRouted / checkoutClicks) : 0;

      return {
        menusGenerated,
        checkoutClicks,
        totalKesRouted,
        confirmedOrders,
        totalCommissionKes,
        conversionRate,
        avgOrderValueKes,
        catalogStats: {
          total: totalCatalogCount,
          inStock: Math.max(0, totalCatalogCount - Number(oosRes.count || 0)),
          lastSyncedAt:
            (lastSyncSettingRes.data?.value as string | undefined) ||
            (lastOverrideSyncRes.data?.synced_at as string | undefined) ||
            null,
        },
        recentReferrals: referrals.slice(0, 12).map((r) => ({
          id: String(r.id),
          referralCode: String(r.referral_code),
          basketTotalKes: Number(r.basket_total_kes || 0),
          itemsCount: Number(r.items_count || 0),
          deliveryZone: String(r.delivery_zone || 'westlands'),
          orderConfirmed: Boolean(r.order_confirmed),
          commissionKes: Number(r.commission_kes || 0),
          createdAt: String(r.created_at),
        })),
      };
    },
  };
}
