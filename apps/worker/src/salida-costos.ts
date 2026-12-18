import { crearFiltro, DESTINOS_PERMITIDOS, hostDeSentry } from './costos/filtro-salida.js';

/**
 * Contenedor `salida-costos` (ADR-047): el único camino a internet de `worker-costos`, y solo hacia
 * los dominios de los proveedores de IA (y Sentry, si hay `SENTRY_DSN`). Escucha en el puerto 3128
 * de la red interna `costos`.
 */
const PUERTO = 3128;
const sentry = hostDeSentry(process.env['SENTRY_DSN']);
const permitidos = sentry ? [...DESTINOS_PERMITIDOS, sentry] : [...DESTINOS_PERMITIDOS];
const servidor = crearFiltro({ permitidos, log: (texto) => console.warn(texto) });
servidor.listen(PUERTO, '0.0.0.0', () =>
  console.info(`[filtro] escuchando en ${PUERTO}: ${permitidos.join(', ')}.`),
);
const cerrar = () => servidor.close(() => process.exit(0));
process.on('SIGTERM', cerrar);
process.on('SIGINT', cerrar);
