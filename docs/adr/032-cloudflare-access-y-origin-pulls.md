# ADR-032: Cloudflare Access validado en la API y Authenticated Origin Pulls por zona

- **Estado:** Propuesta
- **Fecha:** 2026-12-14
- **Relacionado:** [docs/03 §38](../03-seguridad.md), [docs/05 §4–§5](../05-guia-despliegue-hostinger.md), [ADR-030](030-endurecimiento-del-vps.md), [ADR-031](031-despliegue-a-produccion.md), [context/12 B75](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 8.2 pide que el panel no abra sin pasar por Cloudflare Access. Después de la 8.3 quedaban dos huecos:

- **Nadie validaba el JWT de Access.** Caddy solo exigía que viniera la cabecera `Cf-Access-Jwt-Assertion` en el host del panel. Cualquier valor servía.
- **El origen aceptaba a cualquier cliente de Cloudflare.** El filtro de `DOCKER-USER` (ADR-030) deja pasar los rangos de Cloudflare, pero esos rangos son de todos sus clientes. Alguien con su propia zona en Cloudflare puede apuntar un registro a la IP del VPS y llegar al origen sin pasar por el WAF ni por la aplicación de Access de esta zona. Con eso basta para mandar una cabecera inventada.

Lo que dice la documentación de Cloudflare:

- Access agrega su JWT en la cabecera `Cf-Access-Jwt-Assertion` (también en la cookie `CF_Authorization`, pero recomienda la cabecera). Se firma con RS256. `iss` es `https://<equipo>.cloudflareaccess.com` y `aud` contiene la etiqueta AUD de la aplicación.
- Las claves públicas están en `https://<equipo>.cloudflareaccess.com/cdn-cgi/access/certs`. Rotan cada 6 semanas y la anterior sigue valiendo 7 días: hay que buscar la clave por `kid` y no fijarla en el código.
- El certificado global de Authenticated Origin Pulls «autentica la red de Cloudflare, pero no identifica la cuenta ni la zona». Para eso está el de zona, con un certificado propio y una CA dedicada.

## Decisión

1. **La API valida el JWT en todo `/admin-api`.** Un hook `onRequest` de Fastify corre antes de leer el cuerpo y antes de las rutas, también en el login, las rutas que no existen y los errores de validación. Mira la ruta de Fastify y la URL sin la consulta, así que `/%61dmin-api/…` tampoco pasa. Sin un JWT válido responde 403 `acceso_denegado` («Solicitud rechazada.») sin decir qué falló.
2. **Validación con `node:crypto`, sin dependencias nuevas** (`apps/api/src/auth-admin/access.ts`):
   - el token, de 8 KiB como máximo y con tres partes en base64url;
   - la cabecera con `alg: RS256` (cualquier otro, también `none`, HS256 o PS256, se rechaza) y `kid`;
   - la firma con la clave de ese `kid`;
   - `iss` igual a `https://<ACCESS_EQUIPO>`; `aud`, texto o lista, con alguna de las AUD configuradas;
   - `exp`, `nbf` e `iat` enteros, con 60 s de holgura de reloj.
3. **Caché de claves.** Se descargan al primer uso y se recargan cada hora, o antes si llega un `kid` desconocido, con un intento cada 30 s como máximo: un JWT con un `kid` inventado no puede hacer que la API golpee a Cloudflare en cada solicitud. Una descarga a la vez, con redirecciones prohibidas, 5 s de plazo y 64 KB de tope. Solo se aceptan claves RSA de 2048 bits o más, con `kid`, para firmar y con `alg` RS256 o sin él. Si Cloudflare no responde, las claves que ya estaban valen hasta 24 h; sin claves, la API responde 503 `servicio_no_disponible`, y el aviso del registro nunca lleva el token.
4. **`ACCESS_EQUIPO` y `ACCESS_AUD`** van en el `.env` del servidor, no son secretos y el compose de producción no arranca sin ellas. En producción, la API exige Access salvo que `ADMIN_ORIGEN` sea local (el compose en una máquina de prueba). La AUD se acepta en hexadecimal de 32 a 128 caracteres, hasta 4 separadas por comas: la documentación no fija el largo (su ejemplo tiene 64), y varias AUD sirven para cambiar de aplicación sin cortar el panel.
5. **Caddy sigue exigiendo que venga la cabecera** en todo el host del panel, para no servir ni las páginas sin pasar por Access. No valida la firma: Caddy no lo hace sin un módulo de terceros, y los datos solo salen de `/admin-api`.
6. **Authenticated Origin Pulls por zona, con una CA propia.** Caddy exige en el saludo TLS un certificado de cliente firmado por `certs/aop-ca.pem` (`client_auth` con `require_and_verify`). Esa CA solo existe para esto: firma un único certificado hoja con `extendedKeyUsage=clientAuth`, que se sube a la zona de Cloudflare. Sin certificado, o con uno de otra CA, no hay TLS. Si falta `aop-ca.pem`, Caddy no arranca y el despliegue se revierte (ADR-031). Comprobado con un Caddy local: sin certificado responde la alerta `certificate required`, con uno de otra CA `unknown ca`, y con el bueno pasa.
7. **La cookie `CF_Authorization` no se usa.** El panel y la API están en el mismo host y Access manda la cabecera en cada solicitud que deja pasar. Leer también la cookie solo agregaría otra fuente.

## Alternativas consideradas

- **Validar el JWT en Caddy.** Necesita un módulo de terceros y una imagen de Caddy propia por mantener. La API ya tiene el contexto, los registros y las pruebas.
- **La librería `jose`.** Hace lo mismo, pero es una dependencia más en el camino de la autenticación. `node:crypto` importa JWK y verifica RS256; el código es corto y está probado con una clave generada en las pruebas.
- **Certificado global de Authenticated Origin Pulls.** Es una casilla, pero lo presenta Cloudflare para todas las zonas: no distingue esta de la de otro cliente.
- **Cloudflare Tunnel.** Quitaría la IP pública del origen y Access llegaría por el túnel. Cambia la red del despliegue (un contenedor más con su token) y lo que ya está probado de la 8.1 y la 8.3. Se puede revisar más adelante.
- **Fijar la clave pública en el `.env`.** Se rompería en cada rotación (6 semanas).

## Consecuencias

- El panel deja de funcionar si Access no protege todo el host del panel: sin JWT, la API responde 403 aunque Caddy deje pasar la página. La aplicación de Access se crea sin rutas, para el host completo.
- Si Cloudflare no sirve las claves por más de 24 h, el panel no funciona hasta que vuelvan. La web del cliente no se afecta.
- El certificado hoja vence (825 días en los comandos de docs/05) y la CA también (10 años). Hay que renovar el certificado antes del vencimiento: subir el nuevo a Cloudflare, esperar a que esté activo y quitar el viejo. La llave de la CA se guarda fuera del VPS, en el gestor de contraseñas de la empresa; en el VPS solo va el certificado de la CA.
- Para probar el compose en una máquina local se usa `MODO_TLS=interno`, sin certificado de cliente.
- Lo que crea el usuario en Cloudflare (la aplicación de Access, su política y el certificado de la zona) queda en context/12 B75.

## Fuentes

- Validar el JWT de Access: https://developers.cloudflare.com/cloudflare-one/identity/authorization-cookie/validating-json/
- Authenticated Origin Pulls por zona: https://developers.cloudflare.com/ssl/origin-configuration/authenticated-origin-pull/set-up/zone-level/
