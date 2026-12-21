# ADR-051: Asesores comerciales, textos legales editables, listas sin tope y agentes sin confirmar la identidad

- **Estado:** Aceptada
- **Fecha:** 2026-12-21
- **Cambia en parte:** [ADR-007](007-autorizacion-del-admin.md) y [ADR-013](013-configuracion-de-ia.md) y [ADR-028](028-aprobacion-de-propuestas.md) (qué pide confirmar la identidad), [ADR-008](008-crud-del-admin-e-imagenes.md) (las listas 1 y 2 dejan de ser las únicas), [ADR-042](042-configuracion-en-la-bd.md) (el `.env` deja de frenar los interruptores de la IA), [ADR-045](045-autorizacion-de-datos-y-seguimiento.md) (los textos legales salen de la BD) y [ADR-050](050-destinatarios-de-los-correos-y-contactar-asesor.md) (WhatsApp sin el número y con nombre)
- **Relacionado:** [docs/03 §52](../03-seguridad.md), [docs/10](../10-manual-del-admin.md), [context/12 B100](../../context/12-pendientes-y-preguntas.md)

## Contexto

El 2026-12-21, después de publicar la v0.26.0, el usuario pidió:

- **Panel:**
  - guardar un agente o activar una versión del prompt sin pedir la contraseña y el código;
  - la ventana «Confirme que es usted» con todo centrado;
  - poder editar la autorización de datos;
  - que los tres interruptores de mejora de la IA se enciendan (decían «Apagado por el servidor»);
  - tantas listas de precios como quiera, no solo dos;
  - subir la imagen en «Nuevo producto»;
  - una lista de asesores comerciales en Empresa y contacto, con nombre y celular, que se agregan, editan y eliminan.
- **Sitio de Offi:**
  - cada asesor con «Hablar con NOMBRE», sin el número, que abra WhatsApp Web («no me está abriendo WhatsApp Web»);
  - que el chat no se mueva solo al escribir ni al abrir «Hablar con un asesor»;
  - el robot junto al título «Offi».

**Decisiones del usuario (2026-12-21):**

- No piden la identidad las acciones del agente: activar un prompt, volver a una versión anterior y guardar el modelo, el respaldo, la temperatura o el tope de tokens. Las claves de los proveedores, el presupuesto, los precios de los modelos, las propuestas del optimizador y los casos de la memoria la siguen pidiendo.
- Un texto nuevo de la autorización lo aceptan **solo los clientes nuevos**. Quien ya aceptó una versión publicada no la vuelve a aceptar. Quien nunca aceptó (los que cargó el admin) o tiene el borrador `borrador-2026-12` sí debe aceptar antes de usar el asesor.
- Se editan **los tres textos legales**: la autorización, la casilla del seguimiento comercial y la página «Política de tratamiento de datos».
- Una lista nueva nace **siempre vacía**.
- Cada asesor tiene el enlace de WhatsApp y un botón «Llamar». Ninguno muestra el número.
- Los nombres de los dos asesores de hoy los pone el usuario en el panel. Mientras tanto, el sitio dice «Hablar con un asesor».
- En el PDF y en los correos sale el nombre y el número («NOMBRE: 313 529 34 49»). En el chat, solo «Hablar con NOMBRE».
- El chat sigue bajando solo cuando el cliente envía un mensaje y mientras Offi responde, si el cliente ya estaba al final. Escribir y abrir «Hablar con un asesor» no lo mueven (lo confirmó el usuario después de la revisión).

## Decisión

1. **Las acciones del agente no piden la identidad.**
   - `POST …/prompts/:id/activar`, `POST …/volver-atras` y `PUT ia/agentes/:agente` ya no llevan `@Reautenticacion`.
   - Siguen con la sesión del admin, el CSRF, Cloudflare Access y la auditoría con el antes y el después.
   - El resto de la IA no cambia.
2. **La ventana «Confirme que es usted» va centrada**: el icono, el título, los textos, las etiquetas, las seis casillas del código y los botones.
3. **Los asesores van en el ajuste `empresa`** (`asesores: { nombre | null, telefono }[]`, hasta 20), con su propia ruta: `PUT /admin-api/configuracion/asesores`.
   - Pide la identidad, como los demás cambios del contacto.
   - Responde 409 `asesores_desactualizados` si otro admin cambió la lista en el medio.
   - Queda en la auditoría con el teléfono oculto, salvo los 4 últimos.
   - Avisa por correo a todos los admins.
   - Un nombre vacío solo se admite en un teléfono que ya estaba sin nombre: así los dos de hoy esperan el suyo sin borrarse.
   - Sin la lista guardada, salen los teléfonos de comercial de antes, sin nombre.
4. **En el sitio, cada asesor es «Hablar con NOMBRE»** (o «Hablar con un asesor» sin nombre) más «Llamar». El número no se escribe, pero va en el enlace (`tel:`, `wa.me`), porque WhatsApp y el teléfono lo necesitan.
   - Offi escribe el nombre en su respuesta y la web lo vuelve enlace.
   - **Por qué no abría WhatsApp Web:** en la v0.26 el número que se veía era un enlace para **llamar** (`tel:`), y WhatsApp era un botón aparte, más pequeño, al lado. En un computador, tocar el número intenta abrir una aplicación de llamadas, no WhatsApp. En el Chrome del usuario, el botón «WhatsApp» sí armaba el enlace de WhatsApp Web (se comprobó el 2026-12-21: sin pantalla táctil, puntero de ratón). Ahora el enlace con el nombre del asesor es el de WhatsApp, y «Llamar» es el de la llamada.
   - **Pantalla táctil:** el sitio decidía con el puntero, y un computador con pantalla táctil abría `wa.me`. Ahora decide por el navegador (`userAgentData.mobile`, Android, iPhone, iPad): solo un celular o una tableta abre la aplicación.
5. **Textos legales en la tabla `TextoLegal`**, una fila por versión, sin `UPDATE` ni `DELETE` (triggers):
   - Tres tipos: autorización, casilla del seguimiento y política.
   - La versión nueva es la fecha del día; si ese día ya hubo una, lleva `.2`, `.3`…
   - Publicar pide la identidad, usa un candado de Postgres, responde 409 `texto_desactualizado` si alguien publicó antes y avisa a todos los admins.
   - Sin filas, rige el texto con que vino el sistema.
   - La API compara lo que acepta el cliente con la versión vigente en la BD. La web lee los textos de `GET /api/cliente/textos-legales`.
6. **Quién vuelve a aceptar**: `autorizacionAceptada` da por buena cualquier versión publicada. Solo `null` y `borrador-2026-12` piden aceptar.
7. **El `.env` ya no frena los interruptores de la IA.** `EVALUADOR_ACTIVO`, `OPTIMIZADOR_COMENTARIOS` y `MEMORIA_DESDE_CONVERSACION` solo dicen si arrancan encendidos. Lo guardado en Configuración manda.
8. **Listas sin tope.** `POST /admin-api/listas` crea la que sigue a la mayor (hasta la 999; pasada esa, la primera libre), vacía y con un candado para que dos admins no tomen el mismo número.
   - Se borra una lista sin clientes ni importaciones que no sea la de defecto. La 1 y la 2 no se borran (409 `lista_base`).
   - El tablero y el Excel filtran por cualquier lista.
9. **Imagen en «Nuevo producto».** El panel crea el producto y luego sube la imagen por la ruta de siempre (`POST /productos/:id/imagenes`), con sus revisiones: tipo, tamaño y recodificación a WebP. Si la imagen falla, el producto queda creado y el panel lo dice.
10. **El chat no se mueve solo.**
    - Bajar al final es `window.scrollTo` cuando llega un mensaje, no `scrollIntoView`.
    - El 👎 no desplaza.
    - Mientras el cuadro del mensaje tiene el foco, `scroll-padding-bottom` es 0.
    - El panel derecho y «Contactar asesor» se desplazan dentro de su caja.

## Alternativas consideradas

- **Pedir la identidad solo al activar un prompt.** El usuario pidió que nada del agente la pida.
- **Que todos los clientes acepten la autorización nueva.** El usuario prefirió que no se interrumpa a quien ya aceptó una versión publicada.
- **Editar los textos legales en el `Ajuste`, como los correos.** Sin el historial no hay prueba de qué aceptó cada cliente (Ley 1581): por eso una fila por versión y sin borrar.
- **Mostrar el número junto al nombre en el chat.** El usuario pidió que no se vea; sí va en el PDF y en los correos.
- **Copiar los precios de otra lista al crear una.** El usuario pidió que nazca vacía.

## Consecuencias

- Con una sesión robada, alguien podría cambiar el modelo o activar un prompt sin el código. Lo detectan la auditoría y los avisos. El riesgo lo asumió el usuario.
- Los interruptores se encienden desde el panel aunque el servidor diga `no`. Encender el evaluador gasta IA y necesita el modelo del EVALUADOR. Encender cualquiera de los tres antes de cerrar B68, B70 y B72 queda bajo la responsabilidad de quien lo hace.
- Un texto legal publicado no se borra. Para corregirlo, se publica otro.
- Los dos asesores de hoy salen como «Hablar con un asesor» hasta que el usuario les ponga nombre.
- Las listas 3 en adelante no tienen precios hasta que se carguen.
