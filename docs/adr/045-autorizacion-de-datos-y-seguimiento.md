# ADR-045: Autorización de datos definitiva y seguimiento comercial aparte

- **Estado:** Aceptada
- **Fecha:** 2026-12-17
- **Relacionado:** [ADR-021](021-web-del-cliente.md), [ADR-036](036-contrasena-de-los-clientes.md), [ADR-043](043-datos-del-tablero.md), [ADR-044](044-tablero-del-inicio.md), [docs/03 §46](../03-seguridad.md), [context/12 B5 y B94](../../context/12-pendientes-y-preguntas.md) puntos (20) y (21)

## Contexto

La web usaba un borrador de la autorización de datos (`borrador-2026-12`). Ese texto no cubría el seguimiento comercial (ADR-043 punto 1). Mientras llegaba el texto nuevo, el usuario asumió el riesgo legal de mostrar las listas del tablero con nombres (ADR-044 punto 1, `SEGUIMIENTO_RIESGO_ASUMIDO`).

El 2026-12-17 el usuario dio los datos que faltaban:
- NIT 901.735.027-1 y el correo `comercial@interoffice.com.co` para ejercer los derechos;
- contacto por correo y por WhatsApp;
- el servidor del VPS y las copias de seguridad (Backblaze B2) están en Estados Unidos, lo que confirmó después de las revisiones;
- OpenAI, Anthropic y Google como proveedores de IA;
- la política de tratamiento de datos, que se publica en la web;
- el seguimiento comercial como casilla aparte y opcional.

## Decisión

1. **Texto definitivo**, versión `2026-12-17` (`TEXTO_HABEAS_DATA` en `@interoffice/shared`, con su SHA-256 fijado en la prueba).
   - Nombra al responsable, los datos, las finalidades, los proveedores con su país, los plazos, los derechos, el canal y los plazos de respuesta de la ley.
   - Los plazos de conservación son los del sistema: conversaciones, cambios del carrito, clics, búsquedas sin resultado y la huella de la conexión a los 90 días. La cuenta y las cotizaciones se guardan hasta que el cliente pida suprimirlas; las cotizaciones quedan solo con cifras. Las copias de seguridad cifradas guardan todo hasta unos 6 meses más (ADR-033).
   - Todos los proveedores están fuera de Colombia y se nombran con su país; el cliente autoriza la transferencia (Ley 1581, art. 26).
   - Sobre la IA dice solo lo que el sistema hace: oculta los correos y los números de documento **que reconoce** (ADR-019). El ocultador no reconoce un documento de menos de 7 dígitos; ocultar siempre el documento y el correo del propio cliente queda pendiente (context/12 B5).
2. **Seguimiento comercial aparte y opcional** (`TEXTO_SEGUIMIENTO`, versión `VERSION_SEGUIMIENTO`).
   - Se guarda en `Client.seguimientoAt` y `Client.seguimientoVersion`. Un `CHECK` exige que vayan juntos.
   - Al registrarse va sin marcar.
   - Aceptar la versión vigente es una sola vez: si ya la tiene (otra pestaña la aceptó), la API no cambia nada ni audita. Así una pestaña vieja no retira el seguimiento sin querer.
   - **Retirarlo** a pedido del cliente es «Retirar el seguimiento…» en la ficha del panel (`POST admin-api/clientes/:id/retirar-seguimiento`), auditado como `cliente.seguimiento_retirado`. Solo reduce el tratamiento, así que no pide reautenticación.
   - Sin el seguimiento (al aceptar sin la casilla o al retirarlo), los cambios del carrito y los clics guardados quedan sin cliente ni conversación.
3. **Quien entra con otra versión la acepta antes de usar el asesor.**
   - Incluye a los clientes que cargó el admin, que nunca aceptaron nada.
   - `GET api/cliente/sesion` dice `autorizacionPendiente`, y la web muestra la autorización con las dos casillas.
   - `GuardiaCliente` responde 403 `autorizacion_pendiente` en todas las rutas del asesor hasta aceptarla. La web no es la única barrera.
   - `POST api/cliente/autorizacion` exige la sesión, el origen de la web y las versiones vistas (409 si cambiaron), con 5 por hora por sesión y la fila del cliente bloqueada. Queda en la auditoría como `cliente.autorizacion_aceptada`, solo con las versiones.
   - Si la versión cambia con la página abierta, el 403 hace que la web muestre la autorización sin perder el chat. Esa pantalla tiene el aviso de inactividad y vuelve al inicio si la sesión venció.
4. **Fin del riesgo asumido.**
   - `SEGUIMIENTO_RIESGO_ASUMIDO` pasa a `false`. Solo quien aceptó la casilla del seguimiento se vincula en los cambios del carrito y en los clics, y sale con nombre en el tablero (`conSeguimiento` y `vinculoDeSeguimiento` leen `seguimientoVersion`).
   - La migración `autorizacion_seguimiento` deja sin cliente ni conversación los `CartEvent` y `ContactClick` guardados antes, como pedía ADR-044 punto 1.
   - El borrado nocturno repite esa limpieza para lo que no tiene el seguimiento o es de antes de aceptarlo. Así se repara lo que guarde una versión vieja durante un despliegue o una vuelta atrás. Los clics de antes de aceptarlo tampoco salen con nombre en el tablero.
5. **Política de tratamiento de datos** en `/politica-de-datos` de la web.
   - Sigue el artículo 2.2.2.25.3.1 del Decreto 1074 de 2015: responsable, tratamiento y finalidades, derechos, área que atiende, procedimiento con los plazos de los artículos 14 y 15 de la Ley 1581, y vigencia.
   - La enlaza el texto completo de la autorización, que se despliega bajo su casilla.
6. **Panel:** la ficha del cliente muestra la autorización y el seguimiento, con fecha y versión. La auditoría guarda las versiones (`habeasDataVersion`, `seguimientoVersion`), sin fechas.

## Consecuencias

- Al desplegar la versión, todos los clientes de hoy ven la autorización la próxima vez que entren. Las listas con nombres del tablero quedan vacías hasta que acepten el seguimiento.
- Cambiar el texto exige versión nueva y otra aceptación de todos. Los cambios de la política se publican con su fecha.
- Conviene que un abogado revise el texto y la política (context/12 B5). Para corregirlos, se cambia la versión.
- La huella de la conexión de las sesiones sin uso en 90 días se borra cada noche (queda vacía).
- El registro no pide teléfono. El contacto por WhatsApp es al número que el cliente le haya dado a Interoffice por su cuenta.
