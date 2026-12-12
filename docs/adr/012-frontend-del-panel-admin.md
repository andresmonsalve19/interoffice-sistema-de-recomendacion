# ADR-012: Frontend del panel admin: páginas de cliente, sesión en memoria y vigencia local

- **Estado:** Aceptada
- **Fecha:** 2026-12-11
- **Relacionado:** [ADR-006](006-autenticacion-del-admin.md), [ADR-007](007-autorizacion-del-admin.md), [docs/03 §17](../03-seguridad.md), [context/12 B36 y B37](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 4.1 arma el acceso al panel (`apps/admin`, Next.js 16). La seguridad real está en la API (ADR-006 y ADR-007): cookie `__Host-` `httpOnly`, token CSRF de la sesión, reautenticación para lo sensible y cierre por inactividad (30 min) y por tope (8 h). Al panel le tocaba decidir cuatro cosas:

- dónde se revisa la sesión antes de mostrar una página;
- dónde vive el token CSRF y qué se hace cuando falla;
- cómo sabe la persona que su sesión está por vencer, sin que esa revisión la renueve;
- qué pasa al salir si la API no responde.

## Decisión

1. **Detrás del login, solo páginas de cliente.** `proxy.ts` no revisa la sesión: solo pone la CSP con nonce. Toda `page.tsx` bajo `(panel)` lleva `'use client'` y pide sus datos a `/admin-api` con la cookie. Los layouts solo envuelven y dan el título (sin `async`, `fetch`, `cookies()`, `headers()` ni `@interoffice/*`). No hay `route.ts` detrás del login. Así ningún HTML generado en el servidor trae datos, y no hace falta repetir la autenticación en Next. `src/app/estructura-panel.test.ts` hace cumplir la regla.
2. **Token CSRF solo en memoria.** Llega en el cuerpo del login, del segundo paso, de la reautenticación y de `GET auth/sesion`, y se guarda en una referencia de React. `pedirConSesion` lo manda en cada cambio. Ante `csrf_invalido` pide el token otra vez y repite el pedido una vez, solo si el token cambió. Ante `reautenticacion_requerida` abre el diálogo, que nombra la acción, y repite el pedido una vez.
3. **Vigencia llevada en el navegador.** El panel guarda la hora de la última respuesta y el `venceAt` que da `GET auth/sesion`, y cada 10 s (y al volver a la pestaña) calcula si avisa o cierra (`revisarVigencia`):
   - aviso 2 min antes del cierre por inactividad, con «Seguir en el panel»;
   - aviso 5 min antes del tope de 8 h, que no se renueva;
   - cierre a los 29 min sin respuestas (la API anota el uso a lo sumo una vez por minuto).

   Las pestañas comparten la actividad y la salida por `BroadcastChannel`, sin tokens.
4. **Salir con respaldo local.** Si `POST auth/logout` falla por algo distinto de una sesión ya perdida, el panel llama a `POST /salir`, una ruta suya que solo acepta el mismo origen y devuelve la cookie vencida. La sesión del servidor vence sola por inactividad.
5. **Rutas de la API cerradas.** `rutaApi` rechaza toda ruta que pueda salir de `/admin-api/` (`..`, `%2e`, `\`, `%5c`). Los valores que van dentro de la ruta pasan por `segmento()`. Cada pedido tiene un tope de 30 s.

## Alternativas consideradas

- **Componentes de servidor que revisan la sesión en `proxy.ts` o en el layout:** descartada. Haría una llamada a la API por página, duplicaría la lógica de ADR-006 en Next y abriría la puerta a mostrar datos en HTML generado sin una revisión igual de estricta. Las páginas de cliente muestran solo «Cargando el panel…» sin sesión.
- **Token CSRF en `sessionStorage` o en una cookie legible:** descartada. Lo alcanzaría cualquier script inyectado más allá de la vida de la página. En memoria, recargar cuesta un `GET auth/sesion`.
- **Preguntar a la API si la sesión sigue:** descartada. Todo pedido con la sesión la renueva, así que un sondeo la mantendría viva para siempre en una pestaña olvidada.
- **Salir solo con la API:** descartada. Con la API caída, la persona creería haber salido y la cookie seguiría en el equipo.

## Consecuencias

- Una página nueva del panel con datos en el servidor hace fallar la prueba de estructura. Si alguna vez se necesita, primero hay que revisar la sesión en el servidor con la misma regla que la API y cambiar este ADR.
- El reloj del navegador decide los avisos. Si está muy corrido, el aviso llega antes o después, pero el cierre real lo hace la API igual: el siguiente pedido lleva al ingreso.
- Tras un `POST /salir` de respaldo, quien tenga una copia de la cookie puede usarla hasta 30 min. Se acepta: es el caso de una API caída, y «Cerrar la sesión en todos los equipos» sigue disponible cuando vuelva.
- Varias reautenticaciones a la vez comparten el mismo diálogo, que nombra la primera acción. Hoy ninguna pantalla dispara dos a la vez.
- Los tiempos de aviso (2 y 5 min) son valores propios: context/12 B37.
