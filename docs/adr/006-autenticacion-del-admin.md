# ADR-006: Autenticación del admin con sesiones en la BD y TOTP propio
- **Estado:** Aceptada
- **Fecha:** 2026-12-11
- **Relacionado:** [docs/03 §2 y §11](../03-seguridad.md), [ADR-003](003-modelo-de-datos-y-migraciones.md), [docs/02 §5](../02-arquitectura.md), [context/12 C6](../../context/12-pendientes-y-preguntas.md)

## Contexto
El panel admin gestiona precios, clientes y claves de IA: el usuario pidió que el acceso sea "muy seguro" (docs/03). docs/03 §2 fija los requisitos: Argon2id (m = 64 MiB, t = 3), TOTP obligatorio con 10 códigos de recuperación, bloqueo progresivo, sesión en el servidor con cookie `__Host-` SameSite=Strict, 30 min de inactividad y 8 h absolutas, rotación al iniciar sesión y registro de IP y user-agent. El esquema (ADR-003) ya traía `AdminUser` y `AdminSession`. Falta decidir cómo se implementa sin agrandar la superficie de dependencias de la autenticación.

## Decisión
1. **Sesiones opacas en la BD**, no JWT: un token de 256 bits en la cookie y su SHA-256 en `AdminSession`. Revocar es un `UPDATE`; cerrar todas las sesiones o desactivar una cuenta surte efecto en la siguiente solicitud.
2. **Dos niveles de sesión.** La contraseña deja una sesión **pendiente** (10 min) que solo sirve para el segundo factor o para enrolarlo. Al pasarlo se revoca la pendiente (una sola vez, con una actualización condicional) y se emite otra con otro token: la rotación ocurre al subir de privilegio.
3. **Argon2id de `node:crypto`** (Node ≥ 24.7) en formato PHC estándar, verificado con el vector de la implementación de referencia. Hasta 2 cálculos a la vez y 20 en espera; más allá, 503. `UV_THREADPOOL_SIZE=8` en la imagen.
4. **TOTP implementado en el proyecto** (RFC 6238, HMAC-SHA1, 6 dígitos, 30 s, ±1 paso), unas 60 líneas probadas con los vectores de los RFC 4226 y 6238. El secreto va cifrado con AES-256-GCM, la `MASTER_KEY` del entorno y `tabla:columna:id` como datos asociados; se guarda la versión de la clave. El último paso usado (`totpUltimoPaso`) impide repetir un código.
5. **Bloqueo con el intento reservado antes de verificar**: una sola actualización suma el intento, fija el bloqueo desde el quinto (15 min, luego el doble hasta 24 h) y olvida los fallos de más de 24 h. Si la contraseña es correcta, el intento se devuelve. Una ráfaga simultánea no consigue más de 5 verificaciones (probado con 10 conexiones).
6. **Guardia global que protege por defecto**: toda ruta bajo `/admin-api` exige sesión completa salvo que declare `@AccesoAdmin('publico' | 'pendiente')`.
7. **Primer ingreso por consola**: la cuenta se crea (o se restablece) con una contraseña al azar que se muestra una vez, y hay 24 h para entrar y enrolar el TOTP (`enrolarAntesDe`). Desde la revisión ASVS L2, al enrolar la persona cambia esa contraseña por una propia ([ADR-035](035-revision-asvs-l2.md)).
8. **El repositorio es una interfaz**: Prisma con SQL crudo donde la atomicidad importa, y un doble en memoria con la misma semántica para las pruebas de HTTP. El SQL se prueba contra PostgreSQL con el rol de la aplicación.

## Alternativas consideradas
- **JWT con refresh token**: no se puede revocar sin una lista negra en la BD, que es otra forma de tener sesiones en el servidor, con más piezas.
- **Librerías `otplib` u `otpauth`** para el TOTP: código ajeno en la ruta de autenticación para algo de pocas líneas y con vectores oficiales. Si algún día hace falta otro algoritmo (SHA-256, 8 dígitos), se reconsidera.
- **`argon2` o `@node-rs/argon2`**: binarios nativos o scripts de instalación (pnpm pide aprobarlos) para lo mismo que ya trae Node 24. El formato PHC deja cambiar de implementación sin rehacer los hashes.
- **Passport o un proveedor externo (Auth0, Clerk)**: más dependencias o datos fuera del VPS para un panel de pocas personas. Cloudflare Access ya va delante del subdominio (fase 8).
- **Bloqueo solo con contador después de verificar**: una ráfaga paralela verifica muchas contraseñas antes de que el contador llegue a 5.

## Consecuencias
- La API exige Node ≥ 24.7 y `MASTER_KEY`. Si se pierde la clave, los TOTP no se descifran y las cuentas se restablecen por consola. La rotación con recifrado queda pendiente (hoy otra versión da 500).
- Cada solicitud del admin hace una consulta para validar la sesión (y una escritura por minuto como mucho para la última actividad). Con pocas personas es despreciable.
- El TOTP propio se mantiene en el proyecto; sus pruebas con vectores oficiales son la red de seguridad.
- El bloqueo por cuenta deja que alguien que conozca un correo bloquee esa cuenta. Lo mitigan el límite por IP y Turnstile (3.6) y Cloudflare Access (fase 8): el admin no se expone sin ellos.
  - **Actualización (endurecimiento del login, después de la 3.6):** las contraseñas erradas del login ya no cuentan para el bloqueo de la cuenta. Se cuentan por correo y conexión (5 cada 15 min) y por correo (50 al día), con un tope por conexión (20 cada 15 min) y Turnstile, en el limitador de `RateLimitHit` de la identificación del cliente ([ADR-010](010-identificacion-del-cliente.md)). El bloqueo progresivo queda para los fallos con una sesión (códigos y reautenticación), que exigen la contraseña. El login responde con un tiempo mínimo de 400 ms y audita `acceso_bloqueado` una vez por cuenta y motivo cada 15 min. El riesgo cambia de forma, no desaparece: el tope diario por correo lo puede llenar una sola conexión en unas 2 h y sostenerlo, y entonces nadie entra con esa cuenta; la consola lo levanta (`admin desbloquear`) y Cloudflare Access lo cierra. Detalle en docs/03 §11; valores y opciones en context/12 B34.
- Los pendientes (CSRF, RBAC, reautenticación, cambio de contraseña, tiempo mínimo de respuesta, tope de la auditoría y limpieza de sesiones) están en docs/03 §11. CSRF, reautenticación y cambio de contraseña los resolvió la 3.3; el RBAC se descartó ([ADR-007](007-autorizacion-del-admin.md)).
