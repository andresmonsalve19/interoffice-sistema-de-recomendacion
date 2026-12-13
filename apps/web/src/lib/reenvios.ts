/**
 * Solo en desarrollo, `/api/cliente/*` pasa a la API local para que la web la llame en su mismo
 * origen (cookie `__Host-` y `Origin` exacto, docs/03 §15). En producción lo hace Caddy: el
 * build no lleva esta regla (se decide al construir, con `NODE_ENV`), y tampoco las pruebas.
 */
export function reenviosApi(
  entorno: string | undefined,
  apiDesarrollo = 'http://localhost:4000',
): { source: string; destination: string }[] {
  if (entorno !== 'development') return [];
  return [{ source: '/api/cliente/:ruta*', destination: `${apiDesarrollo}/api/cliente/:ruta*` }];
}
