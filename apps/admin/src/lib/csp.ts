/**
 * Política de seguridad de contenido del panel (docs/03 §17): scripts solo con el nonce de la
 * solicitud y los que ellos carguen (`strict-dynamic`, así entra el script de Turnstile), sin
 * marcos ajenos salvo el de Turnstile y sin que nadie enmarque el panel.
 */
export const ORIGEN_TURNSTILE = 'https://challenges.cloudflare.com';

export function politicaCsp(nonce: string, desarrollo: boolean): string {
  const directivas = [
    "default-src 'self'",
    // `unsafe-eval` solo en desarrollo: React lo usa para reconstruir las pilas de errores.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' ${ORIGEN_TURNSTILE}${desarrollo ? " 'unsafe-eval'" : ''}`,
    // En desarrollo, Next inyecta estilos sin nonce (recarga en caliente).
    desarrollo ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
    // Atributos `style` (React y el widget de Turnstile): no ejecutan código.
    "style-src-attr 'unsafe-inline'",
    // El QR es SVG en línea; la descarga de los códigos (`blob:`) es una navegación, no una imagen.
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    `frame-src ${ORIGEN_TURNSTILE}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    // Sin `upgrade-insecure-requests`: todo es del mismo origen y el HTTPS lo imponen HSTS (docs/03) y
    // Cloudflare; la directiva rompería el contenedor de desarrollo, que sirve por http.
  ];
  return directivas.join('; ');
}

/** 128 bits al azar en base64: impredecible y distinto en cada solicitud. */
export function nuevoNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}
