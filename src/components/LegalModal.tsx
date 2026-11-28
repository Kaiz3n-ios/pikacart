import { useRef } from 'react';
import { X } from 'lucide-react';
import { useModalFocusTrap } from '../hooks/useModalFocusTrap';

interface LegalModalProps {
  open: boolean;
  onClose: () => void;
}

export function LegalModal({ open, onClose }: LegalModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useModalFocusTrap(open, dialogRef, onClose, closeBtnRef);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-lg max-h-[85vh] overflow-y-auto rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 space-y-5 shadow-[0_8px_24px_rgb(0_0_0/0.12)] focus:outline-none"
      >
        <div className="flex items-center justify-between gap-3 pb-3 border-b border-[var(--border)]">
          <h2
            id="legal-modal-title"
            className="font-display text-lg font-semibold text-[var(--text)]"
          >
            Terms, Privacy & Retailer Disclosure
          </h2>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close legal information"
            className="h-11 w-11 rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--surface-elevated)] hover:text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-4 text-xs sm:text-sm text-[var(--text-muted)] leading-relaxed">
          <section className="space-y-1">
            <h3 className="font-display text-sm font-semibold text-[var(--text)]">
              How PikaCart Works
            </h3>
            <p>
              PikaCart is free for shoppers. We plan meals around your food
              goals, budget, appliances, and pantry items, then prepare a synced
              grocery basket for Zucchini Food Market Nairobi.
            </p>
          </section>

          <section className="space-y-1">
            <h3 className="font-display text-sm font-semibold text-[var(--text)]">
              Retailer & Affiliate Disclosure
            </h3>
            <p>
              PikaCart does not hold inventory, process grocery payments, or
              fulfill deliveries directly. When you tap “Load cart on Zucchini”,
              you complete payment and Nairobi delivery scheduling directly with
              Zucchini Food Market. PikaCart may earn a referral commission on
              qualifying orders at zero additional cost to you.
            </p>
          </section>

          <section className="space-y-1">
            <h3 className="font-display text-sm font-semibold text-[var(--text)]">
              Privacy & Data Storage
            </h3>
            <p>
              Without an account, your meal preferences, saved weekly weeks, and
              pantry selections stay locally on your device. If you create an
              optional account, your saved weeks and pantry list sync securely to
              our server so you can access them across devices. Nutrition metrics
              are calculated estimates based on standard ingredient portions.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
