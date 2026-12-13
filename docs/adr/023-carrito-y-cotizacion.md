# ADR-023: Carrito y cotización del cliente: precios copiados de la BD, PDF desde la copia y correo por el worker

- **Estado:** Propuesta
- **Fecha:** 2026-12-13
- **Relacionado:** [ADR-010](010-identificacion-del-cliente.md), [ADR-011](011-sesion-del-cliente-y-su-lista.md), [ADR-017](017-herramientas-del-asesor.md), [ADR-022](022-chat-del-cliente.md), [docs/03 §30](../03-seguridad.md), [context/12 B3, B4, B44, B45, B58, B62 y B63](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 6.3 cierra el recorrido del cliente: armar la cotización, ver el subtotal, el IVA del 19 % y el total, y recibirla en PDF por correo, con las condiciones comerciales. El criterio de aceptación es que **el PDF coincida con los precios de la BD**.

Ya existían el carrito por sesión (`CartItem`) y las herramientas del cotizador, que lo cambian desde el chat (ADR-017). Faltaba decidir:

- de dónde salen los precios de la cotización y qué se guarda;
- quién arma el PDF y quién manda el correo;
- a qué correo va, sobre todo cuando la sesión no verificó el código;
- qué pasa con las líneas agotadas, por llegar, sin precio o con más unidades que el stock.

## Decisión

1. **Un solo carrito por sesión, para la web y el asesor.** `PUT /api/cliente/carrito` fija la cantidad absoluta de un producto o de un paquete (0 la quita) con las mismas reglas de `CarritoService` que usan las herramientas: nada agotado, por llegar o sin precio en la lista de la sesión, y a lo sumo 30 líneas. `GET /api/cliente/carrito` devuelve las líneas con el precio de la lista de la sesión, los totales, si se puede cotizar y el destino. Como el asesor también cambia el carrito, la web lo vuelve a leer después de cada respuesta y al abrir el diálogo.
2. **Los totales los calcula el servidor con `totalesDe`.** El IVA de cada unidad se redondea al peso y se multiplica por la cantidad (B58). La API, el PDF, el correo y la web usan la misma función de `@interoffice/shared`, así que no hay dos totales distintos. La web solo multiplica precio por cantidad para mostrar el valor de una línea.
3. **La cotización copia los precios.** `POST /api/cliente/cotizaciones` vuelve a leer el carrito y los precios de la lista de la sesión con el cliente de la transacción (no con otra conexión), después de revisar que la sesión sigue viva con la misma lista. Guarda `Quote` con sus `QuoteItem` (código, referencia, descripción, cantidad, precio unitario y motivo), los totales, el IVA usado y el número consecutivo. El PDF se arma siempre **desde esa copia** (`cargarCotizacion` + `generarPdf` en `packages/cotizacion`), no desde los precios de hoy: si la lista cambia mañana, la cotización enviada no cambia.
4. **Qué bloquea y qué se marca.** Una línea agotada, por llegar o sin precio en la lista impide enviar (409 `carrito_no_cotizable`): context/09 dice que no se cotizan. La web la marca en rojo y pide quitarla. Una línea con más unidades que el stock sí se cotiza, con un asterisco y la nota «Comercial confirma la cantidad disponible.» (B44 y B45). El cliente nunca ve cuánto stock hay.
5. **El destino depende de la verificación.** Si la sesión verificó el código del correo, la cotización va al correo registrado, que la web muestra enmascarado, y la API rechaza otro (`correo_no_permitido`). Si no lo verificó (lista por defecto), el cliente escribe el correo (`falta_correo` si falta). El PDF de una sesión sin verificar no lleva nombre ni documento del cliente.
6. **El correo lo manda el worker.** La API encola `cotizacion.enviar` en pg-boss con el id; si la cola no responde, la cotización queda guardada, la respuesta dice `correoEnCamino: false` y la web ofrece el PDF y el contacto. El worker arma el PDF desde la BD, lo envía por SMTP (TLS 1.2 o más, salvo Mailpit en local) con `replyTo` al correo de comercial, reintenta 4 veces con espera creciente y marca `ENVIADA` o `FALLIDA`. No reenvía una que ya salió. El envío es **al menos una vez**: si el correo salió pero la marca `ENVIADA` no se pudo guardar tras 3 intentos, el trabajo termina sin error (`SIN_MARCA`, en el log) en vez de reintentar y mandar el correo dos veces; queda `PENDIENTE` en el panel. Cualquier error del último intento, también al leer la cotización, la deja `FALLIDA`. Sin copia a comercial mientras no se responda B4.
7. **El PDF se descarga solo desde la sesión que lo creó.** `GET /api/cliente/cotizaciones/:id/pdf` busca la cotización por id y sesión; la de otra sesión responde 404. El archivo se llama `cotizacion-000123.pdf`. La API guarda en memoria los últimos 50 PDF armados (la copia no cambia) y arma a lo sumo 2 a la vez, para que muchas descargas no ocupen la CPU. La web lo pide con `fetch`: un error de la API (sesión vencida, tope) se muestra en el diálogo en vez de guardarse como archivo.
8. **Textos.** El PDF cita las condiciones comerciales tal cual (context/04, con sus saltos de línea), en papel carta, y no habla de vigencia mientras no se responda B3. El carrito se conserva después de cotizar, para ajustar y enviar otra.
9. **La web.** Un botón «Cotización» con las unidades abre un `<dialog>` nativo (como la comparación): líneas con − cantidad +, Quitar, el precio unitario «+ IVA c/u», el valor de la línea, la nota de las marcadas, los totales de la API, el destino y «Enviar cotización». El botón queda `aria-disabled` y explica por qué cuando hay líneas que bloquean. Al enviar se muestra el número, el correo enmascarado y «Descargar el PDF», con el foco en el resultado; el botón pasa a «Enviar una cotización nueva». El diálogo tiene su propia región viva (afuera queda inerte), lleva el foco al siguiente «Quitar» o al aviso de carrito vacío, y al campo del correo cuando hay un error. Un cambio guardado anula la lectura del carrito que estuviera en camino, para que no lo pise. Las tarjetas con precio que no están agotadas ni por llegar tienen «Agregar a la cotización» (y luego «Agregar otra unidad», descrita por cuántas lleva). Un 401 vuelve al inicio; los demás errores muestran el mensaje de la API.
10. **Pruebas.** La API prueba contra la BD que el carrito usa la lista de la sesión y no acepta una en el cuerpo, el bloqueo (409), la marca de sobre stock, que el PDF tenga los precios y los totales de la BD, el destino, el 404 del PDF de otra sesión y de una conversación ajena, la cola caída, el tope por destino (también con `+etiqueta`), la sesión revocada antes de cotizar, la cotización de un paquete y la supresión de las cotizaciones de una sesión sin código. El worker prueba el envío del PDF de la BD, el reintento con `FALLIDA` en el último intento (aunque falle la lectura), `SIN_MARCA` y que no envíe una sin destinatarios. Vitest prueba el cliente del carrito y la descarga del PDF; Playwright, el diálogo con el carrito simulado, los focos y un celular de 360 × 740 sin barra horizontal. A mano, con la API, la BD, el worker y Mailpit: tres unidades de una silla de 325.000 en la lista 1 dieron 975.000 + 185.250 = 1.160.250 en la web, en el PDF descargado y en el del correo.

## Alternativas consideradas

- **Armar el PDF en la web o guardar el archivo.** En la web, el precio dependería del navegador. Guardar el archivo duplica los datos y obliga a protegerlo aparte; la copia en `QuoteItem` basta para rehacerlo idéntico.
- **Mandar el correo desde la API.** Un SMTP lento frenaría la respuesta y un fallo perdería el correo. La cola reintenta y deja el estado visible en el panel (4.6).
- **Dejar cotizar lo agotado con una nota.** context/09 dice que no se cotiza; comercial lo confirma por otro medio.
- **Exigir el código del correo para cotizar.** La lista por defecto no lo pide para ver precios (ADR-010); pedirlo solo para cotizar frenaría al cliente nuevo. A cambio, los envíos tienen topes por sesión, conexión y destino (docs/03 §30).

## Consecuencias

- **Quien no verificó el código puede mandar una cotización a cualquier correo.** Los topes (5 por sesión y 20 por conexión cada hora, 10 por buzón al día y 100 al día en total para correos escritos) frenan el abuso y cuidan la cuota del proveedor de correo; el texto del correo es fijo, sin nada que escriba el cliente. Riesgo descrito en docs/03 §30; verificar el destino con un código queda en B63.
- **Un correo puede llegar dos veces** si el worker cae justo después de enviarlo y antes de marcarlo; se prefiere a perderlo.
- **Vigencia, copia a comercial y texto legal esperan a Interoffice** (B3, B4). Cambian en `packages/cotizacion/src/textos.ts` y en el worker.
- **Los límites son provisionales** (B62, B63).
- **La imagen Docker del worker y la de la API deben reconstruirse** para que el contenedor envíe cotizaciones (el compose de desarrollo ya le da `SMTP_URL` de Mailpit).
