# Plan: rediseño completo del panel admin (0.14 en adelante)

Pedido del usuario (2026-12-16):
- Rehacer el panel de administración **exactamente** como el diseño «Luz del Caribe» del artefacto.
- Implementar lo que el diseño muestra y hoy no existe.
- No asumir ni inventar: toda duda se le pregunta.
- El agente de diseño audita que cada pantalla quede igual al diseño, con sus medidas y con buena experiencia de uso.

Este archivo es la fuente de verdad del trabajo: si la conversación se compacta, se sigue desde aquí. Cada tarea terminada se marca `[x]` y ✅ en el mismo commit que la termina, y se actualizan el conteo de su etapa y el resumen de «Avance».

## Avance (al 2026-12-17)

**10 de 10 etapas hechas** (9 publicadas, hasta la 0.22.0; la 10 sale en la 0.23.0) · 63 de 63 tareas hechas (100 %) · **Rediseño terminado.**

| Etapa | Qué incluye | Estado | Versión |
|---|---|---|---|
| 1 | Sistema de diseño y marco (menú, ingreso, componentes) | ✅ Hecha y publicada | v0.14.0 |
| 2 | Catálogo: productos y listas | ✅ Hecha y publicada | v0.15.0 |
| 3 | Clientes | ✅ Hecha y publicada | v0.16.0 |
| 4 | Importaciones | ✅ Hecha y publicada | v0.17.0 |
| 5 | Inteligencia artificial (agentes, claves, gasto y propuestas) | ✅ Hecha y publicada | v0.18.0 |
| 6 | Seguimiento: conversaciones, cotizaciones, retroalimentación y auditoría | ✅ Hecha y publicada | v0.19.0 |
| 7 | Mi cuenta y Configuración | ✅ Hecha y publicada | v0.20.0 |
| 8 | Datos nuevos para el tablero | ✅ Hecha y publicada | v0.21.0 |
| 9 | Inicio: tablero del negocio | ✅ Hecha y publicada | v0.22.0 |
| 10 | Cierre: auditoría final, accesibilidad y manual | ✅ Hecha (en `dev`) | v0.23.0 |

«Hecha y publicada» quiere decir: construida, revisada (diseño, código, interfaz y, si cambió la API, seguridad), con sus pruebas, en `dev` y en producción.

## 1. Referencia del diseño

- **Artefacto:** «Asesor Interoffice · Luz del Caribe (prototipo)», página «panel».
- **Copia en el repo:** [`docs/diseno/panel/`](diseno/panel/). Hay un `.dc.html` por pantalla, `canvas.json` (tamaños de cada tablero) y `texto/` (el texto visible de cada pantalla, para buscar rápido).
  - Los datos de esas pantallas son **de ejemplo**. Nunca se copian como datos reales.
  - Las cifras de ejemplo, como «▲ 12 %» o «US$34,80», salen de la BD; los textos fijos sí se copian.
- **Tamaños:** cada pantalla mide 1440 × 980; Inicio, 1440 × 1700; Ingreso, 1440 × 900. El menú abierto mide 248 px y plegado 76 px.
- **Colores del diseño:**

| Uso | Color |
|---|---|
| Índigo de la marca | `#2D318C` |
| Texto | `#1B1F3B` |
| Texto suave | `#5A5D74` |
| Filete | `#E6DFCF` |
| Fondo arena | `#EFE6D2` |
| Fondo claro | `#FCFAF4` |
| Lila | `#ECEDF6` |
| Error | `#B3261E` |
| Verde de acción | `#00843F` y `#00A551` |
| Menú (hover) | `#23266F` |

- **Fuentes:** Poppins 600/700 en los títulos y Figtree 400 a 700 en el texto. Son las mismas de la web del cliente y se sirven locales, no desde Google.

| Pantalla del diseño | Archivo | Ruta del panel |
|---|---|---|
| Menú (componente) | `PanelMenu.dc.html` | marco de todas |
| Ingreso con TOTP | `PanelIngreso.dc.html` | `/ingresar` |
| Inicio: tablero del negocio | `PanelInicio.dc.html` | `/` |
| Productos | `PanelProductos.dc.html` | `/productos` |
| Producto (detalle) | `PanelProducto.dc.html` | `/productos/[id]` |
| Listas de precios | `PanelListas.dc.html` | `/listas` y `/listas/[id]` |
| Clientes y su ficha | `PanelClientes.dc.html` | `/clientes` y `/clientes/[id]` |
| Importación de Excel | `PanelImportacion.dc.html` | `/importaciones`… |
| IA: claves, agentes, precios y casos | `PanelIA.dc.html` | `/ia` (+ `/ia/precios`, `/ia/casos`) |
| IA: un agente | `PanelAgente.dc.html` | `/ia/[agente]` |
| IA: gasto en vivo | `PanelGasto.dc.html` | `/ia/gasto` |
| IA: propuestas | `PanelPropuestas.dc.html` | `/ia/propuestas`… |
| Conversaciones | `PanelConversaciones.dc.html` | `/conversaciones`… |
| Cotizaciones | `PanelCotizaciones.dc.html` | `/cotizaciones`… |
| Retroalimentación | `PanelRetro.dc.html` | `/retroalimentacion` |
| Auditoría | `PanelAuditoria.dc.html` | `/auditoria` |
| Mi cuenta | `PanelCuenta.dc.html` | `/cuenta` |
| Configuración | `PanelConfiguracion.dc.html` | `/configuracion` |

`Monitor.dc.html` (la página de estado de Uptime Kuma) no es del panel: la pinta Kuma y quedó fuera de este plan. Se hizo aparte en la 0.25, con un tema para todo Kuma y los monitores «Chat con la IA» y «Envío de cotizaciones» ([ADR-049](adr/049-kuma-con-el-tema-del-panel-y-dos-monitores.md), context/12 B98).

## 2. Decisiones del usuario (2026-12-16, context/12 B94)

1. **Lo que el diseño muestra y ya no existe se adapta a lo de hoy**, con el mismo estilo. El diseño es de antes de ADR-036:
   - En Clientes, en lugar de «Códigos equivocados», va la tarjeta «Contraseña» (ADR-036).
   - En Listas, el texto de acceso habla de contraseña, no de un código al correo.
   - En Configuración, «Clientes y acceso» muestra lo que hoy existe: contraseña, 30 minutos sin uso y recuperación por correo (ADR-038). No muestra el código al correo.
   - En Inicio, el cupo de correo cuenta avisos de contraseña y enlaces de recuperación, no «códigos».
   - En «Pidieron un asesor» no hay «Sin identificar»: todo cliente entra con su cuenta.
2. **Datos nuevos que se empiezan a guardar** (los cuatro «Dato nuevo» del tablero):
   - productos agregados y quitados del carrito;
   - clic en «Hablar con un asesor»;
   - búsquedas sin resultado en el catálogo;
   - recomendaciones de Offi (la tabla `Recommendation`, que hoy no se llena).
3. **Tasa de cierre:** comercial marca cada cotización como «en seguimiento», «ganada» o «perdida», con el motivo, desde el panel.
4. **Cupo de Brevo:** se lee el saldo de Brevo con una clave de su API de solo lectura.
   - La clave la crea el usuario en Brevo.
   - Va como secreto de Docker, nunca en el repo ni en el chat.
5. **Embudo:** «Entran» cuenta visitas anónimas a la entrada. Es un contador por día, sin IP, cookies ni datos de la persona.
6. **Despliegue por etapas:** cada etapa revisada y probada se publica.
7. **El panel también se usa en celular y tablet:** cada pantalla se adapta (menú en cajón, tablas que caben, formularios cómodos).

## 3. Cómo se trabaja cada etapa

1. Rama `feature/panel-<etapa>` desde `dev`.
2. Antes de tocar una pantalla, leer su `.dc.html` (estructura, CSS y textos) y su `texto/*.txt`.
3. Construir con los componentes del sistema de diseño de la etapa 1. No se agregan estilos sueltos.
4. Pruebas:
   - unitarias e integración de lo nuevo de la API;
   - e2e de Playwright de cada pantalla tocada;
   - sin violaciones de axe.
5. **Auditoría de diseño** con `impeccable-finish-reviewer`. Compara cada pantalla con su `.dc.html` en capturas a 1440 × 980 y a 390 × 844, y revisa:
   - medidas, espacios, colores, tipografía, estados (vacío, cargando, error, foco y hover) y textos;
   - lo que encuentra se corrige antes de seguir.
6. **Revisiones obligatorias:**
   - `revisor-codigo`, siempre;
   - `revisor-ui` y accesibilidad, siempre;
   - `auditor-seguridad`, cuando la etapa toca la API, datos personales o la sesión.
7. ADR o sección de docs/03 cuando haya algo nuevo de la API o de la seguridad. Actualizar el manual (docs/10) y el CHANGELOG.
8. Integrar a `dev`, revisar la CI y darle al usuario los pasos de la versión.

Las preguntas abiertas de cada etapa (sección 5) se le hacen al usuario **al empezar esa etapa**, no antes.

## 4. Etapas y tareas

Cada tarea lleva ✅ si está hecha y ⬜ si falta. Cada etapa dice su estado y cuántas tareas lleva hechas.

### Etapa 1 · Sistema de diseño y marco (0.14.0) · ✅ Hecha y publicada (v0.14.0, 2026-12-16) · 9 de 9 tareas hechas
- [x] ✅ **1.0** ADR-039: el rediseño del panel, el sistema de diseño y cómo se audita.
- [x] ✅ **1.1** Fuentes Poppins y Figtree locales en el panel, con la CSP actual (sin Google Fonts).
- [x] ✅ **1.2** Tokens en `globals.css` (`@theme`) con los colores, radios, sombras y tamaños del diseño.
- [x] ✅ **1.3** Componentes base, rehechos con el estilo del diseño:
  - botones, campos, selectores, casillas e interruptores;
  - fichas de estado (chips) y avisos;
  - tarjetas y tablas (encabezado, fila, paginación, «Mostrando N de M»);
  - diálogos y diálogo de reautenticación;
  - pestañas, filtros en una fila, vacíos y cargando.
- [x] ✅ **1.4** Menú lateral como `PanelMenu`:
  - 248 px abierto y 76 px plegado, guardado en el equipo;
  - íconos del diseño y grupo «Inteligencia artificial» desplegable con Agentes y claves, Gasto de la IA y Propuestas;
  - contadores por sección (productos, listas, clientes, importaciones, propuestas pendientes, conversaciones, cotizaciones y retroalimentación), con un endpoint liviano de conteos;
  - menú de la cuenta abajo, con iniciales, nombre, correo, Mi cuenta, Configuración y Cerrar sesión, manejable con teclado.
- [x] ✅ **1.5** En celular y tablet, el menú va en un cajón con botón y la cabecera es compacta.
- [x] ✅ **1.6** Ingreso (`PanelIngreso`): dos pasos marcados (contraseña y código), recuperación con código y Turnstile.
- [x] ✅ **1.7** Plantilla de página: título (Poppins), descripción, acciones arriba a la derecha y región de mensajes.
- [x] ✅ **1.8** Auditoría de diseño y revisiones; e2e del ingreso y del menú (`apps/admin/e2e`, 5 pruebas). Publicar.
  - Hecho el 2026-12-16 en `feature/panel-marco`. Auditoría de diseño, revisión de código, de UI y accesibilidad y de seguridad, con sus correcciones.
  - El borde de las casillas del código va en `borde-campo` y el botón secundario sin sombra, como `.btn.sec` de la hoja base del diseño.

### Etapa 2 · Catálogo: productos y listas (0.15.0) · ✅ Hecha y publicada (v0.15.0, 2026-12-16) · 7 de 7 tareas hechas
- [x] ✅ **2.1** Productos (`PanelProductos`):
  - contador, «Importar desde Excel» y «Nuevo producto»;
  - filtros: buscar, categoría, tipo, estado y visibilidad;
  - tabla con foto, referencia y categoría, código, tipo, estado, stock, lista 1, lista 2, visible y acciones;
  - precio editable en la celda (Enter guarda, Esc cancela) y paginación numerada.
- [x] ✅ **2.2** Diálogo «Nuevo producto»:
  - referencia, nombre, código, tipo, categoría, estado, stock, precios de las listas 1 y 2, descripción y visible;
  - todo queda en la auditoría.
- [x] ✅ **2.3** «Eliminar» desde la tabla:
  - si el producto ya se cotizó, ofrece «Ocultarlo» (con el número de cotizaciones);
  - si no, pide confirmar.
- [x] ✅ **2.4** Ficha del producto (`PanelProducto`):
  - datos del catálogo, con alias, modelo y visible;
  - precios por lista (sin IVA, y con IVA como referencia) y diálogo «Cambiar precios» con el antes y el después;
  - inventario y movimientos de stock;
  - imágenes: cambiar, agregar y ordenar (la API ya lo permite);
  - «Paquetes que la incluyen» y «Eliminar el producto» con su regla.
- [x] ✅ **2.5** Listas de precios (`PanelListas`): tabla de listas con vigencia, acceso, precios y clientes; detalle con sus datos y productos y paquetes con precio editable. Texto de acceso adaptado (decisión 1).
- [x] ✅ **2.6** Lo que falte en la API, por ejemplo el conteo de cotizaciones de un producto para «Ocultarlo».
- [x] ✅ **2.7** Auditoría de diseño, revisiones (código, UI y seguridad) y 7 e2e. Hecho el 2026-12-16 ([ADR-040](adr/040-catalogo-del-panel.md), docs/03 §45). B95 respondida: la imagen principal no se quita, solo se cambia.

### Etapa 3 · Clientes (0.16.0) · ✅ Hecha y publicada (v0.16.0, 2026-12-16) · 4 de 4 tareas hechas
- [x] ✅ **3.1** Lista (`PanelClientes`): contador, filtros (buscar, lista, tipo y estado; §5), tabla y «Nuevo cliente».
- [x] ✅ **3.2** Diálogo «Nuevo cliente»: tipo, documento con DV, nombre, lista, correo y activo.
- [x] ✅ **3.3** Ficha:
  - datos del cliente, y origen, autorización de datos, cotizaciones y fecha de creación;
  - tarjeta «Contraseña» con el estilo del diseño (decisión 1);
  - «Eliminar al cliente» (supresión de datos) con reautenticación.
- [x] ✅ **3.4** Auditoría de diseño, revisiones (código y UI; la API no cambió, sin revisión de seguridad) y 6 e2e. Hecho el 2026-12-16.

### Etapa 4 · Importaciones (0.17.0) · ✅ Hecha y publicada (v0.17.0, 2026-12-16) · 6 de 6 tareas hechas
- [x] ✅ **4.1** Asistente por pasos (`PanelImportacion`): qué va a importar (precios de una lista, stock o clientes), lista y modo.
- [x] ✅ **4.2** Guía «Cómo preparar el archivo» que cambia según el tipo:
  - tipo de archivo, nombre recomendado, hojas y filas;
  - la hoja de ejemplo dibujada y la tabla de columnas (obligatoria, qué escribir y ejemplo);
  - la descarga de la plantilla.
- [x] ✅ **4.3** Subida con arrastrar y soltar.
- [x] ✅ **4.4** Resumen: filas leídas, nuevos, cambios, avisos y errores, con «Errores por fila», avisos y «Lo que cambiaría» (antes y después).
- [x] ✅ **4.5** Aplicar con confirmación, descartar, resultado (agregados, actualizados y «sin cambios», no «omitidos») e «Importaciones anteriores».
- [x] ✅ **4.6** Auditoría de diseño, revisiones (código y UI; la API no cambió) y 5 e2e con el worker de importaciones. Hecho el 2026-12-16. Quedan como decisión: «Cancelar» antes de «Aplicar» (como en las etapas 2 y 3), el modo del stock como texto fijo y, en el celular, cada cambio en una sola celda.

### Etapa 5 · Inteligencia artificial (0.18.0) · ✅ Hecha y publicada (v0.18.0, 2026-12-16) · 5 de 5 tareas hechas
- [x] ✅ **5.1** Agentes y claves (`PanelIA`):
  - tabla de agentes y claves de los proveedores (estado, últimos 4 y quitar);
  - claves anteriores ya borradas;
  - precios de los modelos (registrar un precio) y casos exitosos (nuevo caso).
- [x] ✅ **5.2** Un agente (`PanelAgente`): modelo y respaldo, temperatura, tope, probar el modelo y el económico, editor del prompt, activar o guardar borrador y tabla de versiones.
- [x] ✅ **5.3** Gasto de la IA (`PanelGasto`):
  - «En vivo» y selector de periodo con calendario, presets y comparación con el periodo anterior (hora de Bogotá);
  - tarjetas de hoy, periodo, tope, proyección y promedio por conversación;
  - gráfico diario, tablas por agente y por modelo, y presupuesto mensual.
- [x] ✅ **5.4** Propuestas (`PanelPropuestas`): lista y detalle con el porqué, el diff marcado, la medición, los casos que mejoraron o empeoraron, aprobar con reautenticación y volver a la versión anterior.
- [x] ✅ **5.5** Auditoría de diseño, revisiones (código, UI y seguridad) y 6 e2e. Hecho el 2026-12-16 (docs/03 §45, etapa 5).

### Etapa 6 · Seguimiento (0.19.0) · ✅ Hecha y publicada (v0.19.0, 2026-12-17) · 6 de 6 tareas hechas
- [x] ✅ **6.1** Conversaciones (`PanelConversaciones`):
  - filtros por estado, lista y fechas; tabla con mensajes, cotizaciones, calificaciones y costo de la IA;
  - detalle con mensajes, agente y voto, costo por agente, calificación del evaluador por criterio y «Guardar como caso exitoso».
- [x] ✅ **6.2** Cotizaciones (`PanelCotizaciones`): filtros, tabla y detalle (datos, productos con «Confirmar cantidad» y paquete, totales y nota de precios copiados).
- [x] ✅ **6.3** **Estado de venta de la cotización** (decisión 3): en seguimiento, ganada o perdida con motivo.
  - Migración, endpoint con auditoría, columna y filtro en la tabla, y control en el detalle.
  - Al empezar la etapa se preguntan la lista de motivos y quién puede marcarlo.
- [x] ✅ **6.4** Retroalimentación (`PanelRetro`): filtros, resumen del periodo con barra útil y no útil, y tarjetas con el comentario, la respuesta y «Toda la conversación».
- [x] ✅ **6.5** Auditoría (`PanelAuditoria`): filtros por tipo, acción e identificador; cambios desplegables (antes y después) y «Cargar más antiguos».
- [x] ✅ **6.6** Auditoría de diseño, revisiones (con seguridad por la venta y los datos personales), e2e. Publicar.

### Etapa 7 · Mi cuenta y Configuración (0.20.0) · ✅ Hecha · 4 de 4 tareas hechas
- [x] ✅ **7.1** Mi cuenta (`PanelCuenta`):
  - cabecera con iniciales y «Verificación en dos pasos activa»;
  - **editar nombre y correo** (nuevo, con reautenticación);
  - cambiar la contraseña con la guía de una buena contraseña;
  - **cambiar de app autenticadora** (nuevo: QR y código de la app nueva);
  - códigos de recuperación y sesiones abiertas (con la pendiente «Sin el código de la app»).
- [x] ✅ **7.2** Configuración (`PanelConfiguracion`), por pestañas. Hoy casi todo está fijo en el código o en el `.env`: hay que pasarlo a la BD con topes, auditoría y reautenticación. Las pestañas:
  - **Correos:** asunto y texto editables con variables, vista previa y «Restaurar el original».
  - **Empresa y contacto:** razón social, sitio, bodega, correos y teléfonos de comercial y correo de respuestas.
  - **Textos de la cotización:** las líneas por confirmar, la nota al pie y el máximo de unidades por línea.
  - **Clientes y acceso**, adaptado (decisión 1): sesión de 30 minutos sin uso, largo de mensajes y comentarios, y versión de la autorización de datos.
  - **Seguridad del panel:** sesiones, reautenticación, tiempo del código y bloqueo, cada uno con su tope.
  - **Funciones de mejora de la IA:** evaluador, comentarios en el optimizador, memoria desde una conversación y vigencia de la medición.
  - **Importaciones de Excel:** tamaño, subidas por hora, abiertas a la vez y vencimiento de la vista previa.
- [x] ✅ **7.3** [ADR-042](adr/042-configuracion-en-la-bd.md) (ajustes en la BD) y docs/03 §45: valores, topes, quién los cambia y qué pasa con los del `.env`.
- [x] ✅ **7.4** Auditoría de diseño, revisiones (seguridad obligatoria), e2e. Publicar.
  - Arreglos de las revisiones: las consolas arrancan con los ajustes; el optimizador propone sobre el prompt guardado; cambiar la app o el correo cierra las demás sesiones; aviso a todos los admins al cambiar el contacto o un correo; correos sin enlaces escritos a mano; dominios de la empresa con `DOMINIOS_CORREO_EMPRESA`; las banderas de la IA vacías se encienden desde el panel.
  - Diferencias con el diseño, a propósito: la ayuda de «Seguridad del panel» dice que los tiempos solo se acortan y el bloqueo solo se alarga (los topes de la decisión de la etapa 7), y en «Clientes y acceso» la fila es «Cerrar la sesión del cliente tras un rato sin uso … minutos» en vez de «La sesión del cliente dura» y del código al correo, que ya no existen (decisión 1).

### Etapa 8 · Datos nuevos para el tablero (0.21.0) · ✅ Hecha · 7 de 7 tareas hechas
Todo sin datos personales de más y dentro de la retención de 90 días, salvo los contadores, que no tienen datos personales.
- [x] ✅ **8.1** Visitas anónimas a la entrada: contador por día, sin IP ni cookies (decisión 5).
- [x] ✅ **8.2** Eventos del carrito: agregar, quitar y cambiar la cantidad, con la conversación y el producto.
- [x] ✅ **8.3** Clic en «Hablar con un asesor», con la conversación y el valor del carrito.
- [x] ✅ **8.4** Búsquedas sin resultado: el texto buscado, limpio de datos personales con el ocultador de ADR-019, y la fecha.
- [x] ✅ **8.5** Recomendaciones de Offi en `Recommendation`, desde las tarjetas que se muestran (`idsParaTarjetas`).
- [x] ✅ **8.6** Saldo de Brevo con la clave de su API de solo lectura (decisión 4): secreto de Docker, sin seguir redirecciones, caché corta y avisos al pasar el 80 %.
- [x] ✅ **8.7** [ADR-043](adr/043-datos-del-tablero.md) y docs/03; pruebas de integración; revisión de seguridad. Publicar.

### Etapa 9 · Inicio: tablero del negocio (0.22.0) · ✅ Hecha · 12 de 12 tareas hechas
- [x] ✅ **9.1** Endpoints de métricas por periodo, con comparación, filtros de lista y tipo de cliente, y hora de Bogotá.
- [x] ✅ **9.2** Selector de periodo (el mismo de Gasto), filtros, tarjetas de cifras con su variación y «Descargar en Excel».
- [x] ✅ **9.3** Navegación por las 7 secciones (pestañas con flechas del teclado, «Sección N de 7»).
- [x] ✅ **9.4** Sección 1, Embudo: entran, se identifican, conversan, agregan al carrito y cotizan. Incluye:
  - dónde se pierden más;
  - mensajes y tiempo promedio hasta cotizar;
  - productos quitados del carrito.
- Notas ([ADR-044](adr/044-tablero-del-inicio.md)): las cifras quitan solo las sesiones de las evaluaciones; **no** quitan los clientes de prueba (`esPrueba`), porque el piloto entero es ficticio y el tablero saldría vacío. Con el riesgo asumido por el usuario (B94 (21a)), desde la 0.22 los cambios del carrito y los clics vuelven a decir de quién son (`SEGUIMIENTO_RIESGO_ASUMIDO`).
- [x] ✅ **9.5** Sección 2, Clientes potenciales, en 5 listas: para llamar hoy, registrados nuevos, empezaron y no cotizaron, no vuelven (30, 60 y 90 días) y pidieron un asesor.
- [x] ✅ **9.6** Sección 3, Mejores clientes: grupos de alto valor, en riesgo, nuevos y ocasionales, más la tasa de cierre.
- [x] ✅ **9.7** Sección 4, Demanda:
  - más cotizados, por unidades y por valor;
  - valor por categoría;
  - demanda no atendida;
  - búsquedas sin resultado (agregadas, sin enlace al cliente, escapando `= + - @` al exportar; ADR-043 punto 16);
  - recomendados frente a cotizados.
- [x] ✅ **9.8** Sección 5, Costos de la IA: gasto, por conversación, por cotización, proyección, barra del tope y por agente.
- [x] ✅ **9.9** Sección 6, Correo: cupo de Brevo de hoy, en el periodo, día con más envíos y fallidos.
- [x] ✅ **9.10** Sección 7, Calidad y horarios: respuestas útiles, calificación del evaluador, cotizaciones por confirmar y mapa de calor por día y hora.
- [x] ✅ **9.11** Gráficos con la skill `dataviz`: paleta validada, tabla accesible y tooltip.
- [x] ✅ **9.12** Auditoría de diseño, revisiones, e2e. Publicar. *(Revisiones de diseño, código, interfaz y seguridad aplicadas: solo con nombre quien puede según `SEGUIMIENTO_RIESGO_ASUMIDO`, Excel con reautenticación y límites, semáforo e índices, embudo monótono, mapa con las horas que hubo y sin aviso flotante, listas pedidas con la sección quieta; 6 e2e.)*

### Etapa 10 · Cierre (0.23.0) · ✅ Hecha · 3 de 3 tareas hechas
- [x] ✅ **10.1** Auditoría de diseño final de todas las pantallas, a 1440, 1024, 768 y 390 px.
  - Las 27 pantallas en los 4 anchos (108 capturas) con el revisor de diseño. Arreglado: las tablas que no caben muestran sombra en el borde y «Deslice la tabla a los lados…»; las pestañas y las secciones del Inicio se deslizan en una sola fila en cualquier ancho, con el borde desvanecido; «Por agente» y «Por modelo» del gasto enteras a 1280 y 1440; otra moneda con su código («COP»); la ficha del cliente en dos columnas fijas.
  - Se deja: el texto de «Calificada el…» del evaluador con el estilo de ayuda, como los demás datos secundarios del panel.
- [x] ✅ **10.2** Accesibilidad completa (WCAG 2.2 AA y axe) y rendimiento.
  - axe 4.14 (WCAG 2.0, 2.1 y 2.2 A y AA y buenas prácticas): 0 fallas en las 27 pantallas a 1440 y a 390, y en la guía de conexión del gasto. Arreglado: el nombre de cada sección del menú sale de lo que se ve (2.5.3) y las tablas de Agentes y Casos ya no repiten el nombre de su sección.
  - Rendimiento con el build de producción, en 8 pantallas: LCP de 84 a 288 ms en el computador y de 572 a 1060 ms a 390 px con la CPU 4 veces más lenta y 1,6 Mb/s; CLS 0 (0,001 en Conversaciones). El gasto saltaba (CLS 0,126) porque «Lo que cobró cada proveedor» llegaba después y empujaba lo demás: ahora va tras lo calculado.
- [x] ✅ **10.3** Manual del admin (docs/10) con capturas nuevas, y CLAUDE.md al día.
  - 10 capturas en `docs/manual-del-admin/` (WebP, datos ficticios); el manual dice cómo conectar el gasto real con los textos de hoy.

## 5. Preguntas abiertas (se hacen al empezar su etapa)

- ~~**Etapa 2:** «Modelo (opcional)» del producto.~~ **Respondida (2026-12-16):** es la `familia` que trae el Excel; no se agrega un campo.
- ~~**Etapa 2:** «Visible para clientes y para la IA».~~ **Respondida (2026-12-16):** es el mismo `activo` de hoy; «Ocultarlo» lo pone en falso.
- ~~**Etapa 2:** lo de hoy que el diseño no muestra.~~ **Respondida (2026-12-16):** se conservan con el estilo nuevo el botón «Inventario» de cada fila de Productos, «Quitar» un precio y el filtro «Mostrar: productos o paquetes» en el detalle de la lista. La etiqueta «Prueba» sale solo en la ficha, como el diseño.
- ~~**Etapa 2:** dónde se ven las demás imágenes del producto.~~ **Respondida (2026-12-16):** en miniaturas debajo de la principal, cada una con «Hacer principal» y «Quitar». «Cambiar la imagen» reemplaza la principal.
- ~~**Etapa 2:** lo de hoy que la ficha del diseño no muestra.~~ **Respondida (2026-12-16):** se conservan «Disponible desde» y «Nota de stock» (solo con Agotado o Próximamente, debajo de Motivo) y las características, solo para leer.
- ~~**Etapa 3:** filtros, etiqueta «Prueba», textos del código al correo y «Última modificación».~~ **Respondida (2026-12-16):**
  - filtros: Buscar, Lista, Tipo y Estado; se quita «Datos de prueba»;
  - «Prueba» solo en la ficha, como el diseño y Productos;
  - textos adaptados: sin la nota del código de la lista 2; Correo dice «Aquí le llegan las cotizaciones y los avisos de su contraseña.»; la tarjeta «Contraseña» de hoy reemplaza a «Códigos equivocados», con el estilo del diseño;
  - se conserva «Última modificación» en la tarjeta del cliente;
  - se conservan los enlaces «Sus conversaciones», «Sus cotizaciones» e «Historial de cambios», el aviso de que cambiar documento, correo, lista o activo cierra sus sesiones, y en Activo el texto de hoy («no puede entrar ni ver precios»).
- ~~**Etapa 4:** filtros de «Importaciones anteriores» y textos de las plantillas.~~ **Respondida (2026-12-16):** se conservan los filtros («Qué se importa» y «Estado») y las páginas de hoy; las plantillas, la guía y las ayudas dejan de hablar del código al correo («2 = cliente final repetitivo»; «A este correo le llegan las cotizaciones y los avisos de su contraseña.»). También: «Errores por fila» va sin la columna «Columna» (el sistema no la guarda; el mensaje la nombra); «Lo que cambiaría» lleva las columnas del diseño más la fila y el filtro «Mostrar»; el resultado de stock y de clientes lleva «Ver productos» y «Ver clientes», y la frase de la IA va solo con los precios; la fecha de «Importaciones anteriores» sigue abriendo la importación.
- ~~**Etapa 5:** pestañas, clave, gasto y propuestas.~~ **Respondida (2026-12-16):** «Inteligencia artificial» con las cuatro pestañas del diseño (Agentes, Claves, Precios de los modelos y Casos exitosos); «Registrar un precio» en una ventana, «Nuevo caso» en su página, y Casos conserva sus filtros y páginas. La clave se guarda en dos pasos, como hoy: la ventana pide solo la clave y después sale «Confirme que es usted» (la API no cambia). El gasto va como el diseño (calendario con periodos, comparación con el anterior y gasto por día, con lo nuevo de la API) y conserva la tabla de conversaciones que más gastan. Propuestas conserva el filtro «Estado» y las páginas.
- ~~**Etapa 6:** la lista de motivos de «perdida» y si cualquier admin puede marcar la venta.~~ **Respondida (2026-12-16):**
  - motivos de «perdida»: Precio, Compró a otro proveedor, Stock o entrega, Ya no lo necesita y Otro (con una nota corta);
  - cualquier admin marca la venta, sin reautenticación; se puede cambiar y cada cambio queda en la auditoría con el antes y el después;
  - las cotizaciones de antes y las nuevas empiezan «Sin marcar»; la tasa de cierre cuenta solo las ganadas y perdidas;
  - se conservan, con el estilo nuevo: el filtro «Calificación», «Productos recomendados», «Resumen del evaluador» y las cotizaciones de la conversación; el filtro «Número» de Cotizaciones; y «Desde» y «Hasta» de Auditoría.
  - **Tras la auditoría de diseño (2026-12-16)** también se conservan: el comentario de la calificación dentro del chat; en Auditoría, «Quién» como enlace que filtra y el código del elemento que abre su ficha; el nombre del cliente como enlace en la conversación; y la marca «Criterio crítico» con la nota «Cada criterio va de 0 a 5…» del evaluador.
  - Quedan como convención del panel (etapas 2 a 5): el pie «Mostrando N de M» de las tablas y los filtros que llenan el ancho.
- ~~**Etapa 7:** los interruptores del `.env`, los textos originales de los correos, cómo se confirma un correo nuevo y los topes.~~ **Respondida (2026-12-17):**
  - **Correo nuevo del admin:** además de confirmar su identidad, escribe un código que llega al correo nuevo; al correo anterior le llega un aviso.
  - **Interruptores** (evaluador, comentarios en el optimizador, memoria desde una conversación): el panel los enciende y apaga, pero el `.env` es el freno: si dice «no», el panel no puede encenderlos.
  - **Topes** de «Seguridad del panel» e «Importaciones»: los valores de hoy son el máximo; solo se pueden endurecer.
  - **Textos originales de los correos:** los que el sistema envía hoy; «Restaurar el original» vuelve a ellos.
  - **Cambiar de app sin la app:** con la contraseña y un código de recuperación, que se gasta; las demás acciones siguen pidiendo el código de la app.
  - **Correos editables:** contraseña creada, enlace para cambiar la contraseña, contraseña cambiada, cotización al cliente y alerta del gasto. Los de seguridad del admin y el aviso de la copia a comercial quedan fijos.
  - **Correo de comercial:** se conserva la copia oculta de cada cotización y se agrega el correo que recibe las respuestas (Reply-To), como pide el diseño.
  - **Contacto en el prompt de Offi:** el prompt lleva una marca que se llena al momento con los datos de Configuración; cambiarlos no exige una versión nueva del prompt.
  - **Autorización de datos:** el panel la muestra con su versión, sin editarla; se cambia en el sistema cuando la apruebe quien lleva la parte legal.
- **Etapa 8:** que el usuario cree en Brevo la clave de solo lectura y la guarde en el VPS con `crear-secretos.sh`. **Respondida (2026-12-17):**
  - **Visitas:** una por pestaña abierta; el navegador lo recuerda en `sessionStorage` (no es una cookie y no sale del equipo), así que recargar no suma.
  - **Búsquedas sin resultado:** cuentan las que ningún producto tiene con todas sus palabras ni por código, aunque Offi muestre otros parecidos por significado.
  - **Carrito:** se guardan los cambios del cliente en la web y los de Offi, marcando quién los hizo.
  - **Cupo de Brevo:** al pasar el 80 % del día, aviso en el Inicio del panel y un solo correo a los admins ese día.
- **Etapa 9:** **Respondida (2026-12-17), context/12 B94 (21):** todas las listas con nombres desde ya (riesgo legal asumido por el usuario hasta la autorización nueva); «alto valor» con 2 o más cotizaciones en 30 días y el 25 % más alto; cada correo se guarda por tipo. Los umbrales que trae el diseño se usan; el usuario los confirmó el 2026-12-18 (context/12 B94):
  - más de 15 mensajes hasta cotizar;
  - «En riesgo»: más de 45 días;
  - «Activos de alto valor» y «Nuevos»: 30 días;
  - «Para llamar hoy»: 7 días;
  - «No vuelven»: 30, 60 o 90 días;
  - aviso del correo al 80 %.
