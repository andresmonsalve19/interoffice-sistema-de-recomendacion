# ADR-007: Autorización del admin: un solo rol, token CSRF de la sesión y reautenticación
- **Estado:** Aceptada
- **Fecha:** 2026-12-11
- **Relacionado:** [docs/03 §2, §5 y §12](../03-seguridad.md), [ADR-006](006-autenticacion-del-admin.md), [context/12 C6](../../context/12-pendientes-y-preguntas.md)

## Contexto
La tarea 3.3 del plan pedía RBAC con tres roles (superadmin, comercial y lector), CSRF, reautenticación en acciones sensibles y auditoría con antes y después. Al validar la matriz de permisos, el usuario decidió que **solo existe el admin**: no quiere roles comercial ni lector, y los clientes solo usan el asesor, nunca el panel. docs/03 §2 preveía un token CSRF "de doble envío" y la comprobación de `Origin`.

## Decisión
1. **Sin RBAC.** Se quitan `AdminUser.rol` y el tipo `RolAdmin` (migración `sin_roles_admin`). Toda cuenta del admin tiene acceso completo. Las cuentas se crean y restablecen solo por consola; el panel no las administra, así que no hay ruta para crear cuentas ni subir privilegios.
2. **CSRF en dos capas**, encima de `SameSite=Strict` y de aceptar solo JSON:
   - el `Origin` exacto del panel (`ADMIN_ORIGEN`) en todo cambio bajo `/admin-api`, y `Sec-Fetch-Site: same-origin` si viene;
   - con sesión, un **token sincronizador sin estado**: HMAC-SHA256 del token de la cookie, que el panel recibe en el cuerpo de las respuestas y devuelve en `X-CSRF-Token`.
3. **Reautenticación por sesión**: contraseña + TOTP marcan `AdminSession.reauthAt` y abren 5 minutos para las rutas con `@Reautenticacion()`. Cuenta para el bloqueo progresivo y cierra la sesión si la cuenta se bloquea.
4. **Auditoría con lista permitida**: cada entidad declara qué campos pueden ir a `antes` y `despues`; al editar se guardan solo los que cambiaron.

## Alternativas consideradas
- **RBAC con los tres roles del plan**: el usuario no lo quiere; mantener permisos por rol sin roles reales es código y superficie de error sin uso. Si algún día hay otra persona con menos permisos, se agrega con un ADR nuevo.
- **Doble envío con cookie legible** (`__Host-…-csrf` sin HttpOnly): exige una segunda cookie y que el panel la lea con JavaScript; el token derivado de la sesión no guarda nada, cambia con cada sesión y no lo puede fijar otro subdominio.
- **Token CSRF aleatorio guardado en `AdminSession`**: otra columna y otra lectura, sin ventaja frente al HMAC del token que ya es secreto.
- **Reautenticación de un solo uso**: obliga a escribir la contraseña y el código en cada acción sensible seguida (p. ej. varias importaciones). La ventana de 5 minutos es la que fija docs/03.
- **Lista de campos prohibidos en la auditoría**: un campo nuevo con datos personales entraría sin que nadie lo decida. La tabla es inmutable y la Ley 1581 exige poder suprimir datos personales.

## Consecuencias
- El panel debe llamar a `/admin-api` en su **mismo origen** y guardar en memoria el token CSRF que le da la API; tras recargar la página lo pide con `GET /admin-api/auth/sesion`.
- `ADMIN_ORIGEN` es obligatoria en producción.
- Un clic en una acción sensible puede pedir contraseña y código: la UI (fase 4) muestra el diálogo al recibir `reautenticacion_requerida` y repite la acción.
- Quien tenga una cuenta del admin puede hacer todo: el control está en quién recibe una cuenta (consola del servidor), Cloudflare Access (fase 8) y la auditoría.
- Cada módulo que audite una entidad nueva agrega su lista de campos y pasa por `auditor-seguridad`.
