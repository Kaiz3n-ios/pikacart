import type { CatalogItem } from '../src/types.ts';
import type { PikaCartDb } from './dbTypes.ts';

export function getEffectiveCatalog(
  baseCatalog: CatalogItem[],
  _db: PikaCartDb
): CatalogItem[] {
  return baseCatalog.map((item) => ({
    ...item,
    in_stock: item.in_stock !== false,
  }));
}

export async function syncCatalogFromZucchini(
  baseCatalog: CatalogItem[],
  db: PikaCartDb
): Promise<{
  syncedAt: string;
  matchedCount: number;
  updatedPriceCount: number;
  outOfStockCount: number;
  source: 'local_catalog';
}> {
  const syncedAt = new Date().toISOString();
  await db.setSetting('last_catalog_sync', syncedAt);

  return {
    syncedAt,
    matchedCount: baseCatalog.length,
    updatedPriceCount: 0,
    outOfStockCount: baseCatalog.filter((c) => c.in_stock === false).length,
    source: 'local_catalog',
  };
}
