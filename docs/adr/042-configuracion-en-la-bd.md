# ADR-042: Mi cuenta y la configuración en la base de datos (etapa 7)

- **Estado:** Aceptada
- **Fecha:** 2026-12-17
- **Relacionado:** [ADR-039](039-rediseno-del-panel.md), [ADR-006](006-autenticacion-del-admin.md), [ADR-007](007-autorizacion-del-admin.md), [ADR-013](013-configuracion-de-ia.md), [ADR-025](025-evaluador-asincrono.md), [ADR-036](036-contrasena-de-los-clientes.md), [docs/03 §45](../03-seguridad.md), [docs/11](../11-plan-rediseno-panel.md), [context/12 B94](../../context/12-pendientes-y-preguntas.md) punto (16)

## Contexto

El diseño del panel trae dos pantallas que hoy no existen.

- **Mi cuenta** permite cambiar el nombre, el correo y la app autenticadora. Hasta ahora el correo y la app solo se cambiaban desde la consola del servidor.
- **Configuración** reúne, por temas, valores que estaban fijos en el código o en el `.env`:
  - el contacto de la empresa;
  - los textos de la cotización y de los correos;
  - los tiempos de las sesiones;
  - el bloqueo por intentos;
  - los interruptores de la IA;
  - los límites de las importaciones.

Las decisiones del usuario (2026-12-17) están en B94 punto (16).

## Decisión

### Mi cuenta

1. **Correo nuevo con código.** El admin escribe el correo nuevo y confirma su identidad.
   - Al correo nuevo llega un código de 6 dígitos que dura 15 minutos. En la BD se guarda solo su HMAC, con una clave derivada de `MASTER_KEY` y atada al admin: con un millón de códigos posibles, un `sha256` sin clave se invertiría al instante con una copia de la BD.
   - Se permiten 5 intentos y 5 envíos por hora. Si el correo ya es de otra cuenta, responde 409.
   - Al confirmar, el correo cambia en una transacción con `FOR UPDATE`, **se cierran las demás sesiones** de la cuenta y se avisa al correo anterior. Si otra cuenta toma el mismo correo en ese instante, responde 409 (no 500).
   - La auditoría guarda los dos correos enmascarados y cuántas sesiones se cerraron. Cancelar el cambio también queda (`admin.correo_cambio_cancelado`).
   - Columnas `correoNuevo*` en `AdminUser`, con `CHECK`s (migración `cuenta_admin`).
2. **Cambiar de app.** Con la identidad confirmada se genera un secreto nuevo, cifrado con su propio AAD, que dura 10 minutos.
   - Se activa con un código de la app nueva. Ese código cuenta para el bloqueo.
   - Sin la app vieja, el admin usa su contraseña y un código de recuperación, que se gasta y también cuenta para el bloqueo.
   - La confirmación de identidad se gasta en el cambio: no sirve para otra acción sensible. La auditoría guarda cómo se confirmó (`reautenticacion` o `codigo_recuperacion`, con los códigos que quedan).
   - Al activar la app nueva **se cierran las demás sesiones** (ASVS 7.4.3), como al cambiar la contraseña, y llega un aviso al correo de la cuenta (ASVS 6.3.7). Así, quien tenga una sesión abierta en el celular perdido sale.
   - Los secretos y el código no salen nunca de la BD (`COLUMNAS_SECRETAS`).

### Configuración

3. **Tabla `Ajuste`** con una fila por grupo o por correo: `clave`, `valor` JSON, `updatedAt` y `updatedPorId`.
   - Un `CHECK` limita las claves a las 11 conocidas y otro el tamaño del valor (migración `ajustes`).
   - Si una fila no existe o un campo está fuera de su tope, vale el **original**: el valor que el sistema tenía fijo.
   - Con los originales, todo sale igual que antes: los correos, el PDF y los tiempos (hay pruebas que lo comparan).
4. **Las definiciones** (topes, originales, correos con sus palabras y la palabra que no puede faltar) están en `@interoffice/shared/ajustes`.
   - La API valida con ellas.
   - `GET /admin-api/configuracion` las manda al panel, porque el panel no depende de ese paquete.
5. **Topes.** En la seguridad del panel y en las importaciones, el valor de hoy es el máximo: solo se endurecen.
   - Única excepción: el primer bloqueo, que solo se alarga (de 15 a 60 minutos).
   - Los mínimos los confirmó el usuario el 2026-12-18 (B94 punto 17).
   - La duración máxima de las sesiones del panel también vale para las ya abiertas: acortarla cierra las que pasaron de ese tiempo desde que entraron con el código.
   - El máximo de unidades por línea vale para lo que se agrega al carrito desde que se guarda. Una línea que ya tenía más unidades se cotiza con las que tiene: el admin no cambia un carrito ajeno.
6. **Guardar** (`PUT grupos/:grupo`, `PUT correos/:id`, `DELETE correos/:id` para volver al original):
   - pide confirmar la identidad;
   - toma un candado de transacción, lee lo guardado dentro de él (no de la caché) y guarda;
   - deja en la auditoría solo los campos que cambiaron, con el antes y el después. Los correos de la empresa van enmascarados;
   - **avisa por correo a todos los admins activos** cuando cambia el contacto que ven los clientes (el correo de comercial, los teléfonos o el correo de respuestas) o el texto de un correo, también al volver al original. Usa la cola del aviso de la copia y lleva solo los nombres de lo cambiado, nunca los valores.
7. **Quién lee y cuándo.**
   - **La API** guarda en caché cada grupo 15 s, y la caché se borra al guardar. Lo leen:
     - la sesión del admin, que refresca su política al entrar y en cada solicitud;
     - la sesión del cliente;
     - el chat, la retroalimentación y el carrito;
     - las importaciones y las propuestas;
     - el evaluador, el optimizador y la memoria;
     - los correos al cliente;
     - el contacto en el prompt.
   - **El worker** lee la BD en cada trabajo: la cotización, la alerta del gasto y la limpieza de las importaciones.
   - **La web del cliente** lee `GET /api/cliente/configuracion`, que es pública, revisa el origen, tiene un límite por IP (300 cada 10 minutos) y no cuenta como uso de la sesión. Esa ruta devuelve solo el contacto, los límites y los textos de la cotización. Mientras llega la respuesta, la web usa los originales; si falla, espera 30 s antes de volver a pedirla.
8. **El `.env` como freno.** `EVALUADOR_ACTIVO`, `OPTIMIZADOR_COMENTARIOS` y `MEMORIA_DESDE_CONVERSACION` cambian de significado:
   - `si`: valor de partida encendido;
   - vacío: apagado y se puede encender desde el panel;
   - `no`: siempre apagado. El panel lo muestra así y responde 409 si se intenta encender.

   El compose pasa la variable vacía si falta (`${EVALUADOR_ACTIVO:-}`) y la API toma la cadena vacía como «no fijada»: en producción, sin tocar el `.env`, el panel las puede encender (decisión del usuario del 2026-12-17, B94 punto 18). Encenderlas sigue esperando B68, B70 y B72.
9. **Contacto de Offi.**
   - Al leer el prompt activo, el gateway cambia el renglón del contacto (el de los prompts sembrados) y la marca `{contacto_comercial}` por el contacto que rige. Por eso cambiar el contacto no exige una versión nueva del prompt.
   - La nota del guardián y el mensaje de falla del chat usan el mismo contacto.
   - El guardián de fugas no cuenta como fuga el contacto original ni el que rige, comparados exactos: otro renglón con la misma forma sí cuenta.
   - **El optimizador trabaja con el prompt guardado**, sin el contacto puesto (`configuracion(agente, { crudo: true })`). Así la versión que propone conserva el renglón original o la marca, y un cambio posterior del contacto sigue llegando a Offi. Una propuesta que quite el renglón o la marca se rechaza (`CONTACTO`). Al medirla con el set dorado, el contacto se pone como en el chat.
10. **Las respuestas a la cotización** van, en este orden, a:
    1. el correo de respuestas de Configuración;
    2. `CORREO_RESPUESTAS` del `.env` (el piloto);
    3. el correo de comercial.

    La copia oculta a comercial sigue en su propia ruta (`configuracion/comercial`).
11. **Lo que se ve y no se cambia:**
    - el IVA;
    - las políticas, que se citan literalmente;
    - la autorización de datos y su versión: un texto nuevo es una versión nueva que se hace en el sistema;
    - la dirección que envía los correos;
    - los correos de seguridad del admin y el aviso de la copia.

12. **Lo que no se puede escribir en un correo:**
    - direcciones web (`https://`, `www.` o un dominio como `algo.com`): los enlaces solo los pone el sistema;
    - `{enlace}` en el asunto, o más de una vez en el texto.

    Un correo escrito (por ejemplo `ventas@…`) sí se puede. Los correos de la empresa deben tener una forma sencilla: sin comillas, comas, `<>` ni espacios, que en el encabezado de respuesta podrían agregar otro destinatario.
13. **Correos de la empresa solo de sus dominios** (decisión del usuario, B94 punto 18). Con `DOMINIOS_CORREO_EMPRESA` en el `.env` (por ejemplo `interoffice.com.co`), el correo de comercial y el de las respuestas solo se pueden cambiar a un correo de esos dominios (400 `dominio_no_permitido` en su campo). Solo se revisa lo que cambia: un valor de antes sigue sirviendo hasta que alguien lo toque. Vacío, se acepta cualquier correo.

## Consecuencias

- Un admin puede dejar un correo sin sentido, pero no sin la palabra que lo hace útil (por ejemplo `{enlace}` o `{numero}`), ni con palabras desconocidas, ni con un enlace propio.
- Un admin con la sesión robada podría acortar las sesiones, poner otro teléfono o desviar las respuestas de las cotizaciones. Esos cambios piden confirmar la identidad, quedan en la auditoría y les llegan por correo a todos los admins.
- La caché de 15 s hace que un cambio tarde hasta 15 s en llegar a otras réplicas de la API. Hoy hay una sola.
- La web arranca con los originales y se pone al día al recibir la configuración. Como los límites solo bajan, la web nunca rechaza algo que la API acepte. Lo contrario sí puede pasar un momento: mientras llega la configuración, o con una página abierta desde antes, la web deja escribir hasta el original y la API responde 400. La web avisa que el mensaje es muy largo en vez de no enviarlo sin decir nada.
- El PDF de una cotización se arma al descargarlo, con la empresa y los textos de ese momento: una cotización vieja descargada hoy sale con los datos de hoy. Los precios sí quedan copiados en la cotización (ADR-023). El usuario decidió dejarlo así (B94 punto 18): el PDF siempre lleva el contacto vigente.
- Las consolas (set dorado, evaluador y optimizador) arman solo una parte de la app. Sus módulos están en `cli.module.ts` y una prueba comprueba que los tres arrancan.
