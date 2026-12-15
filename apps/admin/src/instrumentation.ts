/**
 * Al arrancar el servidor del panel (no al construir). Lo de Node va aparte para que el
 * paquete del runtime Edge no lo lleve.
 */
export async function register(): Promise<void> {
  if (process.env['NEXT_RUNTIME'] !== 'nodejs') return;
  if (process.env['NEXT_PHASE'] === 'phase-production-build') return;
  const { revisarArranque } = await import('./lib/arranque');
  revisarArranque();
}
