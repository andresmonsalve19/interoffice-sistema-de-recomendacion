# ADR-036: Contraseña de los clientes

- **Estado:** Propuesta
- **Fecha:** 2026-12-15
- **Relacionado:** [context/12 B88 y B89](../../context/12-pendientes-y-preguntas.md), [docs/03 §42](../03-seguridad.md), [ADR-010](010-identificacion-del-cliente.md), [ADR-011](011-sesion-del-cliente-y-su-lista.md), [ADR-021](021-web-del-cliente.md), [ADR-035](035-revision-asvs-l2.md)

## Contexto

Hasta la 0.11, el cliente de la lista 1 entraba solo con su cédula o su NIT, y el de la lista 2 con el documento y un código de 6 dígitos que llegaba a su correo registrado (ADR-010). Quien supiera el documento de un cliente de la lista 1 entraba como él: veía su nombre, le mandaba cotizaciones a su correo y la conversación quedaba a su nombre. Un NIT es público y una cédula se consigue fácil.

El usuario pidió una contraseña para todos los clientes, de la lista 1 y de la 2, sin segundo factor y sin código al correo. Tampoco quiere visitantes: necesita los datos de quien cotiza para hacerle seguimiento (context/12 B88).

## Decisión

1. **Entrar es siempre documento y contraseña**, para la lista 1 y la 2. No hay código al correo ni segundo factor. La lista sigue atada a la sesión en el servidor (ADR-011).
2. **La primera vez, el cliente crea su contraseña ahí mismo.** `identificar` responde:
   - `CONTRASENA` si ya la tiene;
   - `CREAR_CONTRASENA` con el correo enmascarado si no la tiene;
   - `NO_REGISTRADO` si el documento no está.

   `contrasena` la crea y abre la sesión en el mismo paso. Si dos la crean a la vez, gana la primera.
3. **Aviso al correo registrado** cuando se crea la contraseña, sin el nombre, el documento ni la lista: «Si no fue usted, comuníquese con Interoffice», con los teléfonos y el correo de comercial. El aviso sale aparte: si falla, la contraseña se queda creada y se anota el error sin datos personales.
4. **El registro pide la contraseña.** El cliente nuevo queda con contraseña desde el principio y no recibe el aviso.
5. **Reglas de la contraseña nueva:**
   - Mínimo 8 caracteres sin las palabras del contexto. Son las mismas del admin (la empresa, la ciudad, el negocio), más el nombre, el correo y el documento del cliente.
   - No puede estar en Pwned Passwords, consultado por k-anonimato como en ADR-035.
   - Se guarda con argon2id, el mismo de las contraseñas del admin.
6. **Si la olvida, la borra el admin.** El cliente llama a comercial y, en la ficha del cliente, el admin usa «Borrar contraseña».
   - Hay que reautenticarse.
   - El borrado cierra las sesiones del cliente y pone en cero sus intentos.
   - El cliente crea una nueva la próxima vez que entra.
   - No hay recuperación por correo. *(Cambió en la 0.13: [ADR-038](038-recuperar-la-contrasena-por-correo.md).)*
7. **Topes:**
   - Se mantienen Turnstile y los límites de `identificar` por IP y por documento.
   - Hay 30 intentos de contraseña por IP cada 10 minutos.
   - Hay 10 contraseñas equivocadas por cliente y conexión en una hora: así quien adivina desde su red no deja fuera al dueño desde la suya.
   - Hay 30 equivocadas por cliente en 24 horas, desde cualquier conexión.
   - Cada intento cuenta como fallido antes de comparar, y se devuelve si acierta o si argon2 no pudo comparar. El admin ve el conteo y puede liberarlo.
   - Entrar con un documento desconocido o sin contraseña gasta los intentos del documento, como identificarse.
   - Una contraseña nueva rechazada no gasta los intentos del documento ni del registro.
   - El cupo diario de tokens del chat es por cliente y, más alto, por conexión. Los topes del correo de las cotizaciones quedan para los clientes que se registraron solos, cuyo correo nadie verificó.
8. **Sin pistas para quien no sabe la contraseña.** Un documento sin cliente y una contraseña equivocada dan el mismo error. Al entrar, la cuenta inactiva se revela solo después de acertar; al crear la contraseña responde 403 antes, porque `identificar` ya dijo que el documento existe. El tiempo mínimo de respuesta del controlador se conserva.
9. **No hay visitantes.** Toda sesión es de un cliente. La cotización va siempre a su correo registrado.
10. **Expandir y contraer.** La migración `contrasena_cliente` agrega `contrasenaHash` y `contrasenaAt` con un CHECK que obliga a tener las dos o ninguna. `OtpCode` y `requiereOtp` se quedan hasta una migración posterior (B89), para poder volver a la 0.11 sin perder datos.

## Alternativas consideradas

- **Código al correo para la lista 1 también.** Corrige el hueco sin contraseñas, pero exige el correo en cada ingreso. El usuario prefirió la contraseña («así eliminamos el uso de correo para verificar»).
- **Contraseña con un segundo factor** (código al correo o app). Es más seguro, pero el usuario lo descartó por sencillez.
- **Confirmar el correo antes de crear la contraseña.** Cerraría el riesgo de que alguien reclame la cuenta primero. El usuario pidió algo más sencillo, sin códigos, y aceptó el riesgo con el aviso al correo.
- **Visitantes sin cuenta con la lista 1.** Bajaría la fricción, pero Interoffice perdería los datos para el seguimiento (decisión del usuario).
- **Recuperación por correo** con un enlace. Es una pieza más que proteger (enlaces, vencimientos, topes). Con pocos clientes que olvidan, el usuario prefirió que lo resuelva comercial.

## Consecuencias

- **Riesgo aceptado** (context/12 B88): quien sepa el documento de un cliente que todavía no tiene contraseña y entre antes que él la crea y se queda con la cuenta, también la de la lista 2. Al cliente real le llega el aviso, avisa a Interoffice y el admin borra la contraseña. Mientras tanto, el intruso ve los precios de la lista y puede mandar cotizaciones al correo del cliente, nunca a otro.
- **La lista 2 baja de dos pasos a uno.** Antes, ver la lista 2 exigía acceso al correo del cliente; ahora basta su contraseña. ADR-035 ya la contaba como un solo factor (ASVS 6.3.3).
- **Las sesiones abiertas antes de la 0.12:** las de la lista 1 se cierran en su primer uso, porque no tienen `otpVerificadoAt`; las de la lista 2 que verificaron el código siguen hasta que vencen (12 horas como máximo). Para cortarlas todas al desplegar: `admin cerrar-sesiones --todas --confirmar`, que también cierra las del panel.
- **Bloqueo masivo aceptado:** quien conozca muchos documentos puede gastar las 30 equivocadas al día de cada uno desde varias conexiones. Lo frenan Turnstile y los límites por IP y por documento; el admin libera los intentos. Una cookie de dispositivo conocido queda pendiente (B90).
- **El VPS necesita salida a `api.pwnedpasswords.com`** para crear contraseñas y registrar clientes. Si no responde, falla cerrado igual que en el admin.
- **Más trabajo para comercial:** cada olvido es una llamada y un borrado en el panel. Si se vuelve frecuente, se puede reconsiderar la recuperación por correo.
- **Se reemplaza la regla 5 de CLAUDE.md** («la lista 2 exige OTP al correo registrado»). ADR-010 y ADR-021 quedan como historia de cómo era antes.
