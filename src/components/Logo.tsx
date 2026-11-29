interface LogoProps {
  className?: string;
}

export function PikaCartLogo({ className = '' }: LogoProps) {
  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 aspect-square h-11 w-11 sm:h-12 sm:w-12 rounded-xl bg-white p-0.5 border border-[var(--border)] overflow-hidden ${className}`}
    >
      <img
        src="/logo-square.png"
        alt="PikaCart — Plan. Cook. Shop. Delivered."
        width={48}
        height={48}
        decoding="async"
        className="h-full w-full object-contain select-none"
      />
    </span>
  );
}
