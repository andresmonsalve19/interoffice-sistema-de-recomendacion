# ADR-049: Uptime Kuma con el tema del panel y dos monitores nuevos

- **Estado:** Aceptada
- **Fecha:** 2026-12-18
- **Cambia en parte:** [ADR-034](034-monitoreo.md) (Kuma deja de verse como viene: lleva el tema del panel, y hay dos monitores Push más) y [ADR-037](037-conversaciones-guardadas.md) (el worker también avisa del correo y del chat)
- **Relacionado:** [ADR-031](031-despliegue-a-produccion.md), [ADR-039](039-rediseno-del-panel.md), [docs/03 §50](../03-seguridad.md), [docs/05 §9](../05-guia-despliegue-hostinger.md), [context/12 B98](../../context/12-pendientes-y-preguntas.md)

## Contexto

El diseño «Luz del Caribe» tiene una pantalla «Monitoreo del servicio» (`Monitor.dc.html` en el artefacto del diseño): la página de estado de Uptime Kuma. Muestra:
- una barra índigo con el logo;
- el estado general, en una tarjeta con una franja del color del estado;
- dos grupos: «Para los clientes» (Sitio del asesor, Chat con la IA, Envío de cotizaciones) e «Internos» (Panel de administración, Respaldo de la base de datos), con barras verde, naranja y rojo;
- los incidentes y el pie.

El rediseño del panel (docs/11) la dejó fuera porque la pinta Kuma.

El 2026-12-18 el usuario pidió hacerla, y además: «rediseña por dentro todas las pestañas de Kuma».

Lo que se confirmó:
- Kuma es un programa de terceros que se usa tal como viene (`louislam/uptime-kuma`). Su código no está en el repositorio.
- Su organización por dentro (menús, tablas, formularios) no se puede cambiar sin hacerle una copia propia, que habría que mantener en cada versión. Sí acepta una hoja de estilo.
- Kuma trae sus colores fijos en el CSS compilado (Bootstrap 5 y los componentes de Vue), en 5 hojas de estilo entre los unos 240 archivos de su carpeta `assets/`.
- Las barras de cada monitor son un `<canvas>` que lee las variables `--bs-primary`, `--bs-danger`, `--bs-warning`, `--maintenance` y `--beat-empty-color`.
- La imagen oficial 2.5.13 trae vulnerabilidades altas con arreglo:
  - en `cloudflared`, en el binario `healthcheck` (Go), en dependencias de Node y en paquetes de Debian;
  - Trivy las encuentra con las mismas opciones del despliegue.
- Hoy esa imagen corre sin pasar por Trivy, porque no la construye la CI.
- El worker no tiene las claves de los proveedores de IA. Solo el gateway de la API las descifra (docs/03 §20).

**Decisiones del usuario (2026-12-18):**
- la página de estado la ve solo el equipo, detrás de Access, como hoy;
- Kuma por dentro lleva el estilo del panel (colores, letras, logo, botones y tarjetas), con la organización de Kuma;
- se agregan los monitores «Chat con la IA» y «Envío de cotizaciones»;
- el tema viaja como archivos aparte, sin imagen propia de Kuma: el escaneo de seguridad no cambia.

## Decisión

1. **Un tema para todo Kuma, en dos partes** (`infra/kuma/tema/`).
   - `generar.mjs` lee el CSS de la imagen oficial. Por cada regla que usa un color de su tabla, escribe la misma regla solo con esas declaraciones y el color del panel: `COLORES` para el modo claro y `COLORES_OSCURO` para el oscuro.
     - Conserva los `@media` y la transparencia.
     - Omite el modo oscuro, las animaciones y los comentarios.
     - Antepone `html` a cada selector, para ganarle al CSS de Kuma, que carga después.
   - `base.css`, escrita a mano con los tokens de `apps/admin/src/app/globals.css`, hace lo demás:
     - las letras Figtree y Poppins;
     - la barra índigo con el logo y «Monitoreo» (en la página de estado, su título);
     - tarjetas con filete, botones y campos del panel, la fila elegida en lila y el foco verde;
     - las variables de las barras con los colores del diseño (verde `#00A551`, naranja `#C26A00`, rojo `#B3261E`);
     - el estado general con la franja del color de su estado;
     - el logo de Interoffice en lugar del que se suba a la página de estado.
   - El modo oscuro (Ajustes → Apariencia, o «Automático» con el sistema en oscuro) tiene su versión «noche»: el diseño no la trae, y el usuario pidió el 2026-12-18 que se leyera bien. `COLORES_OSCURO` traduce los colores oscuros de Kuma a fondos y filetes índigo muy oscuros, y `base.css` cambia las letras a tonos claros con al menos 4,5:1, deja el verde de acción en los botones y la misma barra índigo arriba.
2. **El tema viaja con los archivos del despliegue, sin tocar Kuma.**
   - La imagen `despliegue` tiene una etapa con la **misma** imagen oficial de Kuma. `armar.mjs` deja en `caddy/kuma/`:
     - `index.html` con un `<link>` al tema;
     - sus copias `.br` y `.gz`: Kuma sirve la comprimida si existe, y la original no trae el enlace;
     - `interoffice/` con `tema.css`, las fuentes y el logo.
   - Va dentro de `caddy/` para viajar con la carpeta que `desplegar.sh` ya copia y fija por su huella. Así no hubo que cambiar `desplegar.sh` en el VPS.
   - El compose le monta a Kuma esos archivos de solo lectura, sobre los suyos. Kuma lee el `index.html` al arrancar, así que su página de estado conserva su título.
   - `infra/kuma/probar.sh` corre en la CI. Revisa:
     - que el compose y `despliegue.Dockerfile` usen el mismo digest de Kuma;
     - el generador;
     - que la imagen traiga el tema completo, con las copias comprimidas iguales al `index.html`;
     - que el Kuma oficial, con esos archivos montados de solo lectura y sin root, sirva el `index.html` con el enlace (también la copia `.br`) y el tema. Así una versión nueva de Kuma que dejara de leerlos falla en la CI.
   - Si falta un archivo del tema en el VPS, Kuma no arranca, pero Docker no crea carpetas dentro de la carpeta fijada por su huella (`create_host_path: false`).
   - La etapa que arma el tema corre sin red (`RUN --network=none`).
   - Kuma se sigue actualizando con el digest, en los dos archivos a la vez, y el tema se vuelve a generar solo.
3. **«Envío de cotizaciones»: lo revisa el worker** (`apps/worker/src/correos/salud-correos.ts`).
   - Cada 5 minutos (cola `monitoreo.correos`) revisa dos cosas:
     - que el servidor de correo responda, con `verify()` de nodemailer: saluda, hace el TLS y se identifica, sin mandar nada ni gastar cupo;
     - que ninguna cotización lleve más de 60 minutos `PENDIENTE`. Sus reintentos (4, con esperas de entre 1 y 2, 2 y 4, 4 y 8 y 8 y 16 minutos, porque pg-boss les suma algo al azar) y sus 5 intentos de hasta 5 minutos tardan como mucho 55 minutos; `minutosMaximosEnvioCotizacion` lo calcula de las opciones de la cola, y el umbral le suma 5. Una que sigue pendiente después es una cola atascada. Solo cuentan las de las últimas 24 horas.
   - Si el servidor rechaza la clave (`EAUTH`), no vuelve a identificarse hasta pasada una hora y repite el mismo `down`: 288 ingresos fallidos al día podrían hacer que el proveedor frene la IP, también para los envíos de verdad.
   - Le dice `up` o `down` al monitor Push de `KUMA_PUSH_CORREOS`. Un error de la BD es `down` con su tipo. Sin la variable no corre.
   - Una cotización `FALLIDA` no lo marca caído: puede ser un correo mal escrito del cliente. Si el servidor falla, lo dice `verify()`.
   - Límite conocido: si el correo salió pero la BD falló justo al marcarla `ENVIADA` (tras 3 intentos), la cotización queda `PENDIENTE` y el monitor sigue caído hasta que salga de la ventana de 24 horas.
4. **«Chat con la IA»: lo revisa la API** (`apps/api/src/ia/monitor-ia.service.ts`) **y lo avisa el worker** (`apps/worker/src/monitoreo/ia.ts`).
   - Cada 5 minutos la API revisa en orden:
     - que el asesor tenga modelo y prompt activo;
     - que el tope de gasto no haya detenido la IA;
     - que el proveedor acepte la clave, con su lista de modelos. Esa lista no cobra, y el gateway la guarda 10 minutos (es la misma del panel).
   - Al tope con `DEGRADAR`, el chat sigue con el modelo económico y sin respaldo: se revisa la clave del proveedor de ese modelo.
   - Si el principal falla pero el respaldo es de otro proveedor que sí responde, queda `up` con el aviso.
   - Si la revisión anterior no ha terminado, la vuelta se salta; al apagar la API, lo que estaba en curso no se encola (fallaría por la BD cerrada y diría `down`).
   - No manda un mensaje de prueba: gastaría en cada revisión. Por eso no ve una falla del modelo mismo con la clave buena; esa la ve el gateway y la registra.
   - Lo revisa la API porque solo ella descifra las claves: el worker no recibe un secreto más.
   - Solo la API lo carga (`MonitorIaModule`, aparte de `IaModule`, que también usan las consolas), y solo con `MONITOR_IA=si`, que el compose pone cuando hay `KUMA_PUSH_IA`. La API no recibe la ficha.
5. **La API no entra a la red `aviso-kuma`: el resultado va por la cola.**
   - La API deja `{estado, mensaje}` en la cola `monitoreo.ia` (sin reintentos; uno que nadie atiende se borra a los 10 minutos). El worker, que ya está en `aviso-kuma`, lo valida (estado conocido, un texto de una línea y de hasta 200 caracteres), descarta lo de más de 4 minutos y se lo dice al monitor Push de `KUMA_PUSH_IA`.
   - Si la API o el worker se caen, Kuma deja de recibir latidos y avisa solo.
   - Por qué: la primera versión metía la API en `aviso-kuma`. La auditoría de seguridad encontró que, con dos redes compartidas, el DNS de Docker le daba a Caddy la IP de la API en `aviso-kuma`. La API solo reconoce a Caddy como proxy por su IP en `borde-api`, así que habría visto a todos los clientes con la IP de Caddy: cada límite por IP habría sido uno solo para todos (20 intentos fallidos bloqueaban el ingreso de todos los admins). La API, que es lo expuesto a internet, tampoco gana una red.
   - `infra/caddy/probar.sh` revisa que `aviso-kuma` sea solo de Caddy y el worker, y que Caddy y la API compartan solo `borde-api`.
6. **La página de estado y los monitores se configuran en Kuma**, con los pasos de docs/05 §9:
   - los nombres del diseño;
   - los dos grupos;
   - el pie, sin «Potenciado por»;
   - los dos Push nuevos con un intervalo de 10 minutos;
   - las variables en el `.env` del VPS.
   
   La configuración de Kuma vive en su volumen, no en el repositorio.

## Alternativas consideradas

- **Imagen propia de Kuma con el tema dentro.** Se descartó: Trivy la rechaza por las vulnerabilidades de la imagen oficial. Saltarse el escaneo para ella cambiaba un control de seguridad, y el usuario prefirió los archivos aparte.
- **Que Caddy inyecte el tema o sirva su propio `index.html`.** El Caddy oficial no modifica respuestas sin un plugin. Servir otro `index.html` desde Caddy obligaba a adivinar qué rutas son de la aplicación de Kuma y perdía el título de la página de estado.
- **Copiar a mano cada regla de color de Kuma.** Se descartó: son cientos, y una versión nueva las cambia. El generador las saca del CSS de la versión que corre.
- **Rehacer el monitoreo dentro del panel.** El usuario eligió el estilo del panel en Kuma. Una pantalla propia era mucho más trabajo y Kuma seguiría por dentro.
- **Revisar el chat con un mensaje de prueba.** Se descartó: gasta en cada revisión, unas 288 al día. La lista de modelos dice si la clave sirve sin cobrar.
- **Dar al worker la clave maestra para revisar la IA.** Se descartó: un contenedor más con la clave que descifra todas las claves de la IA.

## Consecuencias

- Kuma se ve como el panel, pero sigue siendo el oficial. Sus menús, sus textos y el gráfico de respuesta (que pinta su JavaScript) quedan como vienen.
- Una versión nueva de Kuma puede mover clases: el generador se adapta a los colores, pero `base.css` puede necesitar ajustes. Hay que mirar las pantallas al subir de versión.
- Cambiar el tema cambia la huella de la carpeta de Caddy, así que Caddy se recrea en ese despliegue: unos segundos sin servicio. Pasa cuando cambia el tema, la versión de Kuma o las fuentes y el logo del panel, que se copian al tema. Al revés, cualquier cambio del Caddyfile cambia la ruta de los montajes de Kuma y lo recrea.
- Las vulnerabilidades de la imagen oficial de Kuma siguen como hoy. Kuma está detrás de Access, con su propia contraseña y segundo factor, y solo en la red `monitoreo`. Subir de versión cuando salga una con arreglos queda en context/12 B98.
- Las barras de la página de estado son de los últimos latidos y el porcentaje es de 24 horas. El diseño muestra 90 días, y Kuma no tiene esa vista: su detalle de cada monitor sí da 30 días y 1 año.
- El worker hace una conexión al servidor de correo cada 5 minutos y la API como mucho una consulta de la lista de modelos por proveedor cada 10. Nada de eso gasta cupo ni dinero.
- «Chat con la IA» arriba dice que la clave sirve, no que la cuenta tenga saldo: listar modelos no cobra. Una cuenta sin saldo la ve el gateway en la primera llamada.
