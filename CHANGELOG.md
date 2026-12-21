# Changelog

Todos los cambios relevantes del proyecto se documentan aquí.
Formato: [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/). Versionado: [SemVer](https://semver.org/lang/es/). Flujo: [docs/08](docs/08-flujo-git-y-versionado.md).

## [Unreleased]

## [0.27.0] - 2026-12-21

### Agregado
- Asesores comerciales en Configuración → Empresa y contacto: nombre y celular, con «Agregar asesor», editar y eliminar. En el sitio cada uno sale como «Hablar con NOMBRE» (WhatsApp) y «Llamar», sin mostrar el número; en el PDF y en los correos van el nombre y el número ([ADR-051](docs/adr/051-asesores-textos-legales-y-listas.md)).
- Los tres textos legales (autorización de datos, casilla del seguimiento y política de tratamiento de datos) se editan en Configuración → Clientes y acceso. Cada publicación es una versión nueva y las anteriores quedan guardadas.
- «Nueva lista» en Listas de precios: tantas listas como haga falta, vacías al crearlas, y «Borrar la lista» para las que no tienen clientes. Las listas 1 y 2 no se borran.
- «Nuevo producto» sube la imagen con su vista previa.
- El robot de Offi junto al título del chat.

### Cambiado
- Activar una versión del prompt, volver a la anterior y guardar el modelo de un agente ya no piden la contraseña y el código.
- La ventana «Confirme que es usted» va centrada.
- Los interruptores de mejora de la IA se encienden y se apagan desde el panel: el `.env` solo dice cómo arrancan.
- Un texto nuevo de la autorización lo aceptan los clientes nuevos; quien ya aceptó una versión no la vuelve a aceptar.

### Corregido
- En «Hablar con un asesor», el número que se veía era un enlace para llamar, y por eso no abría WhatsApp Web; ahora el enlace con el nombre abre WhatsApp y «Llamar» marca. Además, un computador con pantalla táctil ya no abre la aplicación de WhatsApp sino WhatsApp Web.
- El chat se movía solo al escribir y al abrir «Hablar con un asesor». Ahora lo mueve el cliente; solo sigue la respuesta de Offi si el cliente ya estaba al final.

## [0.26.0] - 2026-12-21

### Agregado
- En Configuración → Correos se elige a quién llega cada correo: Para, Copia y Copia oculta. El cliente y los administradores siguen recibiendo los suyos, y el enlace para cambiar la contraseña no admite copias ([ADR-050](docs/adr/050-destinatarios-de-los-correos-y-contactar-asesor.md)).
- «Contactar asesor» en «Hablar con un asesor», en la vista Contacto y debajo de la respuesta de Offi cuando ya hay productos en la cotización. Lleva un comentario opcional y avisa por correo a los asesores, con la cotización de la visita adjunta y los productos sin cotizar.
- Los enlaces de WhatsApp abren WhatsApp Web (en el celular, la aplicación) con un mensaje escrito, que se edita en Empresa y contacto.
- Offi ofrece hablar con un asesor cuando los productos quedan en la cotización (prompt nuevo del asesor: se activa en el panel). Set dorado v5, 68 casos.

### Cambiado
- El correo con copia oculta de las cotizaciones pasó de Empresa y contacto a Correos → «Cotización al cliente». El correo guardado se traslada solo.

### Corregido
- En pantallas de poca altura, abrir «Hablar con un asesor» en el panel derecho corría la página entera; ahora se desplaza solo el panel.

## [0.25.1] - 2026-12-18

### Corregido
- Uptime Kuma en modo oscuro: las letras del tema del panel no se leían sobre el fondo oscuro. Ahora el modo oscuro tiene su versión «noche» del panel, con letras claras de al menos 4,5:1. En el modo claro solo cambian las etiquetas elegidas (como «200-299»), que pasan a letra blanca sobre el verde, y la opción «Eliminar» del menú de acciones, que toma el rojo del panel ([ADR-049](docs/adr/049-kuma-con-el-tema-del-panel-y-dos-monitores.md)).

## [0.25.0] - 2026-12-18

### Agregado
- Uptime Kuma con el tema del panel «Luz del Caribe» en todas sus pantallas y en la página de estado: barra índigo con el logo, letras, botones, tarjetas y barras con los colores del diseño. El tema viaja como archivos montados en el Kuma oficial, sin imagen propia ([ADR-049](docs/adr/049-kuma-con-el-tema-del-panel-y-dos-monitores.md)).
- Monitores Push «Chat con la IA» (la API revisa cada 5 minutos el modelo del asesor, el tope de gasto y la clave del proveedor, sin gastar, y el worker se lo pasa a Kuma por la cola) y «Envío de cotizaciones» (el worker revisa que el correo responda y que ninguna cotización espere más de 60 minutos), con `KUMA_PUSH_IA` y `KUMA_PUSH_CORREOS`.

## [0.24.0] - 2026-12-18

### Agregado
- Precios sugeridos de los modelos: el worker lee cada día la lista pública de precios de LiteLLM y el panel sugiere el precio que falta o cambió; se revisa con la página oficial y se registra, o se descarta ([ADR-048](docs/adr/048-precios-de-referencia-y-modelo-con-buscador.md)).
- El campo del modelo tiene buscador en todos los formularios (precio, agente, respaldo y modelo económico); «Otro» usa el nombre escrito. En Precios, elegir un modelo llena sus cifras.
- «Cobrado por los proveedores» arriba en el gasto de la IA y en los costos del Inicio, junto a lo calculado.

### Corregido
- El gasto de la IA y el Inicio avisan qué modelos en uso no tienen precio: sus llamadas se guardan con costo 0 y lo calculado no las cuenta.

## [0.23.0] - 2026-12-17

### Agregado
- Autorización de datos definitiva, con los datos de Interoffice, y casilla aparte y opcional para que comercial haga seguimiento por correo o WhatsApp ([ADR-045](docs/adr/045-autorizacion-de-datos-y-seguimiento.md)).
- Quien entra con una autorización anterior la acepta antes de usar el asesor; la API tampoco deja usarlo antes.
- Página «Política de tratamiento de datos» en la web.
- «Lo que cobró cada proveedor» en el gasto de la IA: el cobro real leído de la cuenta de OpenAI, Anthropic y Google, junto al calculado ([ADR-046](docs/adr/046-gasto-real-de-los-proveedores.md)).
- Conectar el gasto real de cada proveedor desde el panel, con una guía paso a paso y la clave cifrada para el lector; «Leer ahora». El lector tiene su propio rol de la BD y solo sale a internet hacia los proveedores ([ADR-047](docs/adr/047-conexion-del-gasto-real-desde-el-panel.md)).

### Cambiado
- El tablero del Inicio solo muestra con nombre a quien aceptó el seguimiento comercial; terminó el riesgo asumido y los datos guardados antes quedan sin cliente.
- Cierre del rediseño del panel, etapa 10 (docs/11): las tablas que no caben muestran sombra en el borde y «Deslice la tabla a los lados…»; las pestañas se deslizan en una sola fila, con barra fina si hay mouse; el gasto en otra moneda lleva su código («COP»); la ficha del cliente va en dos columnas fijas; «Lo que cobró cada proveedor» va después de lo calculado.
- Manual del admin (docs/10) con capturas nuevas en `docs/manual-del-admin/`.

### Corregido
- El cupo de correo de hoy cuenta los correos que anotó el sistema cuando Brevo no los descuenta de su saldo.
- Accesibilidad del panel: el nombre de cada sección del menú coincide con lo que se ve y las tablas de Agentes y Casos tienen nombre propio (axe sin fallas en las 27 pantallas).
- La prueba de tiempo del guardián de la salida tiene un margen que la CI cumple.

## [0.22.0] - 2026-12-17

### Agregado
- Tablero del negocio en el Inicio del panel, etapa 9 del rediseño (docs/11, [ADR-044](docs/adr/044-tablero-del-inicio.md)):
  - periodo con comparación (el mismo de Gasto de la IA), filtros de lista y tipo de cliente y seis cifras con su cambio;
  - siete secciones en pestañas: embudo, clientes potenciales, mejores clientes con la tasa de cierre, demanda, costos de la IA, correo, y calidad y horarios;
  - «Descargar en Excel», con una hoja por tabla y los textos protegidos para que Excel no los tome como fórmulas.
- API: `GET admin-api/tablero`, `admin-api/tablero/clientes` y `admin-api/tablero/excel`. Las dos últimas muestran nombres, quedan en la auditoría y tienen límite por admin; el Excel pide confirmar la identidad.
- Índices por fecha en las sesiones y las recomendaciones (migración `tablero_indices`).
- Cada correo que sale queda anotado por tipo (cotización, contraseña del cliente, enlace para recuperarla, cuenta del admin y avisos a los admins), sin el destinatario.
- La sesión del cliente guarda cuándo agregó algo al carrito por primera vez, para el embudo. La marca se borra a los 90 días.

### Cambiado
- Con el riesgo legal asumido por el usuario, los cambios del carrito y los clics en «Hablar con un asesor» vuelven a guardarse con el cliente y la conversación, hasta que llegue el texto nuevo de la autorización (`SEGUIMIENTO_RIESGO_ASUMIDO`).
- El Inicio del panel deja de ser una lista de atajos y pasa a ser el tablero.

## [0.21.0] - 2026-12-17

### Agregado
- Datos nuevos para el tablero del Inicio, etapa 8 del rediseño (docs/11, [ADR-043](docs/adr/043-datos-del-tablero.md)):
  - visitas a la entrada, una por pestaña, con un contador por día sin IP ni cookies (`POST api/cliente/visita`);
  - cada cambio del carrito, marcando si fue el cliente u Offi;
  - el clic en «Hablar con un asesor», con el valor del carrito de la lista de la sesión (`POST api/cliente/contacto`);
  - las búsquedas sin ningún producto del catálogo con todas las palabras, sin datos personales;
  - los productos que Offi muestra en tarjetas, en las recomendaciones («Se mostró en una tarjeta» en el panel).
- Los cambios del carrito y los clics se guardan sin el cliente hasta que exista una autorización de datos que cubra el seguimiento comercial (Ley 1581).
- Worker: lee cada 15 minutos el cupo de correos del día en Brevo y, al pasar el 80 %, avisa una vez al día a los admins por correo.
- Despliegue: secreto opcional `brevo_api_key`; si se omite, `crear-secretos.sh` y `desplegar.sh` dejan la marca `ninguna`. **Antes de publicar la 0.21 hay que correr el `crear-secretos.sh` nuevo y reinstalar `desplegar.sh` en el VPS** (docs/05 §5).

### Cambiado
- La retención de cada noche borra también los datos del tablero de más de 90 días.

### Seguridad
- Suprimir a un cliente borra también sus búsquedas sin resultado; su historial del carrito y sus clics se van con él.

## [0.20.0] - 2026-12-17

### Agregado
- Panel admin con el diseño «Luz del Caribe», etapa 7: Mi cuenta y Configuración (docs/11):
  - Mi cuenta en pestañas: mis datos, contraseña, verificación en dos pasos y sesiones abiertas;
  - cambiar el nombre y el correo (el correo nuevo se confirma con un código que llega a ese correo y se avisa al anterior);
  - cambiar de app autenticadora, también sin la app vieja con la contraseña y un código de recuperación;
  - Configuración por temas: correos editables con vista previa, empresa y contacto, textos de la cotización, clientes y acceso, seguridad del panel, funciones de mejora de la IA e importaciones.
- API: tabla `Ajuste` y rutas `admin-api/configuracion` con topes, auditoría y confirmación de identidad; `GET api/cliente/configuracion` para la web ([ADR-042](docs/adr/042-configuracion-en-la-bd.md)).
- Correo de respuestas de las cotizaciones (Reply-To), aparte de la copia oculta a comercial.

### Cambiado
- El PDF y los correos de la cotización, los correos de la contraseña del cliente y la alerta del gasto salen de Configuración; con los valores de siempre quedan iguales.
- Offi y la web toman el contacto de comercial de Configuración, sin una versión nueva del prompt.
- La seguridad del panel (sesiones, confirmación, código de la app y bloqueo), el cierre del cliente por inactividad, los largos del chat, el máximo por línea y los límites de las importaciones se leen de Configuración.
- `EVALUADOR_ACTIVO`, `OPTIMIZADOR_COMENTARIOS` y `MEMORIA_DESDE_CONVERSACION` pasan a ser el valor de partida y el freno: con `no`, el panel no enciende esa función. El compose ya no pone `no` si faltan, así que vacías se encienden desde el panel.

### Seguridad
- Cambiar la app autenticadora o el correo en Mi cuenta cierra las demás sesiones; al cambiar la app llega un aviso al correo.
- Todos los admins reciben un correo cuando alguien cambia el contacto que ven los clientes o el texto de un correo.
- Los correos editables no aceptan direcciones web escritas a mano, y `{enlace}` va una sola vez y solo en el texto.
- Acortar la duración de las sesiones del panel también cierra las ya abiertas que pasaron de ese tiempo.
- El código del correo nuevo del admin se guarda con HMAC; la ruta pública de la configuración tiene un límite por IP.
- `DOMINIOS_CORREO_EMPRESA` limita el correo de comercial y el de respuestas a los dominios de la empresa.

### Corregido
- La consola del set dorado (`evaluar`) volvía a arrancar sin los ajustes; una prueba comprueba que las tres consolas arrancan.
- El optimizador propone sobre el prompt guardado, así que la versión nueva no deja fijo el contacto de ese momento.
- El chat avisa cuando el mensaje pasa del largo permitido, en vez de no enviarlo sin decir nada.

## [0.19.0] - 2026-12-17

### Agregado
- Panel admin con el diseño «Luz del Caribe», etapa 6: seguimiento (docs/11):
  - conversaciones con filtros en vivo y el detalle en dos columnas: mensajes como chat, costo por agente y la calificación del evaluador de 0 a 5 con barras por criterio;
  - cotizaciones con el detalle del diseño (datos, productos y totales) y el estado de la venta: en seguimiento, ganada o perdida con su motivo;
  - retroalimentación en tarjetas con el resumen útil y no útil del periodo;
  - auditoría con los cambios desplegables y «Cargar más antiguos».
- API: `PUT admin-api/cotizaciones/:id/venta` y el filtro `venta` del listado; la retroalimentación trae el cliente que calificó ([ADR-041](docs/adr/041-venta-de-la-cotizacion.md)).

### Cambiado
- El número de las cotizaciones se muestra en el panel como en el PDF: «N.º 000042».
- Suprimir a un cliente borra también la nota de la venta de sus cotizaciones.

## [0.18.0] - 2026-12-16

### Agregado
- Panel admin con el diseño «Luz del Caribe», etapa 5: inteligencia artificial (docs/11):
  - pestañas Agentes, Claves, Precios de los modelos y Casos exitosos;
  - clave del proveedor en una ventana con el campo, y después la confirmación de identidad;
  - «Registrar un precio» en una ventana con el resumen antes de registrar;
  - página del agente en dos columnas: modelo, prueba, prompt editable y sus versiones;
  - gasto de la IA por periodo: calendario con periodos rápidos y los usados hace poco, comparación con el periodo anterior y gráfico por día, semana o mes;
  - propuestas del optimizador con el porqué, el diff con «Habla de políticas», la medición y los casos que mejoraron o empeoraron; «Volver a la versión N» en la misma propuesta.
- API: `GET ia/gasto` y su flujo aceptan el periodo (`desde`, `hasta`, `compDesde`, `compHasta`) y devuelven el gasto por día, agente, modelo y conversación de ese periodo.

### Cambiado
- El puntaje del set dorado de una propuesta se muestra con un decimal (antes se redondeaba).
- El gasto de la IA muestra los dólares con 2 decimales, como el diseño; un gasto menor de un centavo dice «< US$ 0,01».
- «Volver a la versión N» pasó de la página del agente a la propuesta aprobada; desde la página del agente se vuelve activando la versión anterior.
- La API reusa el resumen del gasto de cada periodo abierto y guarda 10 minutos el de un periodo ya terminado.

## [0.17.0] - 2026-12-16

### Agregado
- Panel admin con el diseño «Luz del Caribe», etapa 4: importaciones (docs/11):
  - asistente por pasos en Importaciones: qué va a importar, archivo (se puede soltar), vista previa y resultado;
  - guía «Cómo preparar el archivo» por tipo, con la hoja de ejemplo y qué escribir en cada columna;
  - vista previa con cifras, errores por fila, avisos y el antes y el después de cada cambio;
  - «Importaciones anteriores» debajo, con sus filtros.

### Cambiado
- Las plantillas de clientes ya no hablan del código al correo de la lista 2.
- «Ya lo corregí: subir otra vez» vuelve al archivo con la lista y el modo elegidos.

## [0.16.0] - 2026-12-16

### Agregado
- Panel admin con el diseño «Luz del Caribe», etapa 3: clientes (docs/11):
  - lista con total, filtros en vivo (buscar, lista, tipo y estado) y páginas numeradas;
  - «Nuevo cliente» en una ventana: una empresa va con NIT y DV, y una persona empieza con cédula;
  - ficha en dos columnas con los datos, el registro, la contraseña («Poner en cero» y «Borrar contraseña…») y «Eliminar al cliente».

### Cambiado
- Los mensajes vacíos ya no dejan huecos en las páginas del panel, y las horas no se parten al final de la línea.
- «Cancelar» de «Nuevo producto» y «Nuevo cliente» no cierra la ventana mientras se guarda.

## [0.15.0] - 2026-12-16

### Agregado
- Panel admin con el diseño «Luz del Caribe», etapa 2: productos y listas de precios (docs/11, ADR-040):
  - Productos con foto, barra de stock, filtros en vivo, páginas numeradas y el precio de cada lista editable en su celda;
  - «Nuevo producto» con el precio de cada lista, y «Eliminar» que ofrece «Ocultarlo» si el producto ya se cotizó o está en un paquete;
  - ficha en dos columnas con alias, precios con IVA de referencia, «Cambiar precios» y las imágenes (cambiar, agregar, hacer principal y quitar);
  - listas de precios y su detalle como el diseño.
- API: precios en el alta del producto y `PUT /admin-api/productos/:id/precios`, `GET …/usos`, `?reemplaza=` y `…/principal` en las imágenes, y las fotos para el panel en `/admin-api/imagenes` (docs/03 §45).

### Cambiado
- Los precios del panel se escriben como el diseño: «$410.000».

### Seguridad
- Dos guardados del mismo precio a la vez van en fila, para que la auditoría guarde bien el antes y el después.

## [0.14.0] - 2026-12-16

### Agregado
- Panel admin con el diseño «Luz del Caribe», etapa 1 (docs/11, ADR-039):
  - colores, fuentes Poppins y Figtree y componentes base del diseño;
  - menú lateral índigo plegable, con íconos, el grupo «Inteligencia artificial», los totales de cada sección y el menú de la cuenta;
  - cabecera y menú en un cajón en el celular y la tableta vertical;
  - ingreso en dos pasos marcados, con el código de la app en 6 casillas.
- `GET /admin-api/panel/conteos` con los totales del menú; la sesión del admin devuelve su correo (docs/03 §45).
- Pruebas e2e del panel (`pnpm --filter @interoffice/admin e2e`).

## [0.13.0] - 2026-12-16

### Seguridad
- **Recuperar la contraseña por correo** (ADR-038, context/12 B92). «¿Olvidó su contraseña?» pide el documento y envía al correo registrado un enlace que sirve 30 minutos y una sola vez. La respuesta no dice si el documento tiene cuenta. Al cambiarla se cierran las demás sesiones del cliente y le llega un aviso. Hay topes por conexión y por documento, y el token del enlace no llega al servidor ni a los logs.
- Borrar la contraseña desde el panel también anula un enlace pendiente. La página del enlace dice de qué cuenta es (documento enmascarado), y el worker borra cada noche los enlaces vencidos.
- Al cambiar la contraseña con el enlace, el cliente conserva sus conversaciones (decisión del usuario, B92).

### Agregado
- **«Crear una cuenta» en el inicio**, junto a «Iniciar sesión»: abre el registro con el documento en el mismo formulario.
- Página `/restablecer` para crear la contraseña nueva con el enlace; un enlace vencido ofrece pedir otro.
- **Miniatura de cada producto en «Mi cotización»** (B93).
- Set dorado v4 (66 casos): la entrevista de una pregunta por mensaje, un repuesto sin datos y «muéstreme opciones».

### Cambiado
- **Offi entrevista primero** (B93): una sola pregunta por mensaje y solo lo que falte. En sillas pregunta el uso, las horas, el material y los brazos antes de mostrar, y no pregunta por el piso; la cantidad, los ajustes y el presupuesto van después, y la ciudad al cotizar. En repuestos y tapizado pregunta la pieza, el modelo y, en tapizado, el material y el color del catálogo. Con las tarjetas escribe una frase por opción. En producción se activa al crear y activar la versión nueva del prompt en el panel (B87).
- En el computador, «Nueva conversación» queda solo en el menú lateral, centrada y en una línea; en el celular sigue arriba.
- La cabecera del asesor en el computador es arena, con el título en índigo.
- «Mi cotización» empieza plegada, se abre sola al agregar un producto y muestra plegada cuántos productos hay y el total.

### Corregido
- **Las tarjetas de los productos salen aunque el modelo no pida el precio** (B93): se toman los productos de sus búsquedas que la respuesta nombra. Antes, en ese caso, el cliente veía solo texto. Lo mismo al reabrir una conversación guardada.

## [0.12.0] - 2026-12-16

### Seguridad
- **Contraseña de los clientes** (ADR-036, context/12 B88). Los clientes de la lista 1 y de la lista 2 entran con su documento y su contraseña. Ya no basta saber el NIT o la cédula de alguien para entrar como él.
  - La primera vez, el cliente crea su contraseña y le llega un aviso a su correo registrado.
  - La contraseña debe tener al menos 8 caracteres sin el nombre de la empresa ni los datos del cliente, y no puede estar en filtraciones conocidas.
  - Hay topes de contraseñas equivocadas por conexión y por cliente. Entrar con documentos desconocidos gasta los intentos del documento.
  - El cupo diario del asesor es por cliente y, más alto, por conexión: registrar más documentos no da más cupo.
  - Los topes de correos de las cotizaciones quedan para los clientes que se registraron solos.
- **Historial solo con la contraseña vigente** (ADR-037). «Conversaciones» muestra solo lo hablado en sesiones que entraron con la contraseña de hoy: no salen las de antes de la 0.12 ni las de antes de una contraseña borrada. No se abre una conversación mientras Offi responde en ella.
- **La sesión del cliente se cierra tras 30 minutos sin uso** (ADR-037, context/12 B91). A los 26 minutos la web avisa «Su sesión se cerrará pronto» con la hora del cierre y el botón «Seguir conectado»; a los 28 cierra la sesión y guarda lo escrito. El servidor también la rechaza a los 30 minutos.
- **Las conversaciones se guardan 90 días desde que se crean** (ADR-037, B91). Después el cliente ya no las ve y el worker las borra cada noche, con sus mensajes, votos y los casos de la memoria sacados de ellas; las cotizaciones quedan. La auditoría guarda cuántas se borraron.

### Agregado
- Registro con contraseña.
- **Conversaciones guardadas** (ADR-037, context/12 B91). La vista «Conversaciones» del asesor muestra las últimas 30 conversaciones del cliente, de cualquier equipo. Al abrir una, se lee como quedó, con sus calificaciones, y se sigue desde ahí. Las tarjetas se piden de nuevo con el precio de hoy de su lista.
- **Vista «Contacto»** en el menú del asesor: teléfonos con llamada y WhatsApp, correo, horario y bodega de comercial, citados de context/01.
- Celular: la barra de abajo tiene Offi, Historial, Cotización, Contacto y Salir.
- Panel admin, auditoría: nombres en español para las conversaciones borradas por antigüedad, los casos de la memoria, las evaluaciones y los precios de los modelos.
- **Aviso a Uptime Kuma del borrado de cada noche** (ADR-037, B91). Con `KUMA_PUSH_RETENCION` en el `.env`, el worker avisa a un monitor *push* al terminar: `up` con cuántas conversaciones borró, o `down` con el tipo del error. Si una noche no avisa, Kuma marca el monitor caído (docs/05 §9). El aviso pasa por Caddy, que solo deja llegar a Kuma `GET /api/push/<ficha>`; una URL mal pegada deja el aviso apagado con un mensaje en el log del worker.
- Panel admin, memoria de casos: aviso de los casos sacados de una conversación que se borran con ella en los próximos 14 días, con el filtro «Ver solo los que se borran pronto»; fecha de borrado en cada uno (la noche en que el worker la borra) y aviso al guardar uno desde una conversación. Una conversación que ya cumplió los 90 días no se puede guardar como caso.
- CI: prueba del borrado de las conversaciones de 90 días contra PostgreSQL con el rol de la app.
- Panel admin, ficha del cliente: tarjeta «Contraseña» para ver si la tiene, borrarla (con reautenticación, cierra sus sesiones) cuando el cliente la olvida y liberar sus intentos. Todo queda en la auditoría.

### Cambiado
- La lista 2 ya no pide un código al correo: entra igual que la lista 1.
- «Nueva conversación» siempre se ve en el encabezado y en el menú, y ya no pide confirmar: la anterior queda en «Conversaciones».
- «Hablar con un asesor» en «Mi cotización» abre la tarjeta de contacto ahí mismo, sin mover el chat; la tarjeta trae el enlace de WhatsApp.
- El encabezado dice «Offi · Tu asesor virtual», y la caja de escribir tiene el mismo fondo del chat.
- Ingreso en el escritorio: dos tercios para el logo y las sillas y un tercio para el formulario, con textos nuevos y «¿Olvidó su contraseña o no puede entrar?» con el contacto.
- No hay visitantes: toda cotización va al correo registrado del cliente.
- Panel admin: sin la tarjeta de códigos equivocados ni el aviso al pasar a un cliente a una lista con código; las listas dicen «Por defecto» o «Clientes asignados».
- Web del cliente: los pasos «Escriba su contraseña» y «Cree su contraseña» reemplazan al del código.

### Corregido
- La cotización ya no falla si su conversación se abrió en otro equipo: sale sin enlazarla.
- «Nueva conversación» conserva lo escrito y no enviado.
- Accesibilidad de las vistas: el foco no queda debajo de la barra del celular, la lista anuncia cuántas conversaciones hay y el título de la pestaña dice la vista.
- El distintivo de desarrollo de Next.js ya no tapa «Salir» al probar en local.

## [0.11.0] - 2026-12-15

### Agregado
- Panel admin, **Configuración**: el correo de comercial que recibe una copia oculta de cada cotización (opcional, con reautenticación y auditoría). El detalle de una cotización muestra a qué correo salió la copia (context/12 B4).
- Aviso por correo a todos los admins cuando alguien cambia el correo de la copia, con los dos correos enmascarados.
- Atajo a **Configuración** en el Inicio del panel.

### Cambiado
- La cotización se envía siempre al correo registrado del cliente: ya no se escribe un correo en «Mi cotización» (ADR-023, enmienda).
- Web del cliente: el contacto con comercial se abre como en el diseño, en una tarjeta debajo de «Hablar con un asesor» en el escritorio y en una hoja sobre el menú en el celular, sin ventana modal (ADR-024, enmienda).
- La calificación pregunta «¿Le fue útil esta respuesta?» con «Sí, me ayudó» y «No del todo», y una nota invita a contarle a Offi qué esperaba.
- Cabecera y caja de escribir con un fondo lila suave que separa el chat sin bordes; la cabecera queda fija también en el escritorio. «Nueva conversación» se ve más (índigo con un +). Sin el aviso «Precios de su lista + IVA»; «Mi cotización» dice «Mi selección + IVA 19%».
- Tarjetas de producto centradas: título, referencia, estado, características y precio al centro, botón a todo el ancho y los botones alineados entre tarjetas vecinas.

### Seguridad
- Una sesión sin código recibe la misma respuesta si el cliente no tiene correo o si el tope del buzón está lleno, así no se puede saber cuál de los dos pasó.
- Si falla leer el destino de una cotización, se devuelve el cupo de los topes.
- La BD rechaza una segunda fila de los ajustes de comercial y `verificar-permisos.sh` lo comprueba.

### Corregido
- El contacto en el celular ya no tapa la caja de escribir, sus enlaces tienen 44 px para el dedo y Escape cierra la hoja.
- La nota «Cuéntele a Offi qué esperaba» sale solo en la última respuesta y no después de «No del todo».
- Agregar varios productos seguidos a la cotización ya no se bloquea mientras Offi responde: el servidor suma cada clic a la cantidad que tenga la línea, así los clics y los cambios de Offi no se pisan.
- Los botones, las casillas y las etiquetas que se pueden pulsar muestran la mano al pasar el mouse, en la web y en el panel.

## [0.10.1] - 2026-12-15

### Cambiado
- Web del cliente fiel al diseño aprobado: la entrada tiene la lista «Tipo de documento» y botones «Continuar»; ya no hay pie. En el escritorio, Offi tiene el menú lateral índigo plegable (Offi, Contacto, Salir) y «Mi cotización» fija a la derecha. En el celular, cabecera índigo, barra de la cotización con el subtotal + IVA, menú de abajo y la cotización a pantalla completa con «Volver con Offi». El contacto con comercial se abre en una hoja con «Llamar» y «Escribir» (ADR-021 y ADR-024 actualizados).

### Corregido
- Accesibilidad del rediseño: la cabecera fija no tapa lo enfocado, la página actual del menú no se marca solo con color, los errores del documento en el registro se anuncian y el aviso de Turnstile se lee.

## [0.10.0] - 2026-12-15

### Agregado
- Panel admin, modelo de un agente: el modelo se elige de una lista con los modelos de conversación que la clave guardada del proveedor puede usar, con «Otro» para escribir uno; un agente sin modelo trae temperatura y tope de tokens sugeridos (context/12 B79).
- Offi, el asesor: la web del cliente lo presenta con su avatar y lo saluda por su nombre o el de su empresa, también en la lista 1 sin código (B55, riesgo aceptado por el usuario). El prompt inicial del asesor le da su personalidad (de usted, pocos emojis, proactivo y respetuoso), y el set dorado v3 tiene 64 casos y califica las reglas `pocos_emojis` y `de_usted`. En producción la personalidad se activa con una versión nueva del prompt desde el panel (B87).

### Cambiado
- Web del cliente con el diseño «Luz del Caribe» (B80): colores de la marca, Figtree y Poppins servidas desde el sitio, una entrada en dos columnas con sillas del catálogo y tarjetas con la foto sobre el piso arena. El logo es provisional, sacado del catálogo, hasta tener el original.

### Corregido
- `datos-piloto.sh`: la carga se negaba si alguien ya se había registrado desde la web. Ahora solo se niega si ya hay catálogo o clientes ficticios, y los clientes reales se quedan.

## [0.9.3] - 2026-12-15

### Agregado
- `scripts/db/datos-piloto.sh`: arma el SQL y las fotos de los datos ficticios para el piloto en producción, con una carga que se niega si la BD ya tiene catálogo o clientes (docs/05 §7, tarea 8.7).

### Cambiado
- Guía de despliegue (docs/05 §3): el firewall de hPanel necesita reglas para el 443 y el 80, además del 2222; sin el 443, Cloudflare responde 522.

### Corregido
- Registro del cliente: en una BD nueva respondía «Ocurrió un error interno» porque no existía la lista por defecto. Una migración crea las listas 1 y 2 si faltan, y el seed ficticio ya no las marca como prueba (ADR-008).
- Despliegue: la revisión de salud por Cloudflare reintenta cuando curl no logra conectar; antes `bash -e` cortaba el paso al primer intento.

## [0.9.2] - 2026-12-15

### Seguridad
- Imágenes de producción: la etapa final instala los parches de seguridad de Debian 12 que la imagen base de Node todavía no trae (zlib, glibc, util-linux, PAM y zstd); Trivy frenó la v0.9.1 con 16 vulnerabilidades altas con arreglo.

## [0.9.1] - 2026-12-15

### Corregido
- Despliegue: la revisión de la CI lee el estado de las corridas del push a `main` sin el filtro `&status=success` de la API, que tardaba en ver la CI en verde y frenó la v0.9.0; reintenta si la API falla y avisa en 5 minutos si la CI no corrió.

## [0.9.0] - 2026-12-15

### Agregado
- Flujo de Git: ramas `main` (protegida), `dev` y ramas de trabajo; hooks de formato de commits, protección de `main` y detección de secretos; scripts de ramas, integración y release; agente `git-github`.
- Memoria del proyecto en `context/`: empresa, reunión, catálogo (87 productos con imagen), condiciones, garantía, advertencias, listas de precios, clientes e inventario ficticios, requerimientos, glosario, pendientes y mapeo catálogo ↔ lista.
- Planeación en `docs/`: plan maestro por fases, arquitectura, seguridad, agentes de IA, guía de despliegue en Hostinger, alternativas de hosting y checklist de cuentas.
- Agentes de desarrollo en `.claude/agents/`, skills del proyecto y `CLAUDE.md`.
- Monorepo pnpm + Turborepo: `apps/web`, `apps/admin` (Next.js 16), `apps/api` (NestJS 12 + Fastify, `GET /api/health`), `apps/worker` (pg-boss) y `packages/shared` (DV del NIT), `db` y `ai`.
- Calidad: TypeScript estricto, ESLint con tipos, Prettier, Vitest y lint-staged en el hook `pre-commit`.
- CI en GitHub Actions: formato, lint, tipos, pruebas, build, `pnpm audit`, integración con PostgreSQL + pgvector y gitleaks; Dependabot para npm, acciones e imágenes Docker.
- Entorno Docker de desarrollo: PostgreSQL + pgvector, Mailpit, API, worker, web y admin con healthchecks.
- ADR-001 (stack) y ADR-002 (estructura y convenciones).
- Esquema de datos con Prisma 7 (`packages/db`) y migración inicial: admin, clientes, catálogo, listas, cotizaciones, IA e importación (ADR-003). Scripts `pnpm db:migrate`, `db:deploy` y `db:status`.
- Seed de datos ficticios (`pnpm db:semilla`): 156 productos, 87 imágenes, 7 paquetes, listas 1 y 2, 474 compatibilidades de context/13 y 65 clientes, todo `esPrueba`. Solo corre con `NODE_ENV=development|test` contra una base local, y se niega si hay datos reales. Nuevo `context/data/catalogo.csv` derivado de context/03 + 13 (sin las notas editoriales).
- `@interoffice/db` exporta la normalización de claves naturales (`normalizarEspacios`, `slug`, `normalizarCodigo`, `claveProducto`, `clavePaquete`) para el seed y los importadores.
- CI verifica los conteos del seed y sus guardas (`scripts/db/verificar-semilla.sh`).
- Paquete `@interoffice/importacion` con el parser del Excel actual de listas de precios: celdas combinadas → secciones y paquetes, encabezado "RFERENCIA", duplicados y precios inválidos como errores por fila. Usa la misma clave natural que la BD (`@interoffice/db/normalizacion`) para los duplicados. Con los 2 Excel de `assets/` produce exactamente `context/data/listas-precios.csv` (`pnpm --filter @interoffice/importacion listas:csv`).
- Lector de la plantilla de clientes (`leerClientes`): tipo, documento, DV del NIT (algoritmo DIAN), nombre, correo y lista, con errores y avisos por fila. El documento repetido es un error; el mismo número con otro tipo o un correo compartido, un aviso.
- Plantillas descargables de clientes, lista de precios y stock (`crearPlantilla`), con lista desplegable, formato de texto para documentos y códigos, y una hoja INSTRUCCIONES con ejemplos ficticios. CLI `plantillas <carpeta>` y `clientes:revisar <archivo>`.
- La lista de precios se busca en la hoja que tiene el encabezado; las demás hojas se ignoran (con un aviso si tienen contenido).
- `@interoffice/shared` normaliza el documento (`normalizarDocumento`: sin puntos, espacios ni ceros a la izquierda) y valida el correo (`esCorreoValido`); la importación de clientes usa esas reglas.
- `plantillaClientes(listas)`: la plantilla de clientes ofrece solo las listas de precios que existen.
- `leerClientesAislado` y `leerListaPreciosAislado`: el análisis corre en un `worker_thread` con tope de memoria y tiempo límite (60 s).
- Lector de la plantilla de stock (`leerStock`, tarea 2.5): código y referencia con la clave de la BD, estado de context/09 coherente con el stock (las mismas reglas que los CHECK de la BD), DISPONIBLE DESDE para PROXIMAMENTE (con otro estado se importa con un aviso, context/12 B18) y aviso si la fecha ya pasó o falta (B19). Sin fórmulas ni celdas combinadas. Versión aislada `leerStockAislado` y CLI `stock:revisar <stock> [lista]`.
- `cruzarStock`: cada fila de stock debe corresponder a un producto (de la lista o de la BD); los productos sin fila se avisan.
- Embeddings del catálogo (tarea 2.6, ADR-005): tabla `ProductEmbedding` con `vector(1536)` de OpenAI `text-embedding-3-small`, recálculo solo de lo que cambió (hash del texto y del modelo), búsqueda exacta por distancia coseno de los productos activos y comando `pnpm --filter @interoffice/worker embeddings productos | buscar | aceptacion`.
- ADR-004: importación de Excel con revisión estricta y análisis aislado.
- Plantillas llenas con datos ficticios (`pnpm --filter @interoffice/importacion plantillas:llenas`) para guardarlas en Excel de escritorio, y una prueba que exige que se lean igual que las que arma el código (tarea 2.7, context/12 B17).
- Autenticación del admin (tarea 3.2, ADR-006): `/admin-api/auth/*` (login, TOTP, códigos de recuperación, enrolamiento, sesión y logout), sesiones en la BD con cookie `__Host-`, guardia global que protege `/admin-api` por defecto y consola `pnpm --filter @interoffice/api admin crear|restablecer`. Migraciones `totp_ultimo_paso` e `intentos_y_enrolamiento`. La API exige `MASTER_KEY` y Node ≥ 24.7.
- Autorización del admin (tarea 3.3, ADR-007): `POST /admin-api/auth/reautenticar` y `@Reautenticacion()` para acciones sensibles; `POST /admin-api/cuenta/contrasena` y `/cuenta/codigos-recuperacion`; `AuditoriaService` con antes y después filtrados y `GET /admin-api/auditoria` con filtros y cursor; token CSRF en las respuestas del login y de `GET /auth/sesion`.
- CRUD del admin (tarea 3.4, ADR-008): `/admin-api/categorias`, `productos` (inventario con `StockMovement` y motivo opcional, imágenes JPG/PNG/WebP recodificadas a WebP con sharp en `IMAGENES_DIR`), `paquetes` (CRUD completo), `listas` con sus precios por producto o paquete, y `clientes` (desactivar o suprimir). Variable `IMAGENES_DIR` (obligatoria en producción) y volumen `uploads` en Docker. Pruebas de punta a punta con la app completa contra PostgreSQL.
- Importación masiva por Excel (tarea 3.5, ADR-009): `/admin-api/importaciones` (subir el .xlsx como cuerpo crudo, listar, detalle, aplicar, cancelar y plantillas). El proceso `worker-importaciones` (`pnpm --filter @interoffice/worker dev:importaciones` y contenedor propio sin salida a internet) analiza con los lectores aislados, guarda la vista previa con la huella del plan y aplica clientes, stock y listas de precios solo si nada cambió. Reautenticación para aplicar (salvo el stock en upsert), aprobación auditada de la que el worker toma el autor, un trabajo a la vez entre las colas, límites por admin, limpieza horaria y auditoría por cambio y por cada cambio de estado. Variable `IMPORTACIONES_DIR` (obligatoria en producción, sin anidar con `IMAGENES_DIR`) y volumen `importaciones`.
- Identificación del cliente (tarea 3.6, ADR-010): `/api/cliente/identificar`, `registro`, `codigo/verificar`, `codigo/reenviar`, `salir` y `sesion`, con la cookie `__Host-interoffice-cliente`. La lista 1 entra directo; la lista 2 recibe un código de 6 dígitos al correo (10 minutos, 5 intentos) y la sesión toma su lista solo al verificarlo. Registro con autorización de datos en la lista por defecto. Turnstile, límites por IP, documento y cliente en la tabla `RateLimitHit`, y correo por SMTP (nodemailer; Mailpit en desarrollo). Variables `WEB_ORIGEN`, `TURNSTILE_SECRET`, `SMTP_URL` y `CORREO_REMITENTE` (obligatorias en producción).
- `@interoffice/shared`: `tieneInvisibles` y los topes `PRECIO_MAXIMO`, `STOCK_MAXIMO` y `LARGO_MAXIMO_NOTA_STOCK`, la misma regla para la API y los lectores del Excel.
- Base de la API (tarea 3.1): validación con Zod (`ValidacionZod`, mensajes en español), formato único de error (`ErrorApi`, `FiltroErrores`), logs JSON de pino con una línea por solicitud e id propio, y cabeceras de seguridad.
- Sesión del cliente (3.7, ADR-011): `GuardiaCliente` y `@SesionDelCliente()` para las rutas que usan la lista; la sesión se revisa contra la BD en cada uso. `POST /api/cliente/precios` da los precios de la lista de la sesión (productos activos y paquetes con todo activo, `null` sin precio), con límites por sesión y por conexión. Una prueba exige `GuardiaCliente` en toda ruta nueva bajo `/api/cliente`.
- Panel admin, acceso (4.1): ingreso con Turnstile, enrolamiento del TOTP con QR (dibujado en el navegador) y códigos de recuperación (copiar y descargar), segundo paso con la app o un código de recuperación, diálogo de reautenticación que repite la acción, Mi cuenta (contraseña, códigos nuevos y cerrar todas las sesiones) y marco con navegación y enlace para saltar al contenido. Llama a `/admin-api` en el mismo origen (en desarrollo, _rewrites_ a `API_DESARROLLO_URL`).
- Panel admin (4.1, revisión de UI, accesibilidad, código y seguridad, ADR-012): avisos antes del cierre por inactividad y del tope de 8 h, cierre a los 29 min sin uso y salida compartida entre pestañas; el diálogo de reautenticación nombra la acción; validación al enviar con el foco en el primer error, campos de solo lectura mientras se envía y regiones vivas fijas; Turnstile dice su estado y usa el tamaño compacto en pantallas angostas; confirmación antes de generar códigos nuevos; título «Inicio». `GET auth/sesion` dice cuándo vence la sesión (`venceAt`).
- Panel admin, tablas (4.2): listados de productos, listas de precios y clientes con filtros y paginación; ficha de producto con datos del catálogo, inventario en línea y movimientos; precios de cada lista editables en línea; ficha del cliente con edición, tope de códigos equivocados y supresión. Revisión de UI y código: foco y anuncios en cada acción, los formularios no pierden lo escrito cuando otro guarda, aviso de datos desactualizados y título de la pestaña en las fichas.
- Panel admin, importaciones (4.3): listado con filtros; nueva importación con tipo, lista, modo, descarga de la plantilla y revisión del archivo antes de subir; ficha que sigue el avance, con errores por fila, avisos y los cambios fila por fila; aplicar con confirmación (y reautenticación cuando la pide la API), descartar y reporte final. Revisión de seguridad, código y UI: sondeo con pausa, foco y anuncios en cada cambio de estado y textos por tipo.
- Configuración de IA (4.4, ADR-013): API `admin-api/ia/claves`, `ia/agentes` e `ia/prompts`; en el panel, la clave de cada proveedor (solo los últimos 4), el modelo, la temperatura y el tope de cada agente, y las versiones del prompt con borradores, activar y volver a una archivada.
- Tablero de gasto de la IA (4.5, ADR-014): API `admin-api/ia/gasto`, su flujo SSE `ia/gasto/flujo` y `ia/gasto/presupuesto`; en el panel, `/ia/gasto` con hoy, el mes, la proyección, el promedio por conversación, tablas por agente, por modelo y de las conversaciones más costosas, actualizado en vivo, y el presupuesto mensual con medidor, alertas y acción al tope.
- Conversaciones, cotizaciones, retroalimentación y auditoría (4.6, ADR-015): API de solo lectura `admin-api/conversaciones`, `cotizaciones` y `retroalimentacion` con filtros y paginación; en el panel, listados y detalles de conversaciones (transcripción, recomendaciones, cotizaciones, calificaciones y costo por agente) y de cotizaciones (ítems, IVA y envíos), la retroalimentación con su resumen del periodo y el visor de la auditoría con «Ver 50 más», nombres de acciones y campos y enlaces a las fichas. Índice `Feedback.createdAt` (migración `indice_fecha_feedback`).
- API: `GET` y `POST liberar` en `admin-api/clientes/:id/codigos` (ver y poner en cero el tope de códigos equivocados, con los límites de pedir código); aviso al pasar a una lista con verificación a un cliente que se registró en el sitio (B33).
- Gateway de IA (5.1, ADR-016): `crearGateway` en `@interoffice/ai` con OpenAI, Anthropic y Google (Vercel AI SDK 7), configuración y prompt activo leídos por llamada, 2 reintentos con espera creciente y modelo de respaldo; `ErrorDeIA` sin el contenido del error del proveedor. En la API, `GatewayIaService` registra cada llamada en `UsageEvent` con el precio vigente de `ModelPricing`. `POST admin-api/ia/agentes/:agente/probar` y la tarjeta «Probar el modelo» en el panel. Modelo de respaldo por agente (migración `respaldo_agente`) en el formulario del agente. Plazo de 25 s por intento y de 60 s por llamada (código `TIEMPO`); en streaming el respaldo vale hasta el primer texto; el uso que no se puede medir se avisa en el log; `gateway.probar()` para la prueba del panel, que advierte si el modelo no tiene precio.
- Herramientas del asesor (5.2, ADR-017): `crearHerramientas` en `@interoffice/ai` con las siete herramientas de docs/04 §4 y esquemas estrictos; `citarPolitica` en `@interoffice/shared` con los textos literales de context/04–06 por tema y subtema. En la API, `HerramientasAsesorService` crea las herramientas por conversación con la sesión atada: búsqueda por palabras y por significado (RRF), ficha, disponibilidad sin cantidades, compatibilidades verificadas, precios de la lista de la sesión y un carrito por sesión (tabla `CartItem`, migración `carrito_sesion`). `quitarInvisibles` y `quitarDatosPersonales` en `@interoffice/shared`; `buscarProductosCercanos` con `soloIds`; `GatewayIaService.embeddingDeConsulta`.
- Agentes y set dorado (5.3, ADR-018): el asesor delega en el experto en repuestos (`consultar_repuestos`) y en el cotizador (`armar_cotizacion`), que revisa que cada id sea de su referencia. Prompts v1 de los cuatro agentes y `pnpm --filter @interoffice/api ia prompts-iniciales [--activar]`. `POST /api/cliente/chat` con streaming (SSE), turno guardado con herramientas, subagentes y tokens, e historial acotado. Set dorado de 30 casos con calificador en código y `pnpm --filter @interoffice/api evaluar`, con el resultado en `EvalRun`. La búsqueda del asesor señala el código exacto (`exacto`, `mismoCodigo`), trae los paquetes de cada producto y busca sin los atributos si nadie los tiene.
- Variable opcional `CORREO_RESPUESTAS` del worker: adónde llegan las respuestas a las cotizaciones durante el piloto; vacía, van a comercial. El worker avisa en el log cuando está activa.

### Cambiado
- Navegación del panel: «Mi cuenta» pasa al encabezado junto a «Salir», «IA» en vez de «Inteligencia artificial» y menú desplegable en pantallas angostas.
- El admin tiene un solo rol con acceso completo (decisión del usuario, 3.3): se quitan `AdminUser.rol` y el tipo `RolAdmin` (migración `sin_roles_admin`) y la opción `--rol` de la consola. Las respuestas de la sesión ya no traen el rol.
- La revisión del .xlsx de `packages/importacion` queda partida en módulos (zip, libro, hoja, textos, estilos, paquete, XML, topes y presupuesto), con un solo parser de saxes, la decodificación UTF-8 estricta en todas las partes y una sola conversión de columnas (tarea 2.7, sin cambio de comportamiento).
- Despliegue sin el entorno `produccion` de GitHub: el repositorio es privado en una cuenta Free, así que los secretos y variables del despliegue son del repositorio y la aprobación es crear el tag desde `main` (ADR-031, «Cambios»; context/12 C5).
- Guía de despliegue (docs/05 §5): subir el certificado de Authenticated Origin Pulls desde Windows PowerShell con un token temporal de la API, y dónde guardar los certificados y las llaves en el PC.

### Corregido
- CI: la prueba de arranque de la API (`/api/health`) define las variables que exige desde la 3.6 (`WEB_ORIGEN`, `ADMIN_ORIGEN`, `SMTP_URL`, `CORREO_REMITENTE`, `TURNSTILE_SECRET`); fallaba en `dev` desde esa integración.

### Seguridad
- Panel admin (4.1, docs/03 §17): CSP con nonce por solicitud y `strict-dynamic` (sin `unsafe-inline` en los scripts ni `unsafe-eval` en producción); token CSRF solo en memoria; la clave de Turnstile se lee al pedir la página y, si falta en producción, la página falla en vez de usar la de prueba; solo `no_autenticado` y `segundo_factor_pendiente` cierran la sesión en el panel.
- Panel admin (4.1, revisión): `rutaApi` rechaza rutas que salgan de `/admin-api/` (`..`, `%2e`, `\`, `%5c`) y cada pedido espera a lo sumo 30 s; reintento único ante `csrf_invalido`; salida con respaldo local (`POST /salir` borra la cookie si la API no responde); los _rewrites_ solo existen en desarrollo y `next dev` escucha en `127.0.0.1`; la CSP también se aplica a las precargas y quita `blob:` de `img-src`; el servidor no arranca en producción sin `TURNSTILE_SITE_KEY`; una prueba impide páginas del panel con datos generados en el servidor.
- Rol de base de datos de la app sin privilegios; imágenes fijadas por digest, sin root ni gestores de paquetes; dependencias con 7 días de madurez.
- Migraciones solo con el rol dueño; `AuditLog` de solo inserción y `_prisma_migrations` inaccesible para el rol de la app; reglas CHECK de integridad, verificadas en CI.
- `minimatch` 11.0.10 forzado en `@nestjs/cli` (GHSA-3924-r96c-gp9w, baja).
- `effect` 3.22.1 forzado en `@prisma/config` (ReDoS, Dependabot #2).
- Login del admin: Turnstile (acción `admin-login`, host del panel), límites por conexión (20 cada 15 min), por correo y conexión (5 fallos cada 15 min) y por correo (50 fallos al día), anotados antes de verificar; las contraseñas erradas ya no bloquean la cuenta (quien solo conoce el correo no deja a la dueña sin entrar); respuesta con tiempo mínimo de 400 ms; `acceso_bloqueado` una vez por cuenta y motivo cada 15 min, solo con el tope diario de la cuenta (no con el cupo de una conexión), sin que un error al auditarlo cambie el 429. La clave de prueba de Turnstile exige que la web y el panel sean locales. Si la cola de argon2 está llena (503), los intentos de la cuenta se devuelven. Consola: `admin desbloquear --correo …` quita el bloqueo y borra los fallos del login (también lo hace `restablecer`). Riesgo que queda: el tope diario puede dejar una cuenta sin login (docs/03 §11, context/12 B34).
- Identificación del cliente (3.6): el código se guarda como HMAC atado a su sesión, con una clave derivada de `MASTER_KEY`; los intentos se reservan antes de comparar; los límites guardan solo HMAC de la IP y del documento; un CHECK impide una sesión verificada sin cliente; cambiar el correo, la lista o el documento de un cliente, o desactivarlo, anula sus códigos y cierra las sesiones que esperan uno. La sesión da el nombre del cliente solo con el código verificado; crear y verificar un código bloquea la fila del cliente; la IPv6 cuenta por su red /64; el límite por documento cuenta por conexión, con un total por documento; tope de 15 códigos equivocados al día por cliente; si el correo falla, los intentos se devuelven y el código anterior sigue valiendo; SMTP sin TLS solo con Mailpit o localhost.
- Los Excel se revisan antes de abrirlos (docs/03 §9): ZIP estricto, descompresión real con topes y CRC, lista blanca de partes (sin macros, ActiveX ni objetos OLE), XML leído con saxes (el mismo parser de exceljs), topes del libro entero (hojas, filas, celdas, rangos combinados o validados, columnas y elementos) contra bombas de memoria, nombres definidos eliminados y un ZIP rearmado solo con lo revisado. Las fórmulas nunca se evalúan, y el CSV neutraliza los textos que Excel abriría como fórmula.
- La importación de clientes no repite documentos, nombres ni correos en sus mensajes ni en la salida del CLI (Ley 1581): solo fila y columna. La CLI tampoco imprime el nombre de la hoja.
- Revisión de seguridad de la importación (2.4, seis rondas; decisión en ADR-004). Estado final:
  - **Paquete:** relaciones y tipos de contenido canónicos (cada relación con su tipo y su parte de nombre fijo, también con ruta absoluta `/xl/...`), partes en UTF-8 válido, sin CDATA ni DOCTYPE.
  - **XML:** el libro, las hojas, los textos compartidos y los estilos con la estructura de ECMA-376 (elementos en su lugar y una vez, sin espacios de nombres cambiados ni `mc:AlternateContent` con datos), porque exceljs los leía distinto que Excel.
  - **Celdas:** filas y celdas numeradas en orden, tipos de celda de Excel, números limpios, lógicos `0`/`1`/`true`/`false`, `_xHHHH_` solo en los textos compartidos y en mayúsculas, y fórmulas sin textos compartidos ni en línea.
  - **Estilos y formatos:** estilo Normal en General, formatos integrados o definidos una vez, sin `\` que oculte dígitos. Precio por **lista cerrada** de formatos; código y referencia solo General o Texto, enteros de hasta 11 cifras. Clientes: solo General, Texto, `0` y `#,##0`.
  - **Topes:** texto del libro medido por celda como lo arma exceljs (cada uso de un texto compartido y cada tramo con formato), textos acotados antes de leerlos, también en celdas combinadas.
  - **Lectores:** encabezados con columnas repetidas, ocultas o sin ancho rechazados; en clientes, fórmulas (vistas en el XML, también con hipervínculo) y celdas combinadas rechazadas.
  - **Aislamiento:** como mucho dos análisis a la vez y 8 en espera.
- El nombre del cliente y la nota del stock rechazan los caracteres de formato invisibles (`\p{Cf}`: inversión bidi, ancho cero), además de los de control.
- Revisión de código y de seguridad de la importación masiva (3.5): la regla de caracteres invisibles suma uso privado, sin asignar, ignorables y U+2800 (un emoji con U+FE0F ahora se rechaza); la nota del stock baja a 300 caracteres y los topes de precio y stock son los de la API; el CRUD de precios y la importación de una lista no se cruzan; el cambio de correo de un cliente queda auditado (`correoCambiado`) también en el CRUD; cada admin sube como mucho 20 archivos por hora.
- Un fallo inesperado en el hilo de análisis informa solo el tipo de error nativo (`TypeError`…) en `cause`, para el log interno.
- Auditoría de la importación de stock (2.5): se rechaza el sistema de fechas 1904 y un `<workbookPr>` fuera de su lugar (la fecha se veía 4 años corrida); un formato propio `mm-dd-yy` (exceljs lo confunde con la fecha corta regional, que se acepta con aviso); errores de Excel (`#N/A`) y tipos de dato que no corresponden; caracteres invisibles en código y referencia (stock y lista) y en grupo, descripción y sección de la lista (la descripción llega a la IA); el prefijo de idioma de las fechas va por lista cerrada. Los CLI neutralizan los caracteres de control antes de escribir en la terminal.
- Embeddings: a OpenAI solo va el texto de los productos; la clave llega por `OPENAI_API_KEY` al worker, y los errores del generador no llevan la clave, los textos ni la respuesta del proveedor.
- Mantenimiento de la importación (2.7): se rechaza una hoja que oculta los ceros (`showZeros="0"`: un stock 0 se veía vacío); `claveProducto` va como JSON, porque con `|` en el código dos productos distintos daban la misma clave; el CSV de `listas:csv` sale sin caracteres de control (un ESC escondido borraba líneas de la terminal) y cita el `;`, separador de Excel en Colombia.
- Auditoría de la 2.7 (alto, ya estaba en `dev`): un comentario en `xl/workbook.xml` engañaba la limpieza de los nombres definidos y se importaba una hoja oculta en vez de la que muestra Excel. Las partes de SpreadsheetML ya no aceptan comentarios ni instrucciones de procesamiento, y la limpieza se comprueba con el parser.
- `normalizarDocumento` no acepta coma decimal, separadores mezclados ni saltos de línea: "10.203.040,00" ya no se convierte en otro número.
- CRUD del admin (3.4, ADR-008): borrar un producto, un paquete o una lista y suprimir un cliente piden reautenticación; cambiar la lista, el documento o el correo de un cliente, o desactivarlo, revoca sus sesiones; la supresión vacía los destinatarios de sus cotizaciones; la auditoría de clientes no guarda datos personales; las imágenes se validan por firma y se recodifican sin metadatos, y su lector solo existe en su ruta (docs/03 §13).
- Subida de imágenes (auditoría de la 3.4): la sesión, el origen y el token CSRF se exigen antes de leer el cuerpo; un `Content-Length` de más de 5 MB es 413 sin leer; como mucho 4 imágenes se leen a la vez; toda solicitud debe llegar en 60 s, y tras un error la conexión se cierra.
- Segunda revisión de la 3.4: un cliente que corta la conexión mientras se revisa la sesión ya no deja ocupado para siempre un cupo de lectura de imágenes; editar un paquete y cambiar el código de uno de sus productos bloquean en el mismo orden (antes podían bloquearse entre sí y responder 500) y la clave se arma con los ítems ya confirmados; un bloqueo mutuo en una consulta cruda también es 409; otro producto no puede tomar el código de uno que está en un paquete; los ids en mayúsculas se tratan como el mismo producto; la auditoría de los precios quitados se inserta de una vez.
- Los textos del catálogo y de los clientes rechazan caracteres invisibles (de control y de formato), que llegarían a la IA (OWASP LLM01).
- Los precios que se van al borrar un producto, un paquete o una lista, o al cambiar los productos de un paquete (context/12 B25), quedan en la auditoría; también los cambios de alias y atributos de un producto.
- El servicio `api` de Docker corre con sistema de archivos de solo lectura, `/tmp` en memoria, sin capacidades y con `no-new-privileges`.
- Admin (3.3, ADR-007, con revisión de código y de seguridad): CSRF con `Sec-Fetch-Site` en todo `/admin-api`, el `Origin` exacto del panel (`ADMIN_ORIGEN`, obligatoria en producción) y un token HMAC de la sesión en `X-CSRF-Token`; reautenticación (contraseña + TOTP, 5 min) que rota la sesión, cuenta para el bloqueo y no expulsa si la cuenta ya estaba bloqueada; cambiar la contraseña pide la actual, y ella y los códigos nuevos gastan la reautenticación en la misma sentencia; la auditoría guarda solo campos de una lista permitida y compara antes de recortar; los logs ocultan contraseñas y el token CSRF (docs/03 §12).
- Admin (3.2, con revisión de código y de seguridad): Argon2id (64 MiB, t = 3) con tope de cálculos y cola (503), TOTP obligatorio cifrado con AES-256-GCM y AAD, un código TOTP o de recuperación sirve una sola vez, bloqueo progresivo que una ráfaga no salta y que olvida los fallos de más de 24 h, el mismo 401 para toda credencial inválida, plazo de 24 h para el primer ingreso, rotación del token al pasar el segundo factor y auditoría sin correos ni secretos (docs/03 §11).
- API (3.1, con revisión de código y de seguridad): los errores no devuelven mensajes del framework, causas ni valores o claves recibidos, tampoco los del router ni las solicitudes ilegibles; un 5xx solo trae el id de la solicitud, y el `statusCode` de otra librería es un 500. Solo se acepta JSON (sin formularios ni texto plano: CSRF) con tope de 64 KB. Los logs llevan el patrón de la ruta, un error con lista blanca de propiedades y ocultan cabeceras de sesión, claves, documentos, correos, nombres y teléfonos. Todas las respuestas van con `no-store` (docs/03 §10).
- `unzipper` 0.12.5 forzado en `exceljs` (Zip Slip, alta). Quedan 2 avisos moderados (`uuid` y `glob`, dependencias de `exceljs`) cuyo parche es de versión mayor; no aplican al uso actual (uuid v4 sin búfer y glob sin rutas con llaves).
- Panel admin (4.2, docs/03 §18): poner en cero el tope de códigos queda auditado con lo que cambió y no pide reautenticación (context/12 B38); confirmación antes de pasar a una lista con verificación a un cliente sin correo verificado; la supresión pide reautenticación.
- Claves de IA (4.4, docs/03 §20): cifradas con la llave maestra y atadas a su fila; nunca salen en respuestas, errores ni auditoría; la anterior se borra al reemplazarla o quitarla; guardar, quitar, activar un prompt y cambiar el proveedor o el modelo de un agente piden reautenticación; activar manda la huella del texto revisado y un candado por agente mantiene atado el prompt activo; el nombre del modelo no cambia la URL del proveedor; un prompt no acepta claves de API; el campo de la clave no lo guarda el gestor de contraseñas; la auditoría guarda la huella del prompt, no el texto.
- Conversaciones y auditoría (4.6, docs/03 §22): abrir una conversación o una cotización y cada página de retroalimentación quedan en la auditoría; sin búsqueda en el texto de los mensajes ni llamadas a herramientas; la retroalimentación solo trae extracto de las respuestas del asesor; topes de 500 mensajes y 200 por parte; suprimir un cliente anonimiza el texto de sus conversaciones (`conversacion.anonimizada`).
- Gateway de IA (5.1, docs/03 §23): la clave del proveedor se descifra por llamada y solo si se usa; sin URL de proveedor configurable; los errores del SDK se reducen a modelo, motivo y estado HTTP antes de llegar a logs, respuestas o auditoría; la prueba de un agente va sin prompt ni datos, una por agente cada 10 s y 30 por hora en total, auditada también si falla por dentro; el respaldo exige reautenticación; telemetría del SDK apagada y sin descarga de archivos por URL (SSRF); la fábrica vuelve a validar el nombre del modelo; el buffer de la clave descifrada se pone en cero.
- Herramientas del asesor (5.2, docs/03 §24): ninguna recibe la lista, el cliente ni la sesión; el modelo no ve el valor de los precios ni el stock; errores al modelo sin detalles internos; carrito con tope de 30 líneas contado con la sesión bloqueada y CHECK de cantidad en la BD; el log de la búsqueda no lleva el texto. Tras la revisión: el valor del precio no está en el resultado de la herramienta (la web lo pide a `/api/cliente/precios`, con sus límites); la sesión se revisa otra vez antes de precios y carrito (`SESION_VENCIDA`); la consulta va a OpenAI sin correos ni teléfonos y solo contra los candidatos; texto del catálogo sin invisibles y recortado; `IaModule` ya no exporta `ClavesService`.
- Chat del cliente (5.3, docs/03 §25): la conversación es de la sesión (404 si no); límites por sesión, por IP y por conversación, un turno a la vez, pasos y tiempo por turno; `store: false` en toda llamada a OpenAI; una sola respuesta por paso con los modelos de fases; errores al cliente con un mensaje fijo y al log solo con el código.
- Tablero de gasto (4.5, docs/03 §21): el flujo SSE revisa la sesión cada 5 s sin renovarla y termina si venció, se cerró o rotó; 3 flujos por sesión y 10 en total; dura hasta 10 min; cierra a un cliente que no lee (256 KiB pendientes); `no-transform` para que ningún proxy lo retenga; cambiar el presupuesto pide reautenticación y queda en la auditoría.
- Panel admin (4.3, docs/03 §19): el sondeo del estado se detiene con la pestaña oculta y a los 10 min, para no mantener viva una sesión olvidada; el nombre del archivo se limpia de caracteres de control; las plantillas se descargan por la sesión y solo con nombres `.xlsx` simples.
