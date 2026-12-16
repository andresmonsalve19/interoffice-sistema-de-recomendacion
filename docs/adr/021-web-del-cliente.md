# ADR-021: Web del cliente: identificación en páginas de cliente y la API como única autoridad

- **Estado:** Propuesta
- **Fecha:** 2026-12-13
- **Relacionado:** [ADR-010](010-identificacion-del-cliente.md), [ADR-011](011-sesion-del-cliente-y-su-lista.md), [ADR-012](012-frontend-del-panel-admin.md), [docs/03 §28](../03-seguridad.md), [context/12 B5 y B52–B57](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 6.1 arma la entrada de la web del cliente (`apps/web`, Next.js 16): identificación con cédula o NIT, registro con la autorización de datos y la pantalla del código que llega al correo. La API ya decide todo (ADR-010 y ADR-011):

- qué lista tiene el documento y si pide código;
- la cookie `__Host-interoffice-cliente` (`httpOnly`, `SameSite=Strict`);
- el origen exacto, Turnstile y los límites de intentos guardados en la BD.

A la web le tocaba decidir:

- dónde se revisa la sesión;
- cómo se protege la página (CSP, caché, marcos);
- qué pasa al salir si la API no responde;
- cómo se ve cada respuesta de la API, sin dar más datos de los que ella da.

## Decisión

1. **Las mismas reglas que el panel (ADR-012).** `src/proxy.ts` solo pone la CSP con un nonce por solicitud; no revisa la sesión. La página de entrada y `/asesor` piden el estado a `GET /api/cliente/sesion` desde el navegador, con la cookie. Ningún HTML generado en el servidor trae datos del cliente. `pedirApi` solo llama rutas bajo `/api/cliente/`.
2. **Un solo componente con pasos.** `acceso.tsx` lleva los pasos identificar, registro y código. Qué sigue ante cada respuesta y cada error lo decide `lib/pasos.ts`, una función pura con pruebas; un estado desconocido de la API cae en un error genérico:
   - al cargar, con `ACCESO` pasa a `/asesor` y con `CODIGO_PENDIENTE` muestra la pantalla del código. Así recargar no pierde el paso;
   - el foco va al título de cada paso, y al primer campo con error;
   - un envío a la vez, anunciado a los lectores de pantalla. Turnstile se vuelve a armar después de cada intento, porque cada token sirve una vez, y el token se suelta al usarlo;
   - `ya_registrado`, `sin_codigo_pendiente`, `codigo_incorrecto` (con los intentos que quedan) y `codigo_vencido` cambian de paso o marcan el campo. Los demás errores (403, 429, 503 o sin red) muestran el mensaje de la API o uno genérico, sin detalles internos.
3. **La web no conoce la lista.** No la recibe ni la guarda. La única diferencia que ve es si la API pidió código. Los precios saldrán de `POST /api/cliente/precios` (6.2 y 6.3).
4. **Validar antes de enviar, sin reemplazar a la API.** `identificacion.ts` repite las reglas del documento, el DV del NIT, el nombre y el correo, para mostrar el error junto al campo sin gastar intentos. La API vuelve a validar y sus `detalles` se muestran en el mismo campo.
5. **Esperar 60 s para pedir otro código.** Coincide con el límite de la API de un código por minuto (B52). El botón muestra los segundos que faltan.
6. **Salida de respaldo.** `POST /salir` en la misma web borra la cookie (Set-Cookie con `Max-Age=0`) solo si la API no responde (sin red, 502, 503 o 504); ante otro error la web avisa que no pudo cerrar la sesión. Solo acepta solicitudes de la misma web (`Sec-Fetch-Site` o `Origin` igual al `Host`). La sesión en la BD vence sola.
7. **Encabezados.** `no-store` en todas las páginas, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy` y `Permissions-Policy`. La CSP incluye `frame-ancestors 'none'` y solo deja Turnstile como origen externo.
8. **El texto de la autorización, fijado.** Vive en `@interoffice/shared` (`TEXTO_HABEAS_DATA`, versión `VERSION_HABEAS_DATA`), con su SHA-256 fijado en una prueba por versión. La web manda la versión al registrarse y la API la rechaza con 409 `autorizacion_desactualizada` si no es la vigente.
9. **Pruebas.** Vitest prueba la validación, los pasos, el cliente de la API, la sesión, la configuración, la CSP, la salida local y la huella del texto. Playwright (`apps/web/e2e`, fuera de CI) prueba en Chrome las cuatro rutas de la 6.1: lista 1, lista 2 con el código leído de Mailpit, no registrado y sin sesión.

## Alternativas consideradas

- **Revisar la sesión en el servidor de Next.** La revisión real ya está en la API. Repetirla en Next obliga a reenviar la cookie y deja dos lugares que pueden diferir.
- **Mostrar la lista o un aviso de "precio especial".** Diría a quien prueba documentos ajenos qué cliente tiene la lista 2 antes de pasar el código. La API tampoco la da.
- **Guardar el paso en `sessionStorage`.** `GET sesion` ya dice si hay un código pendiente, y así no queda nada del cliente en el navegador.
- **Correr el e2e en CI.** Hace falta PostgreSQL con la semilla, Mailpit y la API compilada. Además, los límites de intentos viven en la BD y se cruzan entre corridas. Se corre a mano (`apps/web/e2e/README.md`).

## Enmienda (tarea 6.5): borrador al terminar la sesión

Se descartó `sessionStorage` para el paso de la identificación, y eso sigue igual. La 6.5 lo usa para otra cosa: si la sesión termina mientras se usa el asesor, el inicio lo avisa y lo que se estaba escribiendo vuelve al campo (WCAG 2.2.1 y 3.3.7). Pedirlo de nuevo a la API no sirve, porque el texto nunca llegó a ella.

- El borrador va atado a la `etiqueta` del cliente que da `GET /api/cliente/sesion` (un HMAC de su id) y solo vuelve a una sesión del mismo cliente. Un visitante sin registro no tiene etiqueta, así que no se le guarda.
- Vale 10 minutos desde la última actividad, se lee una vez, se anuncia con un botón para borrarlo y se descarta al salir (en cualquier pestaña), al seguir con otro documento y cuando el inicio encuentra una sesión ajena a la pestaña.
- Riesgo aceptado: la restauración de pestañas del navegador lo puede devolver dentro de esos 10 minutos. El detalle está en [docs/03 §32](../03-seguridad.md).

## Consecuencias

- **El texto de la autorización de datos es un borrador** (context/12 B5). Va en `@interoffice/shared` con la versión `borrador-2026-12`, y esa versión queda guardada con cada registro. Cuando llegue el texto aprobado, cambian el texto, la versión y la huella de la prueba, y los registros viejos conservan la suya. El aviso de privacidad completo (responsable, derechos, canal, encargados en el exterior) también espera a Interoffice (B57).
- **No hay enlace a la política de privacidad** mientras Interoffice no la publique (B53).
- **`/asesor` es provisional.** Saluda y deja salir; el chat llega en la 6.2 (B54).
- **El nombre solo se ve con código.** La lista 1 entra sin código, así que la API no da su nombre y la web saluda «Hola» a secas (B55). _Cambiado el 2026-12-15:_ el usuario decidió que Offi salude siempre por el nombre; la API lo da también sin código y la web muestra «¡Hola, {nombre}! 👋 Soy Offi…» (context/12 B55).
- **El e2e crea un cliente de prueba por corrida** en la BD de desarrollo y gasta intentos del límite por IP (B56). Solo corre contra `localhost`.
- **Contacto a la vista.** Un pie con los teléfonos y el correo de comercial (context/01) en todas las páginas, para quien prefiera hablar con una persona o no pueda identificarse. _Cambiado el 2026-12-15:_ el usuario pidió quitar el pie para que la web se parezca al diseño aprobado. Los teléfonos y el correo quedan donde hacen falta: en el paso del código (quien no recibe el correo), en `/asesor` cuando la sesión no carga, y en «Contacto» del menú lateral, del menú de abajo y de «Mi cotización».
- **Producción depende de Caddy:** `/api/cliente/*` debe ir a la API en el mismo host de la web, para que la cookie `__Host-` y el origen funcionen (fase 8). Con `pnpm docker:dev`, que corre los builds de producción, lo hace el Caddy local `borde` (`infra/caddy/Caddyfile.dev`, solo HTTP en `127.0.0.1`).
