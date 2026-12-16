/**
 * Se recuerda en este navegador si la persona dejó el menú lateral abierto (diseño aprobado).
 * Va en una cookie que lee el servidor: el menú sale con su ancho desde el primer pintado, sin
 * empujar la conversación al cargar (CLS). Fuera de `riel.tsx` porque la página del servidor
 * no puede leer constantes de un módulo de cliente.
 */
export const COOKIE_RIEL = 'asesor-riel';
