# ADR-050: Destinatarios de los correos, «Contactar asesor» y el mensaje de WhatsApp

- **Estado:** Aceptada
- **Fecha:** 2026-12-21
- **Cambia en parte:** [ADR-023](023-carrito-y-cotizacion.md) (la copia a comercial deja `SalesConfig`), [ADR-024](024-retroalimentacion-y-contacto.md) («Hablar con un asesor» también envía una solicitud) y [ADR-042](042-configuracion-en-la-bd.md) (los correos tienen destinatarios)
- **Relacionado:** [ADR-043](043-datos-del-tablero.md), [docs/03 §51](../03-seguridad.md), [docs/10](../10-manual-del-admin.md), [context/12 B99](../../context/12-pendientes-y-preguntas.md)

## Contexto

El 2026-12-21 el usuario pidió:
- elegir en el panel a quién llega cada correo: Para, Copia y Copia oculta;
- un botón para que el cliente pida un asesor, con un comentario opcional, que avise por correo a los asesores que defina el admin y lleve la cotización si la hay;
- que Offi ofrezca el asesor cuando el cliente ya eligió sus productos;
- que los enlaces de WhatsApp abran WhatsApp Web con un mensaje escrito.

Antes, los destinatarios estaban fijos en el código, salvo una copia oculta de las cotizaciones en la tabla `SalesConfig`.

**Decisiones del usuario (2026-12-21):**
- El cliente recibe siempre sus correos; se pueden sumar otros en Para, Copia y Copia oculta.
- El enlace para cambiar la contraseña no admite copias.
- La alerta del gasto llega siempre a los administradores; los agregados se suman.
- La copia oculta de las cotizaciones pasa a Correos.
- Sin asesores definidos, la solicitud llega al correo comercial.
- El cliente deja su teléfono en el comentario, sin campo aparte.
- Se adjunta solo la última cotización de la visita, y los productos sin cotizar van en una lista.
- El botón se llama «Contactar asesor». En el chat sale debajo del mensaje de Offi, cuando hay productos en «Mi cotización».
- Una solicitud por hora por cliente.
- El mensaje de WhatsApp lleva el nombre y la cotización, y se edita en Empresa y contacto.

## Decisión

1. **Los destinatarios van en `Ajuste`, aparte del texto.** Clave `destinos.<correo>` con `{ para, cc, cco }`, hasta 10 direcciones por campo y ninguna repetida. Así restaurar el texto no los borra. `CORREOS_EDITABLES` dice quién lo recibe siempre y cuál correo está bloqueado.
2. **El enlace de la contraseña se bloquea en tres capas:** el panel no muestra los campos, la API responde 409 y un CHECK de la BD no admite la clave `destinos.enlace_recuperacion`. Además, `destinosVigentes` ignora lo guardado para ese correo.
3. **La cotización guarda a quién se envió** (`Quote.otrosPara`, `cc`, `cco`), como ya guardaba el correo del cliente. Un reintento no cambia de destinatarios. `copiaA` queda para las cotizaciones de antes.
4. **La migración traslada la copia guardada** de `SalesConfig` a la copia oculta de «Cotización al cliente». La tabla se queda sin uso, para poder volver a la versión anterior; se quita después.
5. **«Contactar asesor» es `POST /api/cliente/solicitud-asesor`** con el comentario como único dato. El cliente, la cotización y los productos salen de la sesión. Se guarda en `SolicitudAsesor` y el worker envía el correo con reintentos, como la cotización.
   - Si la cola no responde, la fila se borra, el intento se devuelve y el cliente ve el error.
   - La respuesta del asesor le llega al cliente (`Reply-To`).
6. **Offi solo lo explica.** El botón lo pone la web y la solicitud la envía el cliente: el modelo no tiene una herramienta para enviar correos.
7. **WhatsApp:** `web.whatsapp.com` con puntero de ratón y `wa.me` con puntero táctil, porque WhatsApp Web no funciona en el navegador del celular. La frase a la que le falte un dato se quita.

## Alternativas consideradas

- **Una herramienta de Offi que envíe la solicitud.** Un mensaje del cliente podría provocar correos, y el modelo diría que avisó sin que fuera cierto.
- **Dejar los destinatarios en el `.env`.** El usuario pidió editarlos en el panel.
- **Limitar los destinatarios a `DOMINIOS_CORREO_EMPRESA`.** La copia de antes no tenía ese límite. Se conservan los mismos controles: confirmar la identidad, auditoría y aviso a todos los administradores.

## Consecuencias

- El prompt inicial del asesor cambia: en producción llega solo si el admin lo activa en el panel.
- El set dorado pasa a la versión 5 (68 casos): sus corridas no se comparan con las de la versión 4.
- Cada destinatario cuenta en el cupo diario de Brevo.
- Las solicitudes se borran a los 90 días, o al suprimir al cliente.
- Pendiente: quitar `SalesConfig` y `Quote.copiaA` cuando no haga falta volver atrás.
