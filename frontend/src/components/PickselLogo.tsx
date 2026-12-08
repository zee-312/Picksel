"use client";

interface PickselLogoProps {
  theme?: "light" | "dark";
  size?: number;
  showWordmark?: boolean;
  subtitle?: string;
}

/**
 * Picksel "Optical Aperture-Pixel" bespoke brand mark.
 * Open viewfinder corner brackets framing a 2x2 pixel matrix with an elevated
 * Optical Vermilion picked pixel — encodes Pick + Pixel + Camera without a generic letter.
 */
export function PickselLogo({
  theme = "dark",
  size = 28,
  showWordmark = true,
  subtitle,
}: PickselLogoProps) {
  const ink = theme === "light" ? "#161513" : "#F4F1EA";
  const accent = theme === "light" ? "#D94B26" : "#E05A34";
  const subColor = theme === "light" ? "text-[#6E6960]" : "text-[#8E8880]";

  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        {/* Top-left viewfinder bracket */}
        <path d="M3 12V3H12" stroke={ink} strokeWidth="2.2" strokeLinecap="square" />
        {/* Bottom-right viewfinder bracket */}
        <path d="M29 20V29H20" stroke={ink} strokeWidth="2.2" strokeLinecap="square" />
        {/* 2x2 aperture-pixel matrix */}
        <rect x="7" y="7.5" width="7.2" height="7.2" rx="1.4" fill={ink} fillOpacity="0.28" />
        <rect x="7" y="16.8" width="7.2" height="7.2" rx="1.4" fill={ink} />
        <rect x="16.3" y="16.8" width="7.2" height="7.2" rx="1.4" fill={ink} fillOpacity="0.28" />
        {/* Detached elevated Picked Pixel prism */}
        <rect x="18.2" y="5" width="8.2" height="8.2" rx="1.6" fill={accent} />
      </svg>

      {showWordmark && (
        <span className="flex flex-col leading-none">
          <span
            className={`font-serif text-[20px] tracking-tight ${
              theme === "light" ? "text-[#161513]" : "text-[#F4F1EA]"
            }`}
          >
            picksel
          </span>
          {subtitle && (
            <span className={`mt-0.5 font-mono text-[9px] uppercase tracking-[0.14em] ${subColor}`}>
              {subtitle}
            </span>
          )}
        </span>
      )}
    </span>
  );
}
