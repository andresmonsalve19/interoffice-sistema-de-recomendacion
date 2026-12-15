# ADR-010: Identificación del cliente: sesión en el servidor, código con HMAC y límites en PostgreSQL

- **Estado:** Aceptada
- **Fecha:** 2026-12-11
- **Relacionado:** [ADR-003](003-modelo-de-datos-y-migraciones.md), [ADR-006](006-autenticacion-del-admin.md), [docs/03 §2 y §15](../03-seguridad.md), [context/08](../../context/08-clientes-y-asignacion.md), [context/12 B5, B13, B16, B32, B33 y C3](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 3.6 resuelve cómo llega el cliente a su lista de precios. Da su documento (NIT, CC o CE). Si su lista es la de defecto, entra sin más. Si su lista exige código (la lista 2), recibe un código de 6 dígitos en el correo registrado, con 10 minutos de vigencia y 5 intentos. Quien no está registrado puede registrarse, y entonces queda en la lista por defecto.

Las reglas que vienen de antes son estas:

- La lista vive en la sesión, en el servidor, y nunca sale del navegador (CLAUDE.md, regla 4).
- Hay que resistir la enumeración de documentos y la fuerza bruta del código (docs/03 §2).

Faltaba decidir cuatro cosas:

- cómo se guarda y se ata el código;
- dónde se cuentan los intentos;
- qué ve el navegador en cada caso;
- qué pasa con la sesión mientras el código está pendiente.

## Decisión

1. **Una sesión por identificación, en `ClientSession`.**
   - La cookie es `__Host-interoffice-cliente` (`HttpOnly; Secure; SameSite=Strict; Path=/`), con un token de 256 bits. En la BD solo queda su SHA-256.
   - La sesión dura 12 horas absolutas (provisional, B32).
   - Cada identificación, registro o verificación **cierra la sesión anterior y emite otro token**. Así no hay fijación de sesión, y subir a la lista 2 rota el token.
   - La sesión guarda la lista (`priceListId`) y, si hay cliente, su `clientId`.
   - **En la lista sin código, el `clientId` no prueba identidad:** basta saber el documento. Una sesión sin `otpVerificadoAt` no ve ningún dato del cliente (ni el nombre, ni el correo, ni sus cotizaciones o conversaciones). La 3.7 y las siguientes solo muestran datos del cliente con `otpVerificadoAt`.
   - La IP se guarda como HMAC (`ipHash`), no en claro, y agrupada como en los límites (punto 5).
2. **Mientras el código está pendiente, la sesión no es del cliente.**
   - La sesión pendiente lleva `clientId` nulo y la lista por defecto. El código (`OtpCode`) apunta al cliente y a esa sesión.
   - Al verificar el código se cierra la pendiente y se crea otra sesión, con el cliente, su lista **leída en ese momento** y `otpVerificadoAt`.
   - Un CHECK de la BD impide `otpVerificadoAt` sin cliente.
   - Así, ninguna ruta que lea la sesión puede dar precios de la lista 2 antes de verificar el código.
3. **El código se guarda como HMAC atado a su sesión.**
   - Se guarda `HMAC(clave, sesionId:codigo)`. La clave se deriva de `MASTER_KEY` con HKDF-SHA256, con un propósito propio (`interoffice:codigo-cliente`).
   - Con solo la BD no se prueban el millón de códigos posibles. El mismo código no sirve en otra sesión.
   - La comparación es en tiempo constante.
4. **Los intentos se reservan antes de comparar.**
   - Una actualización condicional (`attempts < 5`) suma el intento. Si no actualiza ninguna fila, el código está vencido o agotado.
   - Diez solicitudes a la vez no consiguen más de 5 comparaciones.
   - Al acertar, marcar el código usado también es condicional: dos aciertos a la vez abren una sola sesión.
   - Un código nuevo, o un cambio de correo, lista o documento, o desactivar al cliente, anulan los códigos pendientes (`usedAt`). En los tres últimos casos también se cierran las sesiones que esperan código: en el CRUD (3.4) y en la importación (3.5).
   - **La fila del cliente se bloquea** (`SELECT … FOR SHARE`) al crear un código y al verificarlo, y allí se releen el correo, el estado y la lista. El admin y el worker la bloquean `FOR UPDATE` al cambiarla. Así un cambio a la vez espera o ya se ve: el código no sale al correo anterior ni queda una sesión con la lista anterior. El bloqueo va primero, en el mismo orden que el admin, para que no haya bloqueos mutuos. La espera tiene un tope (`lock_timeout` de 3 s, dentro de una transacción de 10 s): si una importación tiene a los clientes bloqueados, la respuesta es 503 (servicio no disponible) en lugar de retener las conexiones. Si el cliente pasó a una lista con código justo en ese momento, entra como visitante: sus límites de códigos no se contaron.
   - Quien vuelve a identificarse con la cookie de una sesión que espera un código vigente lo sigue usando: no se gasta otro código ni le llega otro correo.
5. **Los límites se cuentan en PostgreSQL, en `RateLimitHit`.**
   - Cada intento es una fila con su clave y su hora. La clave es `<regla>:<HMAC del valor>`, así que ni la IP ni el documento quedan en claro.
   - Las reglas son:

     | Regla                                               | Límite                           |
     | --------------------------------------------------- | -------------------------------- |
     | Identificar, por IP                                 | 10 cada 10 minutos               |
     | Identificar, por documento y conexión               | 5 por hora                       |
     | Identificar, por documento desde cualquier conexión | 20 por hora (provisional)        |
     | Registro, por IP                                    | 5 por hora (provisional)         |
     | Verificar, por IP                                   | 30 cada 10 minutos (provisional) |
     | Código, por cliente                                 | 1 por minuto y 5 por hora        |
     | Códigos equivocados, por cliente                    | 15 al día (provisional)          |

   - **La IP se agrupa:** una IPv4 cuenta tal cual (también mapeada en IPv6) y una IPv6 por su red /64. Cambiar de dirección dentro de su /64 no da intentos nuevos.
   - **El límite por documento cuenta por conexión**, para que quien insiste con el documento de otro no deje al dueño sin entrar desde la suya. El total por documento es el techo para quien cambia de IP.
   - **Códigos equivocados:** sin un tope por día, 5 códigos por hora con 5 intentos cada uno darían unos 600 intentos al día contra un cliente. Cada intento cuenta como fallido **antes** de comparar, bajo el bloqueo del limitador, y se devuelve si acierta: ni en paralelo se pasa el tope. Al llegar a 15, no se emiten ni se verifican más códigos de ese cliente hasta que pasen 24 horas. Cada código equivocado deja un aviso en el log con el id interno del cliente (sin datos personales), para las alertas de la fase 8.
   - Verificar sin una sesión que espere un código no anota nada: una ráfaga sin cookie no llena la tabla.
   - Se cuenta y se anota dentro de una transacción con un bloqueo consultivo por clave (`pg_advisory_xact_lock`), en un orden fijo. Una ráfaga no pasa el límite, y dos claves no se bloquean en cruz.
   - Un intento rechazado no se anota: la ventana no se alarga sola. Un intento que no llegó a hacerse (el correo falló) se devuelve.
   - La espera por el bloqueo tiene un tope (`lock_timeout` de 2 s): una ráfaga con la misma clave recibe 429 en lugar de retener todas las conexiones del pool.
   - Cada 429 deja un aviso en el log con la regla (sin el valor).
   - Las filas de más de 24 horas se borran de vez en cuando (1 de cada 100 llamadas).
   - **No se usa Redis.** Con un solo VPS y este volumen, PostgreSQL basta y no agrega un servicio que endurecer y respaldar. Los límites sobreviven a un reinicio y valen para varias réplicas de la API.
6. **El orden protege al documento ajeno.** El límite por IP va primero; después Turnstile y, solo si Turnstile pasó, el límite por documento. Sin resolver Turnstile nadie gasta los intentos de otro documento.
7. **Turnstile falla cerrado.**
   - Se verifica con `siteverify`, con un tope de 5 s. Cualquier falla de Cloudflare es un 403.
   - Se exigen el host de `WEB_ORIGEN` y la acción del formulario (`identificar` o `registro`): un token de un formulario no sirve en el otro.
   - Las claves de prueba de Cloudflare solo se aceptan con la web en local; en producción, la API no arranca con ellas.
8. **Correo por SMTP con nodemailer.**
   - Se usa SMTP, no la API HTTP del proveedor. En desarrollo va a Mailpit, y Brevo (C3) da SMTP. Así no hay un cliente por proveedor.
   - Se exige TLS (STARTTLS en el 587 o TLS en el 465), con TLS 1.2 como mínimo y topes de 5 a 10 s. Solo Mailpit o un servidor en `localhost` quedan sin esa exigencia: se decide por el servidor de correo, no por la web.
   - El correo es solo texto, sin el nombre del cliente.
   - Se envía en la misma solicitud, que espera el envío. Si falla, el código nuevo y la sesión pendiente se anulan, se devuelven los intentos que gastó y la respuesta es 503: no queda un código que nadie recibió, y el reintento no espera el minuto. Al reenviar, el código nuevo queda inactivo hasta que sale el correo; entonces se activa y se anulan los anteriores. Mientras tanto, el cliente sigue usando el que tenía.
   - El correo de las cotizaciones (fase 6) irá por el worker.
9. **Lo que ve el navegador.**
   - `identificar` responde `ACCESO`, `CODIGO_ENVIADO` (con el correo enmascarado, `a***@dominio`) o `NO_REGISTRADO`.
   - Las respuestas de identificar y del registro tardan al menos 400 ms, más un azar de hasta 100 ms.
   - Un cliente desactivado entra como visitante con la lista por defecto, sin aviso (provisional, B32).
   - `GET /api/cliente/sesion` dice el estado. El nombre solo va con una sesión verificada con el código (punto 1). *Cambiado el 2026-12-15 (B55):* el nombre va también sin el código, para el saludo de Offi; el resto de los datos del cliente sigue pidiendo el código.
10. **Registro.**
    - Exige `autorizaDatos: true`. Guarda `habeasDataAt` y la versión del texto (`VERSION_HABEAS_DATA`, hoy un borrador: B5).
    - Deja al cliente en la lista por defecto con origen `REGISTRO`. Nadie elige su lista.
    - Un documento ya registrado da 409, sin cambiar al cliente.
    - La auditoría (`cliente.registrado`) no lleva actor ni IP, y solo los campos sin datos personales.
11. **Rutas públicas protegidas contra CSRF por el origen.**
    - Todo `POST` de `/api/cliente` exige el `Origin` exacto de la web (`WEB_ORIGEN`) y rechaza `Sec-Fetch-Site` de otro sitio.
    - A eso se suman la cookie `SameSite=Strict` y que la API solo acepta JSON.
    - No hay token CSRF: antes de identificarse no hay sesión a la cual atarlo.

## Alternativas consideradas

- **Guardar el código con SHA-256 o argon2.** SHA-256 sin clave se revierte probando el millón de códigos. Argon2 cuesta CPU en cada intento, en una ruta pública. Un HMAC con una clave derivada es barato y no se revierte sin la clave.
- **Dar la lista 2 a la sesión existente al verificar**, sin rotar el token. Es más simple, pero un token filtrado antes de verificar quedaría con la lista 2.
- **Límites en memoria o en Redis.** En memoria se pierden al reiniciar y no se comparten entre réplicas. Redis es otro servicio. Se puede migrar si el volumen lo pide.
- **Responder lo mismo exista o no el documento.** No se puede: quien no está registrado necesita saberlo para registrarse, y el de la lista 2, que le llegó un código. Se acepta el riesgo, con límites, Turnstile y el correo enmascarado (docs/03 §15).
- **Enviar el código por el worker (pg-boss).** Pone la cola entre el cliente y su código, y un fallo de SMTP no llega a la persona. Se revisa si el SMTP de producción es lento.

## Consecuencias

- La web (fase 5) debe mostrar el widget de Turnstile con la acción correcta, enviar `credentials: 'include'` desde el mismo origen, y explicar el 429 y el 503.
- Las rutas del asesor (3.7) toman la lista **solo** de `IdentificacionService.sesionVigente`.
- `RateLimitHit` crece con el tráfico. La limpieza al azar la mantiene acotada. Si hace falta, se pasa a un job del worker. La primera barrera contra las ráfagas desde muchas direcciones es una regla de límite del WAF de Cloudflare en `/api/cliente/*` (fase 8).
- Quien conozca un documento y cambie de IP puede bloquearlo una hora (20 identificaciones con Turnstile resuelto), o dejar a un cliente de la lista 2 sin códigos por un día (15 códigos equivocados, unos 3 códigos con Turnstile resuelto). Se acepta y se vigila (docs/03 §15).
- Producción necesita `WEB_ORIGEN`, `TURNSTILE_SECRET`, `SMTP_URL` y `CORREO_REMITENTE`. La API no arranca sin ellos.
