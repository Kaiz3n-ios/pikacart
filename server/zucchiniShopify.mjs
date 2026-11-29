const ZUCCHINI_ORIGIN = 'https://zucchini.co.ke';

export function normalizeZucchiniText(raw) {
  let s = String(raw || '')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s+/g, ' ')
    .trim();

  s = s
    .replace(/[.,;:\s-]+$/, '')
    .replace(/Corriander/gi, 'Coriander')
    .replace(/Spice1\b/gi, 'Spice')
    .replace(/Regiano/gi, 'Reggiano');

  const letters = s.replace(/[^a-zA-Z]/g, '');
  const upper = s.replace(/[^A-Z]/g, '');
  if (letters.length > 5 && upper.length / letters.length > 0.7) {
    s = s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase());
  }

  s = s.replace(/\b(\d+(?:\.\d+)?)\s*(?:kgs?|kilos?)\b/gi, (_, n) => `${n}kg`);
  s = s.replace(/\b(\d+(?:\.\d+)?)\s*(?:gms?|g)\b/gi, (_, n) => `${n}g`);
  s = s.replace(/\b(\d+(?:\.\d+)?)\s*ml\b/gi, (_, n) => `${n}ml`);
  s = s.replace(/\b(\d+(?:\.\d+)?)\s*l\b/gi, (_, n) => `${n}L`);
  s = s.replace(/\s+-\s*/g, ' - ').replace(/\s*-\s+/g, ' - ').replace(/\s+/g, ' ').trim();
  return s;
}

export function formatLiveProductName(title, variantTitle) {
  let t = normalizeZucchiniText(title);
  const vt = normalizeZucchiniText(variantTitle);
  if (vt && !/^default title$/i.test(vt)) {
    const normT = t.toLowerCase().replace(/\s+/g, '');
    const normVt = vt.toLowerCase().replace(/\s+/g, '');
    if (!normT.includes(normVt)) {
      if (/^(kg|kilo)$/i.test(vt) && /\bper kg\b/i.test(t)) {
        // already conveys per Kg
      } else if (/^bunch$/i.test(vt) && /\bper bunch\b/i.test(t)) {
        // already conveys per Bunch
      } else {
        t = `${t} - ${vt}`;
      }
    }
  }
  return t;
}

export function deriveCleanUnit(formattedName, variantTitle) {
  const vt = normalizeZucchiniText(variantTitle || '');
  if (vt && !/^default title$/i.test(vt)) {
    if (/^(kg|kilo)$/i.test(vt)) return '1kg';
    if (/^bunch$/i.test(vt)) return '1 bunch';
    return vt;
  }
  const m = formattedName.match(
    /(\d+(?:\.\d+)?\s*(?:kg|g|ml|l|pcs|pieces|pack))\b/i
  );
  if (m) return m[1].replace(/\s+/g, '');
  if (/per bunch/i.test(formattedName)) return '1 bunch';
  if (/per kg/i.test(formattedName)) return '1kg';
  if (/per piece/i.test(formattedName)) return '1 piece';
  return '1 pack';
}

function sanitizeHttpsImg(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

export async function fetchLiveZucchiniVariants(options = {}) {
  const maxPages = Math.min(25, Math.max(1, Number(options.maxPages) || 20));
  const timeoutMs = Math.min(20000, Math.max(2000, Number(options.timeoutMs) || 12000));
  const variantsById = new Map();

  for (let page = 1; page <= maxPages; page++) {
    const endpoint = new URL('/products.json', ZUCCHINI_ORIGIN);
    endpoint.searchParams.set('limit', '250');
    endpoint.searchParams.set('page', String(page));

    if (endpoint.protocol !== 'https:' || endpoint.hostname !== 'zucchini.co.ke') {
      throw new Error('Blocked unexpected Zucchini endpoint URL.');
    }

    const res = await fetch(endpoint.toString(), {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'PikaCart-Catalog-Sync/1.0 (+https://zucchini.co.ke)',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      throw new Error(`Zucchini store returned HTTP ${res.status} on page ${page}`);
    }

    const payload = await res.json();
    const products = Array.isArray(payload?.products) ? payload.products : [];
    if (products.length === 0) break;

    for (const product of products) {
      if (!product || typeof product !== 'object') continue;
      const images = Array.isArray(product.images) ? product.images : [];
      const fallbackImg = sanitizeHttpsImg(images[0]?.src);
      const variants = Array.isArray(product.variants) ? product.variants : [];

      for (const variant of variants) {
        if (!variant || typeof variant !== 'object') continue;
        const id = Number(variant.id);
        if (!Number.isSafeInteger(id) || id <= 0) continue;

        const price = Math.round(Number.parseFloat(String(variant.price || '0')));
        if (!Number.isFinite(price) || price <= 0) continue;

        const variantImg =
          sanitizeHttpsImg(variant.featured_image?.src) || fallbackImg;
        const title = String(product.title || '');
        const variantTitle = String(variant.title || 'Default Title');
        const name = formatLiveProductName(title, variantTitle);
        const unit = deriveCleanUnit(name, variantTitle);

        variantsById.set(id, {
          id,
          name,
          unit,
          price,
          inStock: Boolean(variant.available),
          img: variantImg,
          handle: typeof product.handle === 'string' ? product.handle : '',
        });
      }
    }

    if (products.length < 250) break;
  }

  return variantsById;
}
