import { useRef, useState } from 'react';
import { Eye, EyeOff, KeyRound, LogOut, UserCheck, X } from 'lucide-react';
import type { AuthUser } from '../types';
import { useModalFocusTrap } from '../hooks/useModalFocusTrap';

interface PasswordCredentialConstructor {
  new (data: { id: string; password: string; name?: string }): Credential;
}

function generateStrongPassword(length = 14): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%&*?';
  const all = upper + lower + digits + symbols;

  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);

  const chars = [
    upper[bytes[0] % upper.length],
    lower[bytes[1] % lower.length],
    digits[bytes[2] % digits.length],
    symbols[bytes[3] % symbols.length],
  ];

  for (let i = 4; i < length; i++) {
    chars.push(all[bytes[i] % all.length]);
  }

  for (let i = chars.length - 1; i > 0; i--) {
    const swapBytes = new Uint32Array(1);
    crypto.getRandomValues(swapBytes);
    const j = swapBytes[0] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }

  return chars.join('');
}

interface AccountModalProps {
  open: boolean;
  user: AuthUser | null;
  onClose: () => void;
  onAuthenticated: (user: AuthUser, token: string) => void;
  onLogout: () => void;
}

export function AccountModal({
  open,
  user,
  onClose,
  onAuthenticated,
  onLogout,
}: AccountModalProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);

  useModalFocusTrap(open, dialogRef, onClose, closeBtnRef);

  if (!open) return null;

  const handleSuggestPassword = () => {
    const suggested = generateStrongPassword(14);
    setPassword(suggested);
    setShowPassword(true);
    setError(null);
    passwordInputRef.current?.focus();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const submittedEmail = email.trim().toLowerCase();
    const submittedPassword = password;
    try {
      const endpoint =
        mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const payload =
        mode === 'register'
          ? { name, email: submittedEmail, password: submittedPassword }
          : { email: submittedEmail, password: submittedPassword };
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => null)) as {
        user?: AuthUser;
        token?: string;
        error?: string;
      } | null;
      if (!res.ok || !data?.user || !data?.token) {
        throw new Error(data?.error || 'Could not sign in.');
      }

      try {
        const win = window as Window & {
          PasswordCredential?: PasswordCredentialConstructor;
        };
        if (win.PasswordCredential && navigator.credentials?.store) {
          const cred = new win.PasswordCredential({
            id: data.user.email || submittedEmail,
            password: submittedPassword,
            name: data.user.name,
          });
          void navigator.credentials.store(cred).catch(() => {});
        }
      } catch {
        // Ignore if browser does not support Credential Management API
      }

      onAuthenticated(data.user, data.token);
      setPassword('');
      setShowPassword(false);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Authentication failed.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-md rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 space-y-5 shadow-[0_8px_24px_rgb(0_0_0/0.12)] focus:outline-none"
      >
        <div className="flex items-center justify-between gap-3">
          <h2
            id="account-modal-title"
            className="font-display text-lg font-semibold text-[var(--text)]"
          >
            {user ? 'Your PikaCart Account' : 'Sync Saved Plans & Pantry'}
          </h2>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close account modal"
            className="h-11 w-11 rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--surface-elevated)] hover:text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {user ? (
          <div className="space-y-4">
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4 flex items-center gap-3">
              <div className="h-10 w-10 rounded-xl bg-[var(--accent-basil-tint)] text-[var(--accent-basil)] flex items-center justify-center shrink-0">
                <UserCheck className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="font-display text-sm font-semibold text-[var(--text)] truncate">
                  {user.name}
                </div>
                <div className="text-xs text-[var(--text-muted)] truncate">
                  {user.email}
                </div>
              </div>
            </div>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              Your saved weekly menus and kitchen pantry staples are synced to
              your account across devices.
            </p>
            <button
              type="button"
              onClick={() => {
                onLogout();
                onClose();
              }}
              className="w-full h-11 px-4 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] hover:border-[var(--accent-ember-border)] text-sm font-semibold text-[var(--accent-ember)] inline-flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ember)]"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)]">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                  mode === 'login'
                    ? 'bg-[var(--accent-basil-solid)] text-white'
                    : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                  mode === 'register'
                    ? 'bg-[var(--accent-basil-solid)] text-white'
                    : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                Create account
              </button>
            </div>

            <form
              onSubmit={handleSubmit}
              method="post"
              autoComplete="on"
              className="space-y-3"
            >
              {mode === 'register' && (
                <div className="space-y-1">
                  <label
                    htmlFor="acc-name"
                    className="text-xs font-semibold text-[var(--text)]"
                  >
                    Name
                  </label>
                  <input
                    id="acc-name"
                    name="name"
                    type="text"
                    autoComplete="name"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Wanjiku Kamau"
                    className="w-full h-11 px-3.5 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] text-sm text-[var(--text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-basil)]"
                  />
                </div>
              )}

              <div className="space-y-1">
                <label
                  htmlFor="acc-email"
                  className="text-xs font-semibold text-[var(--text)]"
                >
                  Email
                </label>
                <input
                  id="acc-email"
                  name="email"
                  type="email"
                  inputMode="email"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full h-11 px-3.5 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] text-sm text-[var(--text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-basil)]"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="acc-password"
                    className="text-xs font-semibold text-[var(--text)]"
                  >
                    Password
                  </label>
                  {mode === 'register' && (
                    <button
                      type="button"
                      onClick={handleSuggestPassword}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-basil)] hover:underline underline-offset-2 rounded px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)]"
                    >
                      <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Suggest password</span>
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    ref={passwordInputRef}
                    id="acc-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={
                      mode === 'register' ? 'new-password' : 'current-password'
                    }
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 8 characters"
                    className="w-full h-11 pl-3.5 pr-11 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] text-sm text-[var(--text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-basil)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    className="absolute right-1 top-1/2 -translate-y-1/2 h-9 w-9 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)]"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-[var(--accent-ember-border)] bg-[var(--accent-ember-tint)] px-3 py-2 text-xs text-[var(--accent-ember)]"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 px-5 rounded-xl bg-[var(--accent-basil-solid)] hover:bg-[var(--accent-basil-solid-hover)] disabled:opacity-60 text-white text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)]"
              >
                {submitting
                  ? 'Please wait...'
                  : mode === 'register'
                    ? 'Create account & sync'
                    : 'Sign in & sync'}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
