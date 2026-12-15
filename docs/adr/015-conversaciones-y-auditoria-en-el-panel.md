# ADR-015: Conversaciones, cotizaciones, retroalimentación y auditoría en el panel

- **Estado:** Propuesta
- **Fecha:** 2026-12-12
- **Relacionado:** [ADR-003](003-modelo-de-datos-y-migraciones.md), [ADR-007](007-autorizacion-del-admin.md), [ADR-012](012-frontend-del-panel-admin.md), [ADR-014](014-tablero-de-gasto-en-vivo.md), [docs/03 §5 y §22](../03-seguridad.md), [context/12 B42](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 4.6 cierra el panel admin con RF-A9, «ver conversaciones, cotizaciones y retroalimentación», y RF-A10, «auditoría de todos los cambios» (context/10).

Las tablas existen desde la migración inicial (ADR-003): `Conversation`, `Message`, `Recommendation`, `Quote`, `QuoteItem`, `Feedback` y `UsageEvent`. Quien las llena es el chat de la fase 5 y la cotización de la fase 6; hoy solo tienen datos de prueba. La auditoría ya se escribe desde la 3.3 y tiene su consulta con cursor (`GET admin-api/auditoria`).

Lo que escribe el cliente en el chat puede traer datos personales (nombre, teléfono, dirección, documento), así que leer una conversación no es lo mismo que leer el catálogo.

## Decisión

1. **Tres grupos de rutas de solo lectura**, con la guardia y los esquemas estrictos de siempre:
   - `GET admin-api/conversaciones` y `/conversaciones/:id`;
   - `GET admin-api/cotizaciones` y `/cotizaciones/:id`;
   - `GET admin-api/retroalimentacion`.
   No hay escrituras: el admin no edita ni borra conversaciones ni cotizaciones desde el panel.
2. **Las lecturas con datos personales quedan en la auditoría**, sin antes ni después:
   - abrir una conversación (`conversacion.consultada`, entidad `Conversation`): trae la transcripción;
   - abrir una cotización (`cotizacion.consultada`, entidad `Quote`): trae los correos a los que se envió;
   - cada página de retroalimentación (`retroalimentacion.consultada`, entidad `Feedback`, sin id): trae los comentarios de los clientes.

   Los listados de conversaciones y cotizaciones no se auditan: muestran conteos, el nombre del cliente y el costo, no el texto. Una petición que falla por sesión, CSRF u origen no escribe nada.
3. **Lo que se muestra y lo que no:**
   - la transcripción va como texto plano (React lo escapa): los 500 mensajes más recientes, con cuántos de los más antiguos se omitieron;
   - recomendaciones, cotizaciones y calificaciones del detalle van hasta 200 cada una, con cuántas se omitieron;
   - no se devuelven las llamadas a herramientas (`toolCalls`) hasta que la fase 5 fije su formato;
   - de la cotización se dice si tiene PDF (`tienePdf`), nunca la ruta del archivo; descargarlo llega con la fase 6;
   - el listado de cotizaciones dice a cuántos correos se envió, no cuáles; el detalle sí los muestra;
   - la retroalimentación trae un extracto de 300 caracteres del mensaje calificado solo si es del asesor; si es del cliente, no trae texto y el admin lo lee en la conversación (que sí se audita).
4. **Fechas en días de Colombia (UTC−5)**, como el tablero de gasto (ADR-014). En los filtros, `hasta` incluye el día entero. En la auditoría, el panel convierte los días a instantes con `-05:00` y pide `hasta` como la medianoche del día siguiente.
5. **Sin búsqueda en el texto de los mensajes.** Se filtra por fechas, estado, lista, calificación y cliente. Buscar en lo que escriben los clientes permitiría barrer datos personales y pide un índice de texto; se reconsidera cuando haya volumen real.
6. **Paginación:** conversaciones, cotizaciones y retroalimentación usan página y tamaño (hasta 100 por página), como los demás listados (ADR-012). La auditoría sigue con su cursor (fecha e id) y el panel agrega «Ver 50 más» en la misma tabla: es un registro que solo crece y una página numerada se correría al llegar registros nuevos.
7. **El visor de la auditoría muestra solo lo que ya se guarda**: los campos permitidos de `CAMPOS_AUDITABLES` (sin contraseñas, claves ni códigos). Muestra los campos que cambiaron (todos, al crear o al borrar), con nombres en español para las acciones y los campos conocidos, y enlaza a la ficha de productos, listas, clientes, conversaciones y cotizaciones.
8. **Suprimir un cliente anonimiza sus conversaciones** en la misma transacción: el texto de sus mensajes, el motivo de las recomendaciones, los comentarios de sus calificaciones y el resumen del evaluador se reemplazan por «[Suprimido a solicitud del titular]», y las llamadas a herramientas se borran. Se conservan los conteos, los costos y las calificaciones (útil o no útil), que no identifican a nadie y sirven a las métricas. Cada conversación anonimizada deja `conversacion.anonimizada` en la auditoría.

## Alternativas consideradas

- **Auditar también los listados de conversaciones y cotizaciones:** descartada. Sin texto de mensajes ni correos, la lectura masiva expone poco; auditarlos llenaría el registro con cada filtro. La retroalimentación sí se audita por página porque trae comentarios. El tope por sesión de lecturas masivas sigue pendiente (docs/03).
- **Borrar las conversaciones al suprimir al cliente:** descartada. Se perderían el costo y las métricas de calidad; anonimizar el texto basta para la supresión.
- **Ocultar el nombre del cliente en los listados:** descartada. El admin lo necesita para hacer seguimiento, y ya lo ve en `/clientes`.
- **Paginar la auditoría por número de página:** descartada por lo dicho en el punto 6.
- **Una sola sección «Seguimiento» con pestañas:** pospuesta. Por ahora la navegación pasa «Mi cuenta» al encabezado y se vuelve un menú desplegable en pantallas angostas; si crece, se agrupan.

## Consecuencias

- Cada apertura de una conversación o una cotización, y cada página de retroalimentación, suma una fila a la auditoría; el visor permite ver quién leyó qué.
- En desarrollo, el modo estricto de React pide dos veces cada detalle y deja dos filas; en producción, una.
- Una petición `HEAD` a un detalle también se audita, porque Fastify la atiende con la misma ruta.
- El cliente de una conversación se encuentra por su sesión: si la sesión se borra, la conversación queda «sin identificar» y la supresión no la alcanza. Hoy las sesiones no se borran; si eso cambia, la conversación debe guardar el cliente.
- Mientras no exista el chat (fase 5), los listados estarán vacíos salvo con datos de prueba.
- Cuando la fase 5 defina las herramientas, habrá que decidir si sus llamadas se muestran y con qué redacción.
- La fase 6 agrega la descarga del PDF; esa ruta sí debería auditarse, porque el PDF lleva los datos del cliente, y la supresión deberá borrar los PDF.
- Si el asesor llega a escribir en Markdown, mostrarlo con formato exigirá sanear el HTML; hoy se muestra como texto plano.
