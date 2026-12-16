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
4. **Los precios no se guardan ni se leen del texto.** La respuesta trae los ids de los productos que el asesor pasó a `precio_para_cliente` (sin las llamadas que fallaron) o, si no la llamó, los de sus búsquedas que el texto nombra (`idsParaTarjetas`, desde la 0.13). La web pide las tarjetas aparte a `/tarjetas`, con la lista de la sesión y el precio de hoy (regla 4 de CLAUDE.md).
5. **Lo que se muestra es lo que vio el cliente**: el texto de cada respuesta, la nota del guardián aparte, si quedó interrumpida y su voto. No salen el prompt, las herramientas ni lo que guarda el SDK.
6. **Una conversación llena** (llegó al tope de mensajes) se lee pero no se sigue. La web lo dice y ofrece empezar una nueva.
7. **«Nueva conversación» no pide confirmar**, porque la de antes queda guardada, y conserva lo escrito y no enviado. Está en el encabezado y en el menú lateral. Salir sí confirma y avisa que la conversación queda en «Conversaciones».
8. **Contacto** es una vista con los teléfonos (llamada y WhatsApp), el correo, el horario y la bodega, citados literalmente de context/01. «Hablar con un asesor» en «Mi cotización» sigue abriendo la tarjeta ahí mismo, sin mover el chat.
9. **Celular:** la barra de abajo tiene cinco botones: Offi, Historial, Cotización, Contacto y Salir. «Historial» es más corto que «Conversaciones» y cabe en 360 px.
10. **Límites** por sesión (120 cada 10 min) y por conexión (600 cada 10 min, IPv6 por /64). Son provisionales (B91).
11. **La sesión se cierra tras 30 minutos sin uso** (decidido por el usuario el 2026-12-16, B91). Antes duraba hasta 12 horas, y en un equipo compartido eso dejaba leer todo el historial.
   - **En el servidor:** `ClientSession.ultimoUsoAt` guarda el último uso. La revisión de cada pedido (ADR-011) rechaza una sesión con más de 30 minutos sin uso, y anota el uso como mucho una vez por minuto, con un `UPDATE` condicionado que no revive una sesión ya cerrada. El tope de 12 horas sigue.
   - **En la web:** guarda en `localStorage` la hora del último pedido que llegó a la API; la comparten las pestañas, porque la cookie es una. A los 26 minutos muestra «Su sesión se cerrará pronto», con la hora del cierre y el botón «Seguir conectado», que confirma la sesión con la API (WCAG 2.2.1). A los 28 minutos cierra la sesión en el servidor y vuelve al inicio con el aviso de siempre y el borrador guardado. Cierra 2 minutos antes que el servidor, porque el servidor anota el uso cada minuto.
   - Volver a una pestaña dormida, o recargarla, revisa primero el tiempo sin uso: si pasó, cierra en lugar de leer la sesión (leerla cuenta como uso). Durante el aviso, volver a la pestaña tampoco la lee: solo «Seguir conectado» la mantiene.
   - Si la API no deja cerrar (un 429 o un 500), la salida de respaldo de la web borra la cookie igual; sin eso, el inicio vería la sesión viva y volvería al asesor.
   - Las respuestas 5xx no cuentan como uso: no pasaron por la revisión de la sesión. La hora también va por un `BroadcastChannel`, para que sin `localStorage` una pestaña quieta no cierre la sesión que otra está usando.
12. **Las conversaciones se guardan 90 días desde que se crearon** (decidido por el usuario el 2026-12-16, B91).
   - Desde el día 90, la lista y abrir ya no las muestran.
   - El worker las borra cada noche (3:30 a. m., hora de Colombia), en lotes, con el candado del asesor. No toca una conversación cuya sesión sigue abierta: se borra otra noche.
   - El borrado arrastra sus mensajes, recomendaciones, votos, la evaluación y los casos de la memoria sacados de ella (ADR-029). Las cotizaciones y el uso de la IA quedan, sin la conversación.
   - La copia de respaldo cifrada (ADR-033, retención 7/4/6) guarda lo borrado hasta unos 6 meses más; no se restaura salvo en un desastre.
   - La auditoría guarda `caso.borrado` por cada caso y un resumen `conversaciones.retencion` con las cantidades y la fecha de corte, sin texto ni datos del cliente.
   - La vista «Conversaciones» dice que se guardan 90 días.
   - **Aviso a Kuma** (decidido por el usuario el 2026-12-16, B91). Si `KUMA_PUSH_RETENCION` tiene la URL de un monitor *push*, cada vuelta avisa `up` con los conteos (también con cero) o `down` con el tipo y el código del error, como los respaldos (ADR-034). Si una noche no llega nada, Kuma marca el monitor caído. El aviso va a Caddy por la red interna `aviso-kuma` del compose (solo Caddy y el worker, con la IP de Caddy fija), y Caddy solo deja pasar `GET /api/push/<ficha>` hacia Kuma, comparando la URI tal como llega (sin `..`, `//`, `%xx` ni WebSocket); sin redirecciones, con 10 s de espera y sin leer más de 4 KB de la respuesta. Un aviso que no llega no hace fallar el borrado. La ficha solo deja marcar ese monitor, como el DSN de Sentry: va en `.env` y no se escribe en los logs (docs/05 §9); una mal pegada deja el aviso apagado y el worker lo dice, sin dejar de arrancar.
   - **Aviso en el panel** (decidido por el usuario el 2026-12-16, B91). La memoria de casos dice cuántos casos activos se borran con su conversación en los próximos 14 días y cuándo el primero, con un filtro para verlos solos, y cada caso sacado de una conversación muestra su fecha de borrado: la de la vuelta del worker que la borra (3:30 de Bogotá, la primera después de los 90 días), calculada con el horario de la tarea en `@interoffice/shared`. Una conversación que ya cumplió los 90 días no sirve para crear un caso. Al guardar uno desde una conversación, el formulario avisa la fecha antes. Para conservarlo, se escribe de nuevo a mano: los escritos a mano no se borran.
   - **La CI prueba el borrado** contra PostgreSQL con el rol de la app (`ci.yml`, decidido por el usuario el 2026-12-16).

## Alternativas consideradas

- **Rutas de Next** (`/asesor/conversaciones`). Cada vista recargaría el chat o necesitaría un estado compartido entre páginas, y el borrador y la respuesta en curso se perderían o habría que guardarlos aparte. El hash da «Atrás» sin desmontar nada.
- **Abrir una conversación sin moverla de sesión** (solo leerla). Para seguirla, el chat, el voto y la cotización tendrían que aceptar conversaciones de otra sesión del mismo cliente, y esas reglas son las que protegen a dos personas en el mismo equipo. Mover la conversación conserva una sola regla.
- **Guardar el precio que se mostró.** Sería un precio viejo y podría no ser de la lista de hoy. Se pide de nuevo, igual que en el chat.
- **Confirmar «Nueva conversación»** como antes. Ya no se pierde nada, así que la confirmación solo estorba.

## Consecuencias

- El cliente retoma una conversación desde cualquier equipo con su contraseña. Quien tenga su contraseña también ve sus conversaciones; antes solo podía hablar con Offi a nombre del cliente, ahora además lee lo que el cliente habló.
- **Equipo compartido.** Una sesión que se deja abierta se cierra a los 30 minutos sin uso (decisión 11). Durante esos minutos, quien use el equipo puede leer todo el historial, no solo la conversación en pantalla.
- **Contraseña olvidada.** Cuando el admin borra la contraseña y el cliente crea otra, el historial de antes deja de mostrarse. Se prefirió eso a mostrar lo que pudo hablar otra persona entre medias.
- **NIT compartido.** Si varios empleados de un distribuidor entran con el mismo NIT, todos ven las conversaciones de todos (B91).
- El panel sigue viendo cada conversación en la última sesión que la usó; las sesiones anteriores ya no la muestran. Los mensajes no guardan de qué sesión vinieron, así que el panel no sabe qué parte se habló en cada equipo, y la cuota diaria de mensajes cuenta lo de antes en la sesión de ahora.
- Si se borra una sesión (por ejemplo, al borrar su lista de precios), sus conversaciones quedan sin sesión (`clientSessionId` en nulo) y dejan de salir en la lista. No hay una tarea que borre las sesiones vencidas.
- Las conversaciones duran 90 días (decisión 12). Lo que el admin aprendió de ellas en la memoria de casos se va con ellas; el panel lo avisa 14 días antes, y un caso que se quiera conservar se crea a mano, sin la conversación.
- El worker ya tiene un latido que Kuma revisa: si el worker se cae, el monitor del borrado lo nota a la noche siguiente (ADR-034 decía que no lo tenía).
- El worker solo ve el puerto 8080 de Caddy por la red `aviso-kuma`, interna y compartida por los dos; Kuma no está en ella. Caddy solo pasa `GET /api/push/<ficha>`, así que el worker no llega al ingreso ni a la API de Kuma, y Kuma ve la IP del worker que pone Caddy. El borrado cuenta desde la hora de la vuelta programada (`limiteBorradoHasta`), no desde el instante en que pg-boss toma el trabajo, así que borra justo lo que el panel anunció. `infra/caddy/probar.sh` revisa la ruta (también con `..`, `//`, `%70` y `Upgrade`), que el log no guarde la ficha y que el compose y la URL del worker coincidan.
- El tamaño de la lista (30) y los límites son provisionales (B91).
- Si el equipo se queda sin red, el reloj de la web sigue y cierra a los 28 minutos aunque el servidor ya no conteste; el cierre en el servidor puede fallar, pero el servidor la da por cerrada a los 30.
- Las pruebas e2e simulan la sesión para no pasar el tope de 10 identificaciones por conexión. La regla de que solo se abran las propias la prueban las pruebas de integración de la API (`historial.integracion.test.ts`).
