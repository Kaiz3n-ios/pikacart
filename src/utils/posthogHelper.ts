import posthog from 'posthog-js';

const POSTHOG_KEY_STORAGE = 'pikacart_posthog_key';
const POSTHOG_HOST_STORAGE = 'pikacart_posthog_host';

const DEFAULT_POSTHOG_HOST = 'https://app.posthog.com';

export function sanitizePostHogHost(rawHost: string | undefined | null): string {
  const candidate = (rawHost || '').trim();
  if (!candidate) return DEFAULT_POSTHOG_HOST;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'https:') {
      return parsed.origin + parsed.pathname.replace(/\/+$/, '');
    }
  } catch {
    // Fallback to default host
  }
  return DEFAULT_POSTHOG_HOST;
}

let isInitialized = false;
let activeKey = '';
let activeHost = DEFAULT_POSTHOG_HOST;

export async function initPostHog(): Promise<boolean> {
  if (isInitialized) return true;
  try {
    const envKey = (import.meta.env?.VITE_POSTHOG_KEY as string | undefined)?.trim() || '';
    const envHost = sanitizePostHogHost(
      import.meta.env?.VITE_POSTHOG_HOST as string | undefined
    );

    let apiKey = envKey || localStorage.getItem(POSTHOG_KEY_STORAGE) || '';
    let apiHost = envKey
      ? envHost
      : sanitizePostHogHost(localStorage.getItem(POSTHOG_HOST_STORAGE) || envHost);

    if (!apiKey) {
      try {
        const res = await fetch('/api/config/public');
        if (res.ok) {
          const data = (await res.json()) as {
            posthogKey?: string;
            posthogHost?: string;
          };
          if (data.posthogKey) {
            apiKey = data.posthogKey;
            apiHost = sanitizePostHogHost(data.posthogHost);
          }
        }
      } catch {
        // Ignore offline config fetch error
      }
    }

    if (!apiKey) return false;

    activeKey = apiKey;
    activeHost = apiHost;
    posthog.init(apiKey, {
      api_host: apiHost,
      autocapture: true,
      capture_pageview: true,
      persistence: 'localStorage',
    });
    isInitialized = true;
    return true;
  } catch (err) {
    console.warn('PostHog initialization failed:', err);
    return false;
  }
}

export function getPostHogConfig(): {
  apiKey: string;
  apiHost: string;
  isConfigured: boolean;
} {
  try {
    const envKey = (import.meta.env?.VITE_POSTHOG_KEY as string | undefined)?.trim() || '';
    const apiKey =
      activeKey || envKey || localStorage.getItem(POSTHOG_KEY_STORAGE) || '';
    const apiHost = sanitizePostHogHost(
      activeHost || localStorage.getItem(POSTHOG_HOST_STORAGE)
    );
    return { apiKey, apiHost, isConfigured: isInitialized || Boolean(apiKey) };
  } catch {
    return {
      apiKey: activeKey,
      apiHost: sanitizePostHogHost(activeHost),
      isConfigured: isInitialized || Boolean(activeKey),
    };
  }
}

export function savePostHogConfig(apiKey: string, apiHost: string) {
  try {
    const cleanKey = apiKey.trim();
    const cleanHost = sanitizePostHogHost(apiHost);
    localStorage.setItem(POSTHOG_KEY_STORAGE, cleanKey);
    localStorage.setItem(POSTHOG_HOST_STORAGE, cleanHost);
    activeKey = cleanKey;
    activeHost = cleanHost;
    isInitialized = false;
    void initPostHog();
  } catch (err) {
    console.warn('Failed to save PostHog config:', err);
  }
}

const PII_KEYS = new Set(['email', 'name', 'phone', 'address', 'password']);

function sanitizeNonPiiProperties(
  props?: Record<string, unknown>
): Record<string, unknown> {
  if (!props) return {};
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
    if (PII_KEYS.has(key.toLowerCase())) continue;
    clean[key] = value;
  }
  return clean;
}

async function toPseudonymousId(rawId: string): Promise<string> {
  const input = `pikacart_uid:${rawId.trim()}`;
  if (typeof window !== 'undefined' && window.crypto?.subtle) {
    try {
      const encoded = new TextEncoder().encode(input);
      const hashBuf = await window.crypto.subtle.digest('SHA-256', encoded);
      const hex = Array.from(new Uint8Array(hashBuf), (b) =>
        b.toString(16).padStart(2, '0')
      ).join('');
      return `pk_${hex.slice(0, 24)}`;
    } catch {
      // Fallback to deterministic non-reversible hash below
    }
  }
  let h1 = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h1 ^= input.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return `pk_${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

export async function identifyUser(
  rawUserId: string,
  personProps?: Record<string, unknown>
): Promise<void> {
  if (!isInitialized || !rawUserId) return;
  try {
    const pseudonymousId = await toPseudonymousId(rawUserId);
    posthog.identify(pseudonymousId, sanitizeNonPiiProperties(personProps));
  } catch {
    // Ignore analytics errors
  }
}

export function resetIdentity(): void {
  try {
    if (isInitialized) {
      posthog.reset();
    }
  } catch {
    // Ignore analytics errors
  }
}

export function registerSuperProperties(
  properties: Record<string, unknown>
): void {
  try {
    if (isInitialized) {
      posthog.register(sanitizeNonPiiProperties(properties));
    }
  } catch {
    // Ignore analytics errors
  }
}

export function captureEvent(
  eventName: string,
  properties?: Record<string, unknown>
) {
  try {
    if (isInitialized) {
      posthog.capture(eventName, sanitizeNonPiiProperties(properties));
    }
  } catch {
    // Ignore analytics tracking errors
  }
}
