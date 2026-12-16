# ADR-037: Conversaciones guardadas y vistas del asesor

- **Estado:** Propuesta
- **Fecha:** 2026-12-16
- **Relacionado:** [context/12 B91](../../context/12-pendientes-y-preguntas.md), [docs/03 §43](../03-seguridad.md), [ADR-011](011-sesion-del-cliente-y-su-lista.md), [ADR-017](017-herramientas-del-asesor.md), [ADR-022](022-chat-del-cliente.md), [ADR-024](024-retroalimentacion-y-contacto.md), [ADR-036](036-contrasena-de-los-clientes.md)

## Contexto

Hasta la 0.12, una conversación vivía solo en la pantalla. Si el cliente salía, cerraba la pestaña o empezaba otra, ya no la volvía a ver, aunque quedaba guardada en la BD para el panel y el evaluador. Desde ADR-036, todo cliente entra con documento y contraseña, así que ya se sabe de quién es cada conversación.

El usuario pidió tres cosas:
- que las conversaciones se guarden y se puedan abrir desde una sección «Conversaciones» del menú lateral;
- que «Contacto» sea una vista propia, en lugar de la tarjeta que se abría en «Mi cotización»;
- que «Nueva conversación» esté siempre a la vista.

## Decisión

1. **Las vistas van en el hash de la URL**: `#chat`, `#conversaciones` y `#contacto`. Un hash vacío es el chat; cualquier otro hash, como `#contenido` del enlace «Saltar al contenido», no cambia la vista.
   - El chat sigue montado (oculto con `hidden`) mientras se ve otra vista: no se pierden el borrador, la respuesta en curso ni las tarjetas.
   - La posición del chat se guarda al salir de él y se restaura al volver.
   - El foco va al título (h2) de la vista nueva. «Atrás» y «Adelante» del navegador cambian de vista.
   - No hay rutas nuevas de Next: la sesión, la CSP y el layout no cambian.
2. **La lista** (`GET /api/cliente/conversaciones`) trae hasta 30 conversaciones del cliente verificado, la más reciente primero.
   - Son de cualquiera de sus sesiones **verificadas con la contraseña vigente** (`otpVerificadoAt` igual o posterior a `Client.contrasenaAt`), solo `ACTIVA`, sin las suprimidas ni las del set dorado, y con al menos una pregunta.
   - Las sesiones de antes de la 0.12 no entran: en la lista 1 no se verificaba nada, y lo que se habló ahí pudo hacerlo cualquiera que supiera el documento. Por lo mismo, si el admin borra la contraseña (el cliente la olvidó), lo de antes de la nueva ya no se muestra.
   - Cada una lleva el título (la primera pregunta, en una línea y recortada), la fecha del último mensaje y cuántas preguntas tiene.
3. **Abrir** (`POST /api/cliente/conversaciones/:id/abrir`) pasa la conversación a la sesión de ahora en una sola sentencia (un `UPDATE` con el cliente, la contraseña vigente y el set dorado en el `WHERE`) y devuelve los mensajes. La misma sentencia pone en `priceListNumero` la lista de la sesión de ahora, para que el panel y el evaluador vean la lista con la que sigue.
   - Así el chat, el voto y la cotización siguen con las reglas de siempre: la conversación es de la sesión que la usa (ADR-011, ADR-024). Si otra sesión del mismo cliente la tenía, esa ya no puede seguirla.
   - Una ajena, suprimida o inexistente responde lo mismo: 404.
   - Es POST porque cambia la fila, aunque no cambie lo que se ve.
   - Si Offi está respondiendo en esa conversación (en otra pestaña o equipo), abrir responde 409 `turno_en_curso` y no la mueve: moverla a mitad de la respuesta la dejaría a medias. La web, además, no deja abrir otra mientras responde en su propio chat, y abrir la que ya está en pantalla solo vuelve al chat.
   - Una cotización que llega con el id de una conversación que ya se movió a otra sesión se crea igual, sin enlazar la conversación: el carrito es de la sesión y el cliente no pierde la cotización.
4. **Los precios no se guardan ni se leen del texto.** La respuesta trae los ids de los productos que el asesor pasó a `precio_para_cliente` (sin las llamadas que fallaron). La web pide las tarjetas aparte a `/tarjetas`, con la lista de la sesión y el precio de hoy (regla 4 de CLAUDE.md).
5. **Lo que se muestra es lo que vio el cliente**: el texto de cada respuesta, la nota del guardián aparte, si quedó interrumpida y su voto. No salen el prompt, las herramientas ni lo que guarda el SDK.
6. **Una conversación llena** (llegó al tope de mensajes) se lee pero no se sigue. La web lo dice y ofrece empezar una nueva.
7. **«Nueva conversación» no pide confirmar**, porque la de antes queda guardada, y conserva lo escrito y no enviado. Está en el encabezado y en el menú lateral. Salir sí confirma y avisa que la conversación queda en «Conversaciones».
8. **Contacto** es una vista con los teléfonos (llamada y WhatsApp), el correo, el horario y la bodega, citados literalmente de context/01. «Hablar con un asesor» en «Mi cotización» sigue abriendo la tarjeta ahí mismo, sin mover el chat.
9. **Celular:** la barra de abajo tiene cinco botones: Offi, Historial, Cotización, Contacto y Salir. «Historial» es más corto que «Conversaciones» y cabe en 360 px.
10. **Límites** por sesión (120 cada 10 min) y por conexión (600 cada 10 min, IPv6 por /64). Son provisionales (B91).

## Alternativas consideradas

- **Rutas de Next** (`/asesor/conversaciones`). Cada vista recargaría el chat o necesitaría un estado compartido entre páginas, y el borrador y la respuesta en curso se perderían o habría que guardarlos aparte. El hash da «Atrás» sin desmontar nada.
- **Abrir una conversación sin moverla de sesión** (solo leerla). Para seguirla, el chat, el voto y la cotización tendrían que aceptar conversaciones de otra sesión del mismo cliente, y esas reglas son las que protegen a dos personas en el mismo equipo. Mover la conversación conserva una sola regla.
- **Guardar el precio que se mostró.** Sería un precio viejo y podría no ser de la lista de hoy. Se pide de nuevo, igual que en el chat.
- **Confirmar «Nueva conversación»** como antes. Ya no se pierde nada, así que la confirmación solo estorba.

## Consecuencias

- El cliente retoma una conversación desde cualquier equipo con su contraseña. Quien tenga su contraseña también ve sus conversaciones; antes solo podía hablar con Offi a nombre del cliente, ahora además lee lo que el cliente habló.
- **Equipo compartido (riesgo aceptado por ahora, B91).** Una sesión que se deja abierta dura hasta 12 horas sin tiempo de inactividad (B32); en ese tiempo, quien use el equipo puede leer todo el historial, no solo la conversación en pantalla. Se recomienda cerrar la sesión tras 30 minutos sin uso; queda a decisión del usuario.
- **Contraseña olvidada.** Cuando el admin borra la contraseña y el cliente crea otra, el historial de antes deja de mostrarse. Se prefirió eso a mostrar lo que pudo hablar otra persona entre medias.
- **NIT compartido.** Si varios empleados de un distribuidor entran con el mismo NIT, todos ven las conversaciones de todos (B91).
- El panel sigue viendo cada conversación en la última sesión que la usó; las sesiones anteriores ya no la muestran. Los mensajes no guardan de qué sesión vinieron, así que el panel no sabe qué parte se habló en cada equipo, y la cuota diaria de mensajes cuenta lo de antes en la sesión de ahora.
- Cuando el worker borra las sesiones vencidas, la conversación queda sin sesión (`clientSessionId` en nulo) y deja de salir en la lista. La regla de retención decidirá si eso está bien (B91).
- No hay retención definida: las conversaciones quedan hasta que el admin las suprime (B91).
- El tamaño de la lista (30) y los límites son provisionales (B91).
- Las pruebas e2e simulan la sesión para no pasar el tope de 10 identificaciones por conexión. La regla de que solo se abran las propias la prueban las pruebas de integración de la API (`historial.integracion.test.ts`).
