import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AuthUser } from '../src/types.ts';
import type { PikaCartDb } from './dbTypes.ts';

export type { PikaCartDb } from './dbTypes.ts';

export function createDatabase(dbPath?: string): PikaCartDb {
  const isServerless = Boolean(
    process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NETLIFY
  );
  const targetPath =
    dbPath ||
    process.env.PIKACART_DB_PATH ||
    (isServerless
      ? path.join('/tmp', 'pikacart.db')
      : path.resolve(process.cwd(), 'data', 'pikacart.db'));

  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }

  const db = new DatabaseSync(targetPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'customer',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_saved_plans (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      config_json TEXT NOT NULL,
      meals_json TEXT NOT NULL,
      savings_summary TEXT NOT NULL,
      cart_json TEXT NOT NULL,
      manual_qty_ids_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_pantry (
      user_id TEXT PRIMARY KEY,
      catalog_ids_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS analytics_events (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      session_id TEXT,
      user_id TEXT,
      payload_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS referral_clicks (
      id TEXT PRIMARY KEY,
      referral_code TEXT NOT NULL UNIQUE,
      basket_total_kes INTEGER NOT NULL,
      items_count INTEGER NOT NULL,
      delivery_zone TEXT NOT NULL,
      order_confirmed INTEGER NOT NULL DEFAULT 0,
      order_id TEXT,
      commission_kes INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS catalog_overrides (
      catalog_id INTEGER PRIMARY KEY,
      live_price INTEGER NOT NULL,
      in_stock INTEGER NOT NULL DEFAULT 1,
      synced_at TEXT NOT NULL
    );
  `);

  const nowIso = () => new Date().toISOString();

  return {
    healthCheck: async () => {
      try {
        db.prepare('SELECT 1').get();
        return true;
      } catch {
        return false;
      }
    },
    close: async () => db.close(),
    getSetting: async (key) => {
      const row = db
        .prepare('SELECT value FROM app_settings WHERE key = ?')
        .get(key) as { value: string } | undefined;
      return row ? row.value : null;
    },
    setSetting: async (key, value) => {
      db.prepare(
        `INSERT INTO app_settings (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).run(key, value, nowIso());
    },
    setSettingIfMissing: async (key, value) => {
      const res = db
        .prepare(
          `INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)`
        )
        .run(key, value, nowIso());
      return Number(res.changes) > 0;
    },
    createUser: async ({ id, email, name, passwordHash, role = 'customer' }) => {
      const normalizedEmail = email.trim().toLowerCase();
      db.prepare(
        `INSERT INTO users (id, email, name, password_hash, role, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(id, normalizedEmail, name.trim(), passwordHash, role, nowIso());
      return { id, email: normalizedEmail, name: name.trim(), role };
    },
    findUserByEmail: async (email) => {
      const normalizedEmail = email.trim().toLowerCase();
      const row = db
        .prepare(
          `SELECT id, email, name, password_hash, role FROM users WHERE email = ?`
        )
        .get(normalizedEmail) as
        | {
            id: string;
            email: string;
            name: string;
            password_hash: string;
            role: 'customer' | 'admin';
          }
        | undefined;
      if (!row) return null;
      return {
        id: row.id,
        email: row.email,
        name: row.name,
        role: row.role,
        passwordHash: row.password_hash,
      };
    },
    findUserById: async (id) => {
      const row = db
        .prepare(`SELECT id, email, name, role FROM users WHERE id = ?`)
        .get(id) as AuthUser | undefined;
      return row || null;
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
      const existing = db
        .prepare(`SELECT user_id FROM user_saved_plans WHERE id = ?`)
        .get(id) as { user_id: string } | undefined;
      if (existing && existing.user_id !== userId) {
        return false;
      }

      const res = db
        .prepare(
          `INSERT INTO user_saved_plans (id, user_id, name, config_json, meals_json, savings_summary, cart_json, manual_qty_ids_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             config_json = excluded.config_json,
             meals_json = excluded.meals_json,
             savings_summary = excluded.savings_summary,
             cart_json = excluded.cart_json,
             manual_qty_ids_json = excluded.manual_qty_ids_json
           WHERE user_saved_plans.user_id = excluded.user_id`
        )
        .run(
          id,
          userId,
          name,
          configJson,
          mealsJson,
          savingsSummary,
          cartJson,
          manualQtyIdsJson,
          nowIso()
        );
      return Number(res.changes) > 0;
    },
    listUserPlans: async (userId) => {
      const rows = db
        .prepare(
          `SELECT id, name, created_at, config_json, meals_json, savings_summary, cart_json, manual_qty_ids_json
           FROM user_saved_plans WHERE user_id = ? ORDER BY created_at DESC LIMIT 20`
        )
        .all(userId) as Array<{
        id: string;
        name: string;
        created_at: string;
        config_json: string;
        meals_json: string;
        savings_summary: string;
        cart_json: string;
        manual_qty_ids_json: string;
      }>;
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        savedAt: r.created_at,
        configJson: r.config_json,
        mealsJson: r.meals_json,
        savingsSummary: r.savings_summary,
        cartJson: r.cart_json,
        manualQtyIdsJson: r.manual_qty_ids_json,
      }));
    },
    deleteUserPlan: async (userId, planId) => {
      const res = db
        .prepare(`DELETE FROM user_saved_plans WHERE id = ? AND user_id = ?`)
        .run(planId, userId);
      return Number(res.changes) > 0;
    },
    getUserPantry: async (userId) => {
      const row = db
        .prepare(`SELECT catalog_ids_json FROM user_pantry WHERE user_id = ?`)
        .get(userId) as { catalog_ids_json: string } | undefined;
      if (!row) return [];
      try {
        const parsed = JSON.parse(row.catalog_ids_json);
        return Array.isArray(parsed)
          ? parsed.filter((n): n is number => Number.isSafeInteger(n))
          : [];
      } catch {
        return [];
      }
    },
    setUserPantry: async (userId, catalogIds) => {
      const clean = Array.from(
        new Set(catalogIds.filter((n) => Number.isSafeInteger(n)))
      );
      db.prepare(
        `INSERT INTO user_pantry (user_id, catalog_ids_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET catalog_ids_json = excluded.catalog_ids_json, updated_at = excluded.updated_at`
      ).run(userId, JSON.stringify(clean), nowIso());
    },
    recordAnalyticsEvent: async ({
      id,
      eventType,
      sessionId = '',
      userId = '',
      payloadJson = '{}',
    }) => {
      db.prepare(
        `INSERT INTO analytics_events (id, event_type, session_id, user_id, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(id, eventType, sessionId, userId, payloadJson, nowIso());
    },
    recordReferralClick: async ({
      id,
      referralCode,
      basketTotalKes,
      itemsCount,
      deliveryZone,
    }) => {
      db.prepare(
        `INSERT INTO referral_clicks (id, referral_code, basket_total_kes, items_count, delivery_zone, order_confirmed, commission_kes, created_at)
         VALUES (?, ?, ?, ?, ?, 0, 0, ?)`
      ).run(
        id,
        referralCode,
        Math.max(0, Math.round(basketTotalKes)),
        Math.max(0, Math.round(itemsCount)),
        deliveryZone,
        nowIso()
      );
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
      const res = db
        .prepare(
          `UPDATE referral_clicks
           SET order_confirmed = 1, order_id = ?, commission_kes = ?
           WHERE referral_code = ?`
        )
        .run(orderId, commissionKes, referralCode);
      return Number(res.changes) > 0;
    },
    upsertCatalogOverride: async ({ catalogId, livePrice, inStock, syncedAt }) => {
      db.prepare(
        `INSERT INTO catalog_overrides (catalog_id, live_price, in_stock, synced_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(catalog_id) DO UPDATE SET
           live_price = excluded.live_price,
           in_stock = excluded.in_stock,
           synced_at = excluded.synced_at`
      ).run(catalogId, Math.round(livePrice), inStock ? 1 : 0, syncedAt);
    },
    getCatalogOverrides: async () => {
      const rows = db
        .prepare(
          `SELECT catalog_id, live_price, in_stock, synced_at FROM catalog_overrides`
        )
        .all() as Array<{
        catalog_id: number;
        live_price: number;
        in_stock: number;
        synced_at: string;
      }>;
      const map = new Map<
        number,
        { livePrice: number; inStock: boolean; syncedAt: string }
      >();
      for (const r of rows) {
        map.set(r.catalog_id, {
          livePrice: r.live_price,
          inStock: r.in_stock === 1,
          syncedAt: r.synced_at,
        });
      }
      return map;
    },
    getAdminOverview: async (totalCatalogCount) => {
      const menuRow = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM analytics_events WHERE event_type = 'menu_generated'`
        )
        .get() as { cnt: number };
      const refAgg = db
        .prepare(
          `SELECT
             COUNT(*) AS clicks,
             COALESCE(SUM(basket_total_kes), 0) AS total_kes,
             COALESCE(SUM(order_confirmed), 0) AS confirmed_orders,
             COALESCE(SUM(commission_kes), 0) AS total_commission
           FROM referral_clicks`
        )
        .get() as {
        clicks: number;
        total_kes: number;
        confirmed_orders: number;
        total_commission: number;
      };
      const outOfStockRow = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM catalog_overrides WHERE in_stock = 0`
        )
        .get() as { cnt: number };
      const syncRow = db
        .prepare(`SELECT MAX(synced_at) AS last_sync FROM catalog_overrides`)
        .get() as { last_sync: string | null };
      const lastManualSync = db
        .prepare(`SELECT value FROM app_settings WHERE key = 'last_catalog_sync'`)
        .get() as { value: string } | undefined;

      const recentRows = db
        .prepare(
          `SELECT id, referral_code, basket_total_kes, items_count, delivery_zone, order_confirmed, commission_kes, created_at
           FROM referral_clicks
           ORDER BY created_at DESC
           LIMIT 12`
        )
        .all() as Array<{
        id: string;
        referral_code: string;
        basket_total_kes: number;
        items_count: number;
        delivery_zone: string;
        order_confirmed: number;
        commission_kes: number;
        created_at: string;
      }>;

      const menusGenerated = Number(menuRow?.cnt || 0);
      const checkoutClicks = Number(refAgg?.clicks || 0);
      const totalKesRouted = Number(refAgg?.total_kes || 0);
      const confirmedOrders = Number(refAgg?.confirmed_orders || 0);
      const totalCommissionKes = Number(refAgg?.total_commission || 0);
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
          inStock: Math.max(0, totalCatalogCount - Number(outOfStockRow?.cnt || 0)),
          lastSyncedAt: lastManualSync?.value || syncRow?.last_sync || null,
        },
        recentReferrals: recentRows.map((r) => ({
          id: r.id,
          referralCode: r.referral_code,
          basketTotalKes: r.basket_total_kes,
          itemsCount: r.items_count,
          deliveryZone: r.delivery_zone,
          orderConfirmed: r.order_confirmed === 1,
          commissionKes: r.commission_kes,
          createdAt: r.created_at,
        })),
      };
    },
  };
}
