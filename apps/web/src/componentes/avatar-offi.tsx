/**
 * Offi, el asesor de Interoffice, es un robotcito con los colores del logo: cabeza índigo,
 * antena y ojos verdes (context/10 RF-C9, context/12 B86). Es decorativo: el nombre «Offi» va
 * siempre en texto junto a él.
 */
export function AvatarOffi({ className = 'size-10' }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false" className={className}>
      {/* Antena. */}
      <path d="M24 5.5v5" stroke="var(--color-indigo)" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="24" cy="5" r="3.2" fill="var(--color-verde)" />
      {/* Orejas. */}
      <rect x="2.5" y="20" width="5" height="10" rx="2.5" fill="var(--color-indigo-osc)" />
      <rect x="40.5" y="20" width="5" height="10" rx="2.5" fill="var(--color-indigo-osc)" />
      {/* Cabeza y pantalla de la cara. */}
      <rect x="6" y="10.5" width="36" height="29" rx="11" fill="var(--color-indigo)" />
      <rect x="11" y="16" width="26" height="18" rx="8" fill="#fff" />
      {/* Ojos y sonrisa. */}
      <circle cx="18.5" cy="23.5" r="2.8" fill="var(--color-accion)" />
      <circle cx="29.5" cy="23.5" r="2.8" fill="var(--color-accion)" />
      <path
        d="M19.5 28.5q4.5 3.6 9 0"
        fill="none"
        stroke="var(--color-indigo)"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      {/* Cuello verde, como la «I» del logo. */}
      <rect x="18" y="39.5" width="12" height="5.5" rx="2" fill="var(--color-verde)" />
    </svg>
  );
}
