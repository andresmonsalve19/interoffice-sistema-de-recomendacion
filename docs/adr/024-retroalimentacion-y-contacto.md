# ADR-024: Retroalimentación del cliente (👍/👎) y «Hablar con un asesor»

- **Estado:** Propuesta
- **Fecha:** 2026-12-13
- **Relacionado:** [ADR-015](015-conversaciones-y-auditoria-en-el-panel.md), [ADR-018](018-agentes-y-set-dorado.md), [ADR-022](022-chat-del-cliente.md), [docs/03 §31](../03-seguridad.md), [context/12 B64](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 6.4 pide que el cliente califique las respuestas del asesor con 👍 o 👎 y que pueda pedir hablar con una persona (teléfonos y correo de comercial, context/01). El panel ya muestra la retroalimentación (`Feedback`, tarea 4.6), pero nada la creaba. Faltaba decidir:

- cómo sabe la web qué respuesta califica, si la respuesta se guarda cuando termina el flujo;
- cuántos votos puede dejar un cliente por respuesta;
- cómo se evita que alguien califique respuestas de otra sesión o llene la tabla.

## Decisión

1. **El id de la respuesta se conoce desde el principio.** Al abrir el turno, la API genera el id del mensaje del asesor (uuid v7, `comun/uuid7.ts`) y lo manda en la metadata del inicio del flujo junto a `conversacionId`. Al terminar, guarda el mensaje con ese id. La web lo lee en `aplicarTrozo`.
2. **`POST /api/cliente/retroalimentacion`** recibe `{conversacionId, mensajeId, valor: 'UP'|'DOWN', comentario?}` con un esquema estricto (comentario normalizado, sin invisibles, de 1 a 500 caracteres y solo con `DOWN`) y responde 204. El comentario se guarda sin correos ni números largos (`ocultarDatosPersonales`). Solo se califica un mensaje **del asesor**, con texto, de una conversación **de la misma sesión**; cualquier otro caso responde 404 igual. Pasa por `GuardiaCliente` (sesión viva y `Origin` exacto).
3. **Si la respuesta aún se está guardando**, la API espera a que termine el guardado de ese turno, hasta 5 s, y vuelve a buscar el mensaje antes de responder 404. Así un 👍 inmediato no falla. Solo espera si el id es el de la respuesta en curso de la sesión; con otro responde 404 enseguida.
4. **Un voto por respuesta.** `Feedback.messageId` es único y se guarda con `upsert`, en una transacción que pone la sesión en fila (`FOR NO KEY UPDATE`, solo si sigue viva). Los votos de una sesión van de a uno y chocan con la supresión del cliente, que bloquea sus sesiones antes de borrar el texto: votar otra vez reemplaza el valor y el comentario (sin comentario lo deja vacío). `createdAt` queda con la hora del primer voto. La migración deja el voto más reciente si hubiera repetidos.
5. **Topes provisionales** (B64): 60 votos por sesión y 300 por conexión cada 10 minutos.
6. **La web.** Debajo de cada respuesta terminada con texto hay un grupo «¿Le sirvió esta respuesta?» con «👍 Me sirvió» y «👎 No me sirvió» (`aria-pressed`: el marcado se rellena oscuro y lleva un ✓; el emoji, oculto al lector). El voto se marca solo cuando la API lo guardó, y el agradecimiento se anuncia en una región `status` (el error lo quita). Tras 👎 la página se desplaza a «¿Qué le faltó? (opcional)», un campo de hasta 500 caracteres con su contador y «Enviar comentario» (vacío explica qué falta); al enviarlo, el foco pasa al agradecimiento. Un error se muestra con el mensaje de la API; un 401 vuelve al inicio. Las respuestas cortadas, detenidas, con error o sin texto no se califican.
7. **«Hablar con un asesor»**: un botón del encabezado del chat (`aria-expanded`) abre un recuadro con los teléfonos y el correo de comercial (`Contacto`, los mismos de context/01). No abre un chat con una persona ni crea un caso: no hay un canal así (B64).

## Alternativas consideradas

- **Pedir el id del mensaje después del flujo** (otro evento al final o una consulta). Agrega un paso y deja una ventana en la que la web no puede calificar; el id generado al abrir el turno no cuesta nada.
- **Calificar por conversación** en lugar de por respuesta. Pierde el detalle que el panel y el set dorado necesitan para saber qué respuesta falló.
- **Un voto nuevo por clic.** Llenaría la tabla con votos repetidos y daría proporciones engañosas en el panel.

## Consecuencias

- **El panel ve un solo voto por respuesta**, el último. Si el cliente cambia de 👎 con comentario a 👍, el comentario se borra.
- **La fecha del voto es la del primero**; el panel no ve cuándo cambió.
- **El comentario es texto libre del cliente:** se guarda sin correos ni números largos, pero puede traer un nombre o una dirección. Se muestra en el panel escapado (React) y se anonimiza al suprimir al cliente (§22) solo si la sesión está ligada a él; el de un visitante sin cliente no se puede ubicar. El plazo de conservación espera B64.
- **La espera del guardado vive en la memoria del proceso**, como el turno único por sesión: con varias instancias de la API, un voto inmediato que llegue a otra respondería 404.
- **Junto al pie** (que ya muestra los teléfonos, con WhatsApp, y el correo en todas las páginas), el botón del encabezado acerca el contacto sin bajar hasta el final del chat. _Cambiado el 2026-12-15:_ ya no hay pie ni botón en el encabezado (diseño aprobado). El contacto se abre en una ventana desde «Contacto» del menú lateral y del menú de abajo, y desde «Hablar con un asesor» en «Mi cotización» (ADR-021).
- **Los valores son provisionales** (B64).
- **La imagen Docker de la API debe reconstruirse** para usar la ruta nueva.

## Enmienda (2026-12-15): calificación y contacto como en el diseño

- **Calificación.** El grupo pregunta «¿Le fue útil esta respuesta?» con «👍 Sí, me ayudó» y «👎 No del todo», y una nota pequeña invita a escribirle a Offi qué buscaba o qué esperaba. Tras 👎, el campo opcional se llama «¿Qué esperaba que le respondiera?». La API no cambia.
- **Contacto sin ventana.** Como en el diseño aprobado (AsesorChat y ChatCel), el contacto ya no es un diálogo modal. En el escritorio, «Hablar con un asesor» de «Mi cotización» y «Contacto» del menú lateral abren y cierran una tarjeta debajo del botón (`aria-expanded`). En el celular, «Contacto» del menú de abajo abre una hoja sobre el menú, sin bloquear la página, con «Cerrar», que devuelve el foco al botón.
