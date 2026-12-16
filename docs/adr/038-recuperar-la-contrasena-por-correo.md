# ADR-038: Recuperar la contraseña con un enlace al correo

- **Estado:** Propuesta
- **Fecha:** 2026-12-16
- **Relacionado:** [context/12 B92](../../context/12-pendientes-y-preguntas.md), [docs/03 §44](../03-seguridad.md), [ADR-036](036-contrasena-de-los-clientes.md), [ADR-021](021-web-del-cliente.md)

## Contexto

Desde ADR-036, cada cliente entra con su documento y una contraseña. Si la olvida, hoy llama a comercial: el admin confirma por teléfono que habla con el cliente y la borra en su ficha. El cliente crea una nueva al volver a entrar.

El usuario pidió dos cosas:
- recuperar la contraseña por correo, sin llamar;
- ver «Crear una cuenta» junto a «Iniciar sesión» en el inicio, no solo cuando el documento no aparece.

## Decisión

1. **El enlace se pide con el documento** (`POST /api/cliente/recuperar`), con Turnstile (acción `recuperar`).
   - La respuesta siempre es `{ estado: 'ENVIADO' }`, esté o no registrado el documento, con el tiempo mínimo de §2. El correo sale sin esperarlo, y si una importación tiene ocupada la fila del cliente se responde igual (sin el 503). Así este endpoint no agrega una forma de saber si un documento existe; `identificar` y el registro ya lo dicen (ADR-010, ADR-036).
   - Solo un cliente activo recibe el enlace, y solo en su correo registrado. Nadie escribe a qué correo va.
   - Límites: 5 pedidos por IP cada hora, 3 por documento cada hora y 6 por documento al día. Los de documento se gastan exista o no, así el 429 tampoco dice nada.
2. **El enlace** es `https://<web>/restablecer#<token>`.
   - El token tiene 32 bytes aleatorios en base64url. En la BD (`ClientPasswordReset`) se guarda solo su SHA-256, con la fecha de vencimiento: **30 minutos**.
   - Va después del `#`, así que el navegador no lo manda al servidor al abrir la página ni en el `Referer`. La página lo lee y lo borra de la barra de direcciones.
   - Un cliente tiene un enlace vigente a la vez: pedir otro borra los anteriores. Los vencidos de todos se borran de paso.
3. **Usar el enlace:**
   - `POST restablecer/revisar` dice si el enlace sirve, para no pedir la contraseña en vano, y de qué cuenta es, enmascarado («Cédula de ciudadanía terminada en 456»): quien abre un enlace que le mandó otra persona ve que no es su documento.
   - `POST restablecer` recibe el token y la contraseña nueva. La contraseña sigue las reglas de ADR-036: mínimo 8 caracteres, sin palabras del contexto y consultada en Pwned Passwords.
   - Las dos llamadas comparten el límite de 20 por IP cada 10 minutos.
   - Un enlace que no existe, venció, ya se usó o es de un cliente inactivo responde lo mismo: 410 `enlace_vencido`.
4. **Al cambiarla**, en una transacción con la fila del cliente bloqueada:
   - el enlace se borra con todos los del cliente (sirve una sola vez);
   - se cierran sus sesiones abiertas y sus intentos equivocados vuelven a cero, como cuando el admin la borra;
   - se audita `cliente.contrasena_restablecida`, sin la IP, el correo ni el token;
   - `contrasenaAt` no cambia si ya tenía contraseña: **conserva sus conversaciones** (decisión del usuario, context/12 B92). Si no tenía (el admin la borró), empieza ahí, como al crearla;
   - se abre una sesión nueva y el cliente entra al asesor.

   Después sale un aviso al correo registrado («Se cambió la contraseña…»), en texto plano y sin datos del cliente.
5. **Los enlaces se borran también** cuando el admin borra la contraseña, cuando cambia el correo, el documento o la lista del cliente o lo desactiva (`cerrarSesionesDe`), y cuando una importación de clientes cierra sus sesiones. Los vencidos los borra el worker cada noche, con la retención de las conversaciones.
6. **La web:**
   - el inicio muestra «Iniciar sesión» y, aparte, «Crear una cuenta», que abre el registro con el documento en el mismo formulario («Cree su cuenta»);
   - «¿Olvidó su contraseña?» lleva a «Recupere su contraseña», con el documento ya escrito;
   - el aviso dice que, **si el documento tiene una cuenta**, el enlace va en camino, que sirve 30 minutos y que revise la carpeta de correo no deseado;
   - un enlace que no sirve ofrece «Pedir un enlace nuevo» (`/#recuperar`).

## Alternativas consideradas

- **Seguir solo con comercial** (ADR-036): cada olvido es una llamada. El usuario pidió el correo.
- **Un código de 6 dígitos al correo:** pide escribirlo en la misma pestaña y es más fácil de adivinar. El enlace con 256 bits no se adivina y abre la página directamente.
- **El token en la ruta o en un parámetro** (`/restablecer/<token>` o `?t=`): quedaría en los logs de Caddy y de la web, y podría salir en el `Referer`. En el hash no sale del navegador.
- **Decir si el documento existe:** sería más claro, pero dejaría saber qué documentos son clientes.

## Consecuencias

- **Quien controla el correo del cliente controla la cuenta.** Ya pasaba con el aviso de ADR-036. El correo lo cambia solo el admin, y un enlace pendiente se borra al cambiarlo.
- **El correo no tiene cola ni reintentos**, como el aviso de ADR-036: si el envío falla, solo queda el error en el log. El cliente pide otro enlace o llama a comercial (B90).
- **El token queda en el historial del navegador** al abrir el enlace (`replaceState` solo cambia la entrada actual). En un equipo compartido, otra persona podría usarlo si el cliente no terminó: sirve una vez y 30 minutos. Aceptado.
- **Correos molestos:** con un documento público (un NIT) cualquiera puede mandarle al cliente hasta 6 enlaces al día, y cada uno anula el anterior. Lo frenan Turnstile y los topes.
- **Borrar la contraseña desde el panel sigue igual:** sirve cuando el cliente ya no usa el correo registrado.
- Los riesgos aceptados de ADR-036 siguen, salvo «no hay recuperación por correo».
