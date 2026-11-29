interface LogoProps {
  className?: string;
}

export function PikaCartLogo({ className = '' }: LogoProps) {
  return (
    <span
      className={`inline-flex items-center shrink-0 rounded-xl bg-white px-2 py-0.5 border border-[var(--border)] ${className}`}
    >
      <img
        src="/assets/aistudio/file_000000005be48211ba488e4fe2591959_fbac7af7.png"
        alt="PikaCart — Plan. Cook. Shop. Delivered."
        width={72}
        height={48}
        decoding="async"
        className="h-10 sm:h-11 w-auto object-contain select-none"
      />
    </span>
  );
}

