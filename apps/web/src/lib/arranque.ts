import { claveSitioTurnstile } from './configuracion';

/**
 * Sin `TURNSTILE_SITE_KEY` en producción, el proceso termina con código 1 en vez de quedar
 * arriba respondiendo 500 (Next atrapa el error del gancho y sigue): el contenedor falla a la
 * vista y no recién cuando un cliente abre la página.
 */
export function revisarArranque(): void {
  try {
    claveSitioTurnstile();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
