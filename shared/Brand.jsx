const SHIELD_PATH = 'M50 6 L90 21 V54 C90 81 72 98 50 107 C28 98 10 81 10 54 V21 Z';

/** Escudo con lente. Usa el rojo neon fijo de la marca (legible en ambos temas). */
export function ShieldIcon({ size = 24, className = '', ...rest }) {
  return (
    <svg
      className={`shield-icon ${className}`.trim()}
      viewBox="0 0 100 110"
      width={size * (100 / 110)}
      height={size}
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      <path d={SHIELD_PATH} fill="none" stroke="currentColor" strokeWidth="8" strokeLinejoin="round" />
      <circle cx="50" cy="55" r="20" fill="none" stroke="currentColor" strokeWidth="4" />
      <circle cx="50" cy="55" r="7.5" fill="currentColor" />
    </svg>
  );
}

/** Texto de marca: OMNI (700) + GUARD (500). `size` en px. */
export function Wordmark({ size = 18, className = '' }) {
  return (
    <span className={`wordmark ${className}`.trim()} style={{ fontSize: size }} aria-label="OmniGuard">
      <span className="wm-omni" aria-hidden="true">OMNI</span>
      <span className="wm-control" aria-hidden="true">GUARD</span>
    </span>
  );
}

/** Escudo + wordmark. `size` = alto del escudo en px. */
export default function Logo({ size = 24, className = '' }) {
  return (
    <span className={`logo ${className}`.trim()}>
      <ShieldIcon size={size} />
      <Wordmark size={Math.round(size * 0.8)} />
    </span>
  );
}
