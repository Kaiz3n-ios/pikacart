import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const NETLIFY_API = 'https://api.netlify.com/api/v1';

const SECRET_KEYS = new Set([
  'GEMINI_API_KEY',
  'AUTH_SECRET',
  'ADMIN_PASSCODE',
  'SUPABASE_SERVICE_ROLE_KEY',
  'ZUCCHINI_WEBHOOK_SECRET',
]);

const DEFAULT_NON_SECRET_VALUES = {
  SUPABASE_URL: 'https://dchlqzklznscivlsssaw.supabase.co',
  VITE_POSTHOG_HOST: 'https://app.posthog.com',
  AWS_LAMBDA_JS_RUNTIME: 'nodejs22.x',
};

function readDeclaredEnvKeys() {
  const examplePath = path.resolve(process.cwd(), '.env.example');
  const keys = ['AWS_LAMBDA_JS_RUNTIME'];
  if (!fs.existsSync(examplePath)) {
    return keys;
  }
  const content = fs.readFileSync(examplePath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim();
      if (key && !keys.includes(key)) {
        keys.push(key);
      }
    }
  }
  return keys;
}

function normalizeSiteIdentifier(raw) {
  return raw
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '');
}

async function netlifyFetch(pathname, token, options = {}) {
  const res = await fetch(`${NETLIFY_API}${pathname}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      `Netlify API ${options.method || 'GET'} ${pathname} failed (${res.status}): ${errText.slice(0, 240)}`
    );
  }

  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function main() {
  const token = process.env.NETLIFY_AUTH_TOKEN?.trim() || '';
  const rawSiteId = process.env.NETLIFY_SITE_ID?.trim() || '';

  if (!token || !rawSiteId) {
    const msg =
      'Skipping Netlify env sync: NETLIFY_AUTH_TOKEN and NETLIFY_SITE_ID GitHub Secrets are not configured yet.';
    if (process.env.GITHUB_EVENT_NAME === 'workflow_dispatch') {
      console.error(msg);
      process.exit(1);
    }
    console.log(msg);
    return;
  }

  const lookupSiteId = normalizeSiteIdentifier(rawSiteId);
  const site = await netlifyFetch(
    `/sites/${encodeURIComponent(lookupSiteId)}`,
    token
  );
  const accountId = site?.account_id;
  const siteId = site?.id || lookupSiteId;
  if (!accountId) {
    throw new Error('Could not resolve Netlify account_id from site metadata.');
  }

  const existingVars =
    (await netlifyFetch(
      `/accounts/${encodeURIComponent(accountId)}/env?site_id=${encodeURIComponent(siteId)}`,
      token
    )) || [];

  const existingByKey = new Map(
    Array.isArray(existingVars) ? existingVars.map((v) => [v.key, v]) : []
  );

  const declaredKeys = readDeclaredEnvKeys();
  const siteUrl = (site?.ssl_url || site?.url || '').replace(/\/+$/, '');
  const resolvedAppUrl =
    process.env.APP_URL?.trim() && process.env.APP_URL?.trim() !== 'MY_APP_URL'
      ? process.env.APP_URL.trim().replace(/\/+$/, '')
      : siteUrl;

  if (resolvedAppUrl && process.env.GITHUB_ENV) {
    fs.appendFileSync(process.env.GITHUB_ENV, `APP_URL=${resolvedAppUrl}\n`);
  }

  const createdKeys = [];
  const updatedKeys = [];
  const skippedKeys = [];

  for (const key of declaredKeys) {
    const existing = existingByKey.get(key);
    let value = process.env[key]?.trim() || '';

    // Never overwrite placeholder values from .env.example
    if (value === 'MY_GEMINI_API_KEY' || value === 'MY_APP_URL') {
      value = '';
    }

    if (!value) {
      if (key === 'APP_URL' && resolvedAppUrl) {
        value = resolvedAppUrl;
      } else if (key in DEFAULT_NON_SECRET_VALUES) {
        value = DEFAULT_NON_SECRET_VALUES[key];
      } else if (key === 'AUTH_SECRET' && !existing) {
        value = crypto.randomBytes(32).toString('hex');
      }
    }

    if (!value) {
      skippedKeys.push(key);
      continue;
    }

    const isSecret = SECRET_KEYS.has(key);

    // Avoid redundant updates for non-secrets if already identical across configured contexts
    if (existing && !isSecret) {
      const hasSameValue =
        Array.isArray(existing.values) &&
        existing.values.length > 0 &&
        existing.values.some(
          (v) =>
            (v.context === 'all' || v.context === 'production') &&
            v.value === value
        );
      if (hasSameValue) {
        continue;
      }
    }

    try {
      if (existing) {
        const envItemPath = `/accounts/${encodeURIComponent(accountId)}/env/${encodeURIComponent(key)}?site_id=${encodeURIComponent(siteId)}`;
        try {
          // PUT replaces values cleanly (Netlify rejects context:"all" on PATCH when discrete contexts exist)
          await netlifyFetch(envItemPath, token, {
            method: 'PUT',
            body: JSON.stringify({
              key,
              values: [{ context: 'all', value }],
            }),
          });
        } catch {
          const targetContexts = Array.from(
            new Set(
              Array.isArray(existing.values) && existing.values.length > 0
                ? existing.values
                    .map((v) => v?.context)
                    .filter((c) => c && c !== 'all')
                : []
            )
          );
          const contextsToPatch =
            targetContexts.length > 0
              ? targetContexts
              : ['production', 'deploy-preview', 'branch-deploy', 'dev'];
          for (const ctx of contextsToPatch) {
            await netlifyFetch(envItemPath, token, {
              method: 'PATCH',
              body: JSON.stringify({
                context: ctx,
                value,
              }),
            });
          }
        }
        updatedKeys.push(key);
      } else {
        // Omit scopes and is_secret so creation succeeds on Netlify Starter/Free plans too
        await netlifyFetch(
          `/accounts/${encodeURIComponent(accountId)}/env?site_id=${encodeURIComponent(siteId)}`,
          token,
          {
            method: 'POST',
            body: JSON.stringify([
              {
                key,
                values: [{ context: 'all', value }],
              },
            ]),
          }
        );
        createdKeys.push(key);
      }
    } catch (err) {
      if (key === 'AWS_LAMBDA_JS_RUNTIME') {
        console.warn(
          'Optional AWS_LAMBDA_JS_RUNTIME override skipped by Netlify API:',
          err instanceof Error ? err.message : String(err)
        );
        continue;
      }
      throw err;
    }
  }

  console.log(
    JSON.stringify({
      created: createdKeys,
      updated: updatedKeys,
      skippedUnset: skippedKeys,
    })
  );

  if (
    createdKeys.length > 0 &&
    process.env.NETLIFY_SKIP_BUILD_TRIGGER !== 'true'
  ) {
    try {
      await netlifyFetch(
        `/sites/${encodeURIComponent(siteId)}/builds`,
        token,
        {
          method: 'POST',
          body: JSON.stringify({ clear_cache: false }),
        }
      );
      console.log('Triggered Netlify rebuild so newly created env vars take effect.');
    } catch (err) {
      console.warn(
        'Env vars synced, but triggering a Netlify rebuild returned a warning:',
        err instanceof Error ? err.message : String(err)
      );
    }
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
