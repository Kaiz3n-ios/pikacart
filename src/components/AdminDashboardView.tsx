import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  Check,
  DollarSign,
  Globe,
  Key,
  Lock,
  RefreshCw,
  ShoppingBag,
  TrendingUp,
} from 'lucide-react';
import type { AdminOverviewData } from '../types';
import { formatKes } from '../utils/catalogHelper';
import { getPostHogConfig, savePostHogConfig } from '../utils/posthogHelper';

interface AdminDashboardViewProps {
  onClose: () => void;
  onCatalogSynced?: () => void;
}

export function AdminDashboardView({
  onClose,
  onCatalogSynced,
}: AdminDashboardViewProps) {
  const [adminToken, setAdminToken] = useState<string>('');
  const [isConfigured, setIsConfigured] = useState<boolean | null>(null);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [syncingCatalog, setSyncingCatalog] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const [phConfig, setPhConfig] = useState(getPostHogConfig);
  const [apiKeyInput, setApiKeyInput] = useState(phConfig.apiKey);
  const [apiHostInput, setApiHostInput] = useState(phConfig.apiHost);
  const [savedMessage, setSavedMessage] = useState(false);
  const [activeTab, setActiveTab] = useState<'overview' | 'settings'>(
    'overview'
  );

  useEffect(() => {
    fetch('/api/admin/status')
      .then((r) => r.json())
      .then((data: { isConfigured?: boolean }) => {
        setIsConfigured(Boolean(data?.isConfigured));
      })
      .catch(() => setIsConfigured(true));
  }, []);

  const loadOverview = async (token: string) => {
    setLoadingOverview(true);
    try {
      const res = await fetch('/api/admin/overview', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        setAdminToken('');
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as AdminOverviewData;
        setOverview(data);
      }
    } finally {
      setLoadingOverview(false);
    }
  };

  useEffect(() => {
    if (adminToken) {
      void loadOverview(adminToken);
    }
  }, [adminToken]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError(null);
    try {
      const endpoint =
        isConfigured === false ? '/api/admin/bootstrap' : '/api/admin/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcodeInput }),
      });
      const data = (await res.json().catch(() => null)) as {
        token?: string;
        error?: string;
      } | null;
      if (!res.ok || !data?.token) {
        throw new Error(data?.error || 'Could not verify admin access.');
      }
      setIsConfigured(true);
      setAdminToken(data.token);
      setPasscodeInput('');
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Admin authentication failed.'
      );
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSyncCatalog = async () => {
    if (!adminToken) return;
    setSyncingCatalog(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/admin/catalog/sync', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const data = (await res.json().catch(() => null)) as {
        matchedCount?: number;
        updatedPriceCount?: number;
        outOfStockCount?: number;
        source?: 'zucchini_live' | 'local_catalog';
      } | null;
      if (res.ok && data) {
        setSyncMessage(
          data.source === 'zucchini_live'
            ? `Synced ${data.matchedCount ?? 145} SKUs from zucchini.co.ke (${data.updatedPriceCount ?? 0} price updates, ${data.outOfStockCount ?? 0} out of stock).`
            : `Verified ${data.matchedCount ?? 145} SKUs from local catalog snapshot (live store unavailable).`
        );
        onCatalogSynced?.();
        await loadOverview(adminToken);
      }
    } finally {
      setSyncingCatalog(false);
    }
  };

  const handleSavePostHog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    const res = await fetch('/api/admin/settings/posthog', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ apiKey: apiKeyInput, apiHost: apiHostInput }),
    });
    if (res.ok) {
      savePostHogConfig(apiKeyInput, apiHostInput);
      setPhConfig(getPostHogConfig());
      setSavedMessage(true);
      window.setTimeout(() => setSavedMessage(false), 3000);
    }
  };

  if (!adminToken) {
    return (
      <div className="max-w-md mx-auto pt-8 pb-16 space-y-6">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1.5 min-h-[44px] pr-2 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)] transition-colors rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to app</span>
        </button>

        <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 space-y-5">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-2xl bg-[var(--accent-basil-tint)] text-[var(--accent-basil)] flex items-center justify-center shrink-0">
              <Lock className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="font-display text-xl font-semibold text-[var(--text)]">
                {isConfigured === false
                  ? 'Set Up Admin Access'
                  : 'Admin Sign In'}
              </h1>
              <p className="text-xs text-[var(--text-muted)]">
                {isConfigured === false
                  ? 'First-run setup: claim your admin password once.'
                  : 'Enter your server admin passcode to view platform metrics.'}
              </p>
            </div>
          </div>

          <form onSubmit={handleAuthSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="admin-passcode-input"
                className="text-xs font-semibold text-[var(--text)]"
              >
                {isConfigured === false
                  ? 'Create admin password (min 8 chars)'
                  : 'Admin passcode'}
              </label>
              <input
                id="admin-passcode-input"
                type="password"
                required
                minLength={isConfigured === false ? 8 : 1}
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                placeholder="Enter passcode"
                className="w-full h-11 px-4 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] text-sm text-[var(--text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-basil)]"
              />
            </div>

            {authError && (
              <div
                role="alert"
                className="rounded-xl border border-[var(--accent-ember-border)] bg-[var(--accent-ember-tint)] px-3 py-2 text-xs text-[var(--accent-ember)]"
              >
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={authLoading}
              className="w-full h-11 px-5 rounded-xl bg-[var(--accent-basil-solid)] hover:bg-[var(--accent-basil-solid-hover)] disabled:opacity-60 text-white text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)]"
            >
              {authLoading
                ? 'Verifying...'
                : isConfigured === false
                  ? 'Claim admin access'
                  : 'Unlock Admin Dashboard'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-24 max-w-4xl mx-auto">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 min-h-[44px] pr-2 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)] mb-1 transition-colors duration-150 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to app</span>
          </button>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[var(--text)] text-balance">
            Admin & Analytics Dashboard
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Aggregated platform metrics, Zucchini referral tracking, and MVP catalog
            status.
          </p>
        </div>

        <div className="flex items-center gap-2 bg-[var(--surface)] border border-[var(--border)] p-1 rounded-xl">
          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            className={`min-h-[38px] px-4 rounded-lg text-xs font-semibold transition-colors duration-150 ${
              activeTab === 'overview'
                ? 'bg-[var(--accent-basil-solid)] text-white'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            Overview
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`min-h-[38px] px-4 rounded-lg text-xs font-semibold transition-colors duration-150 ${
              activeTab === 'settings'
                ? 'bg-[var(--accent-basil-solid)] text-white'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            PostHog & Catalog
          </button>
        </div>
      </div>

      {activeTab === 'overview' ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-2">
              <div className="flex items-center justify-between text-[var(--text-muted)]">
                <span className="text-xs font-medium">Menus Generated</span>
                <BarChart3
                  className="h-4 w-4 text-[var(--accent-basil)]"
                  aria-hidden="true"
                />
              </div>
              <div className="font-display text-2xl sm:text-3xl font-semibold text-[var(--text)] tabular-nums">
                {loadingOverview ? '...' : overview?.menusGenerated ?? 0}
              </div>
              <div className="text-xs text-[var(--text-muted)]">
                All-user server total
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-2">
              <div className="flex items-center justify-between text-[var(--text-muted)]">
                <span className="text-xs font-medium">Referral Checkouts</span>
                <ShoppingBag
                  className="h-4 w-4 text-[var(--accent-ember)]"
                  aria-hidden="true"
                />
              </div>
              <div className="font-display text-2xl sm:text-3xl font-semibold text-[var(--text)] tabular-nums">
                {overview?.checkoutClicks ?? 0}
              </div>
              <div className="text-xs text-[var(--text-muted)] tabular-nums">
                {overview?.confirmedOrders ?? 0} confirmed orders
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-2">
              <div className="flex items-center justify-between text-[var(--text-muted)]">
                <span className="text-xs font-medium">Total KES Routed</span>
                <DollarSign
                  className="h-4 w-4 text-[var(--accent-basil)]"
                  aria-hidden="true"
                />
              </div>
              <div className="font-display text-2xl sm:text-3xl font-semibold text-[var(--accent-basil)] tabular-nums">
                {formatKes(overview?.totalKesRouted ?? 0)}
              </div>
              <div className="text-xs text-[var(--text-muted)] tabular-nums">
                Commission: {formatKes(overview?.totalCommissionKes ?? 0)}
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-2">
              <div className="flex items-center justify-between text-[var(--text-muted)]">
                <span className="text-xs font-medium">Conversion Rate</span>
                <TrendingUp
                  className="h-4 w-4 text-[var(--accent-basil)]"
                  aria-hidden="true"
                />
              </div>
              <div className="font-display text-2xl sm:text-3xl font-semibold text-[var(--text)] tabular-nums">
                {overview?.conversionRate ?? 0}%
              </div>
              <div className="text-xs text-[var(--text-muted)] tabular-nums">
                Avg basket: {formatKes(overview?.avgOrderValueKes ?? 0)}
              </div>
            </div>
          </div>

          <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-base font-semibold text-[var(--text)]">
                Recent Zucchini Referral Handoffs
              </h2>
              <button
                type="button"
                onClick={() => loadOverview(adminToken)}
                className="h-10 px-3 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] text-xs font-medium text-[var(--text)] inline-flex items-center gap-1.5"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Refresh</span>
              </button>
            </div>

            {!overview || overview.recentReferrals.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                No referral checkouts recorded yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-[var(--border)] text-[var(--text-muted)]">
                      <th className="py-2 pr-3 font-semibold">Ref Code</th>
                      <th className="py-2 pr-3 font-semibold">Zone</th>
                      <th className="py-2 pr-3 font-semibold">Items</th>
                      <th className="py-2 pr-3 font-semibold">Basket KES</th>
                      <th className="py-2 pr-3 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {overview.recentReferrals.map((ref) => (
                      <tr key={ref.id} className="text-[var(--text)]">
                        <td className="py-2.5 pr-3 font-mono">
                          {ref.referralCode}
                        </td>
                        <td className="py-2.5 pr-3">{ref.deliveryZone}</td>
                        <td className="py-2.5 pr-3">{ref.itemsCount}</td>
                        <td className="py-2.5 pr-3 font-semibold">
                          {formatKes(ref.basketTotalKes)}
                        </td>
                        <td className="py-2.5 pr-3">
                          {ref.orderConfirmed
                            ? `Confirmed (${formatKes(ref.commissionKes)})`
                            : 'Referred'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Catalog Sync Card */}
          <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-semibold text-[var(--text)]">
                  Zucchini Nairobi Catalog
                </h2>
                <p className="text-xs text-[var(--text-muted)] mt-1 tabular-nums">
                  {overview?.catalogStats.inStock ?? 145} of{' '}
                  {overview?.catalogStats.total ?? 145} SKUs in stock
                  {overview?.catalogStats.lastSyncedAt
                    ? ` · Verified: ${new Date(
                        overview.catalogStats.lastSyncedAt
                      ).toLocaleString()}`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                disabled={syncingCatalog}
                onClick={handleSyncCatalog}
                className="h-11 px-4 rounded-xl bg-[var(--accent-basil-solid)] hover:bg-[var(--accent-basil-solid-hover)] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-2"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${syncingCatalog ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>
                  {syncingCatalog ? 'Refreshing...' : 'Refresh catalog snapshot'}
                </span>
              </button>
            </div>
            {syncMessage && (
              <p className="text-xs font-medium text-[var(--accent-basil)]">
                {syncMessage}
              </p>
            )}
          </div>

          {/* PostHog Settings */}
          <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 space-y-6">
            <div className="space-y-2">
              <h2 className="font-display text-lg font-semibold text-[var(--text)]">
                PostHog Analytics Integration
              </h2>
              <p className="text-sm text-[var(--text-muted)] leading-relaxed">
                Save your public PostHog project token (
                <code className="text-xs px-1.5 py-0.5 rounded bg-[var(--surface-elevated)]">
                  phc_...
                </code>
                ) to enable product analytics for all shoppers and server-side
                referral events.
              </p>
            </div>

            <form onSubmit={handleSavePostHog} className="space-y-4">
              <div className="space-y-2">
                <label
                  htmlFor="ph-api-key"
                  className="text-xs font-semibold text-[var(--text)] flex items-center gap-1.5"
                >
                  <Key
                    className="h-3.5 w-3.5 text-[var(--accent-basil)]"
                    aria-hidden="true"
                  />
                  <span>PostHog Project API Key</span>
                </label>
                <input
                  id="ph-api-key"
                  type="text"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder="phc_xxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                  className="w-full h-12 px-4 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-basil)]"
                />
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="ph-api-host"
                  className="text-xs font-semibold text-[var(--text)] flex items-center gap-1.5"
                >
                  <Globe
                    className="h-3.5 w-3.5 text-[var(--accent-basil)]"
                    aria-hidden="true"
                  />
                  <span>PostHog Host URL</span>
                </label>
                <input
                  id="ph-api-host"
                  type="text"
                  value={apiHostInput}
                  onChange={(e) => setApiHostInput(e.target.value)}
                  placeholder="https://app.posthog.com or https://eu.i.posthog.com"
                  className="w-full h-12 px-4 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-basil)]"
                />
              </div>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="submit"
                  className="h-12 px-6 rounded-xl bg-[var(--accent-basil-solid)] hover:bg-[var(--accent-basil-solid-hover)] text-white text-sm font-semibold transition-[background-color,transform] duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)]"
                >
                  Save PostHog credentials
                </button>

                {savedMessage && (
                  <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--accent-basil)]">
                    <Check className="h-4 w-4" aria-hidden="true" />
                    <span>Saved for all users</span>
                  </div>
                )}
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
