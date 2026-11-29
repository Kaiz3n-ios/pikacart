import type { CatalogItem } from '../src/types.ts';
import type { PikaCartDb } from './dbTypes.ts';
import { fetchLiveZucchiniVariants } from './zucchiniShopify.mjs';

export interface LiveZucchiniVariant {
  id: number;
  name: string;
  unit: string;
  price: number;
  inStock: boolean;
  img: string;
  handle: string;
}

export async function getEffectiveCatalog(
  baseCatalog: CatalogItem[],
  db: PikaCartDb
): Promise<CatalogItem[]> {
  const overrides = await db.getCatalogOverrides();
  return baseCatalog.map((item) => {
    const override = overrides.get(item.id);
    if (!override) {
      return {
        ...item,
        in_stock: item.in_stock !== false,
      };
    }
    return {
      ...item,
      price:
        Number.isFinite(override.livePrice) && override.livePrice > 0
          ? Math.round(override.livePrice)
          : item.price,
      in_stock: override.inStock,
      synced_at: override.syncedAt || item.synced_at,
    };
  });
}

export async function syncCatalogFromZucchini(
  baseCatalog: CatalogItem[],
  db: PikaCartDb,
  fetchLiveVariantsFn: () => Promise<Map<number, LiveZucchiniVariant>> = fetchLiveZucchiniVariants
): Promise<{
  syncedAt: string;
  matchedCount: number;
  updatedPriceCount: number;
  outOfStockCount: number;
  source: 'zucchini_live' | 'local_catalog';
}> {
  const syncedAt = new Date().toISOString();

  try {
    const liveVariants = await fetchLiveVariantsFn();
    if (liveVariants.size > 0) {
      const existingOverrides = await db.getCatalogOverrides();
      let matchedCount = 0;
      let updatedPriceCount = 0;
      let outOfStockCount = 0;
      const pendingUpserts: Array<{
        catalogId: number;
        livePrice: number;
        inStock: boolean;
        syncedAt: string;
      }> = [];

      for (const item of baseCatalog) {
        const live = liveVariants.get(item.id);
        const existing = existingOverrides.get(item.id);
        const currentPrice = existing ? existing.livePrice : item.price;
        const currentStock = existing
          ? existing.inStock
          : item.in_stock !== false;

        if (!live) {
          outOfStockCount++;
          if (currentStock) {
            pendingUpserts.push({
              catalogId: item.id,
              livePrice: currentPrice,
              inStock: false,
              syncedAt,
            });
          }
          continue;
        }

        matchedCount++;
        if (!live.inStock) outOfStockCount++;
        if (live.price !== currentPrice) updatedPriceCount++;

        if (live.price !== currentPrice || live.inStock !== currentStock) {
          pendingUpserts.push({
            catalogId: item.id,
            livePrice: live.price,
            inStock: live.inStock,
            syncedAt,
          });
        }
      }

      for (let i = 0; i < pendingUpserts.length; i += 15) {
        const batch = pendingUpserts.slice(i, i + 15);
        await Promise.all(batch.map((ov) => db.upsertCatalogOverride(ov)));
      }

      await db.setSetting('last_catalog_sync', syncedAt);

      return {
        syncedAt,
        matchedCount,
        updatedPriceCount,
        outOfStockCount,
        source: 'zucchini_live',
      };
    }
  } catch (err) {
    console.warn('Live Zucchini catalog sync fallback triggered:', err);
  }

  const effective = await getEffectiveCatalog(baseCatalog, db);
  await db.setSetting('last_catalog_sync', syncedAt);

  return {
    syncedAt,
    matchedCount: effective.length,
    updatedPriceCount: 0,
    outOfStockCount: effective.filter((c) => c.in_stock === false).length,
    source: 'local_catalog',
  };
}
