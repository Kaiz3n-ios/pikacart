import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchLiveZucchiniVariants } from '../server/zucchiniShopify.mjs';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(currentDir, '..');
const catalogPath = path.join(rootDir, 'src', 'data', 'catalog.json');

async function main() {
  const rawCatalog = fs.readFileSync(catalogPath, 'utf8');
  const catalog = JSON.parse(rawCatalog);
  if (!Array.isArray(catalog) || catalog.length === 0) {
    throw new Error('src/data/catalog.json is empty or invalid.');
  }

  const liveVariants = await fetchLiveZucchiniVariants();
  if (liveVariants.size === 0) {
    throw new Error('Received 0 variants from Zucchini live store.');
  }

  const syncedAt = new Date().toISOString();
  let matched = 0;
  let updatedNames = 0;
  let updatedUnits = 0;
  let updatedPrices = 0;
  let updatedImages = 0;
  let stockChanges = 0;
  const missingIds = [];

  const nextCatalog = catalog.map((item) => {
    const live = liveVariants.get(Number(item.id));
    if (!live) {
      missingIds.push({ id: item.id, name: item.name });
      const wasInStock = item.in_stock !== false;
      if (wasInStock) stockChanges++;
      return {
        ...item,
        in_stock: false,
        synced_at: wasInStock ? syncedAt : item.synced_at || syncedAt,
      };
    }

    matched++;
    let itemChanged = false;

    if (live.name && live.name !== item.name) {
      updatedNames++;
      itemChanged = true;
    }
    if (live.unit && live.unit !== item.unit) {
      updatedUnits++;
      itemChanged = true;
    }
    if (live.price !== item.price) {
      updatedPrices++;
      itemChanged = true;
    }
    const nextImg = live.img || item.img || '';
    if (nextImg !== (item.img || '')) {
      updatedImages++;
      itemChanged = true;
    }
    const prevStock = item.in_stock !== false;
    if (live.inStock !== prevStock) {
      stockChanges++;
      itemChanged = true;
    }

    return {
      id: item.id,
      name: live.name || item.name,
      cat: item.cat,
      unit: live.unit || item.unit,
      price: live.price,
      img: nextImg,
      in_stock: live.inStock,
      synced_at: itemChanged ? syncedAt : item.synced_at || syncedAt,
    };
  });

  const changedFieldsTotal =
    updatedNames + updatedUnits + updatedPrices + updatedImages + stockChanges;

  if (changedFieldsTotal > 0) {
    fs.writeFileSync(
      catalogPath,
      `${JSON.stringify(nextCatalog, null, 2)}\n`,
      'utf8'
    );
  }

  console.log(
    JSON.stringify(
      {
        status: changedFieldsTotal > 0 ? 'updated' : 'no_changes',
        totalCatalogItems: catalog.length,
        liveStoreVariants: liveVariants.size,
        matched,
        updatedNames,
        updatedUnits,
        updatedPrices,
        updatedImages,
        stockChanges,
        missingIdsCount: missingIds.length,
        missingIds,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error('Zucchini catalog sync failed:', err);
  process.exit(1);
});
