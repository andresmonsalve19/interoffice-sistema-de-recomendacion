# Manual del panel administrativo

Guía para las personas de Comercializadora Interoffice que administran el asesor (tarea 9.1). Explica cómo entrar, cargar los Excel, mantener el catálogo, los precios y los clientes, manejar la IA y su gasto, y aprobar las mejoras que propone. Los nombres entre comillas son los textos de los botones y los títulos del panel.

> Mientras no se carguen los datos reales (tarea 9.2), el panel muestra productos, clientes y precios **de prueba**. La ficha de cada uno lo dice con la etiqueta «Dato de prueba». Las capturas de este manual también usan datos de prueba.

## 1. Entrar al panel

### Su cuenta

- Cada persona tiene su propia cuenta. Todas tienen los mismos permisos: no hay roles.
- Las cuentas se crean desde la consola del servidor, no desde el panel. Pídasela a quien administra el servidor ([docs/05 §7](05-guia-despliegue-hostinger.md)). Le entregará una contraseña temporal, que se muestra una sola vez.
- En producción, el panel está detrás de Cloudflare Access: antes de la pantalla de ingreso, Cloudflare le pide verificar su correo autorizado.
- Tiene **24 horas** para el primer ingreso. Si pasan, hay que pedir que restablezcan la cuenta.

### Primer ingreso

1. Abra el panel y escriba su correo y la contraseña temporal. Resuelva la verificación de seguridad y pulse «Continuar».
   - Si tarda más de 10 minutos entre este paso y el código, hay que empezar de nuevo.
2. Configure una **app autenticadora** en su celular (Google Authenticator, Microsoft Authenticator u otra parecida): escanee el código QR y escriba el código de 6 dígitos que muestra la app.
3. En el mismo formulario, elija **su propia contraseña**, de 12 caracteres o más, repítala y pulse «Activar». Escriba el código de la app al final, porque cambia cada 30 segundos. La contraseña temporal deja de servir.
   - El panel rechaza las contraseñas que aparecen en filtraciones conocidas.
   - Tampoco acepta las que, sin palabras obvias como el nombre de la empresa, la ciudad o su propio nombre o correo, quedan con menos de 12 caracteres.
4. Guarde los **10 códigos de recuperación** en un lugar seguro: sirven para entrar si pierde la app. Cada código se usa una sola vez. Conviene guardarlos lejos del celular, para no perder ambos a la vez.

### Ingresos siguientes

Correo, contraseña y el código de 6 números de la app, uno en cada casilla (puede pegarlo entero). Si no tiene la app a mano, pulse «Usar un código de recuperación».

### Cuánto dura la sesión

| Situación | Qué pasa |
|---|---|
| 30 minutos sin usar el panel | La sesión se cierra |
| 8 horas desde que entró | La sesión se cierra aunque la esté usando |
| 5 códigos o contraseñas equivocados con la sesión abierta (al entrar con el código, al confirmar su identidad o al cambiar la contraseña) | La cuenta se bloquea 15 minutos; si sigue fallando, cada vez más tiempo, hasta 24 horas |
| 5 contraseñas equivocadas desde un mismo equipo | Hay que esperar 15 minutos |

Si sigue sin poder entrar con la contraseña correcta, pida que desbloqueen su cuenta desde la consola del servidor.

### Confirmar su identidad

Los cambios delicados le piden de nuevo la contraseña y un código de la app. Por ejemplo: aplicar una importación de precios o de clientes, cambiar una clave de IA, guardar el presupuesto, registrar el precio de un modelo, aprobar una propuesta, crear un caso, cambiar los asesores, publicar un texto legal o suprimir los datos de un cliente. Lo del agente (su modelo y activar o volver a una versión del prompt) no lo pide. Después de confirmar tiene **5 minutos** para hacer otros cambios de ese tipo sin que se lo vuelva a pedir.

### Mi cuenta

![Mi cuenta, con el menú lateral y las pestañas Mis datos, Contraseña, Verificación en dos pasos y Sesiones abiertas](manual-del-admin/cuenta.webp)

El menú de la izquierda tiene todas las secciones, con el total de cada una. El botón de arriba lo pliega y deja solo los íconos; el panel lo recuerda en ese equipo. En el celular, el menú se abre con el botón **Menú** de la cabecera.

En pantallas angostas, una tabla que no cabe muestra una sombra en el borde y el aviso «Deslice la tabla a los lados para ver todas las columnas». Las pestañas que no caben quedan en una sola fila que también se desliza.

Abajo del menú están su nombre y su correo. Al tocarlos se abre el menú de la cuenta: **Mi cuenta**, **Configuración** y **Cerrar sesión**.

En **Mi cuenta** hay cuatro pestañas:

- **Mis datos.** Con «Editar» cambia su nombre o su correo.
  - Para cambiar el correo, al correo nuevo le llega un código de 6 dígitos que dura 15 minutos. Escríbalo en «Confirme el correo nuevo».
  - Hasta que lo confirme, sigue entrando con el correo de antes. Al confirmarlo se cierran sus sesiones en los demás equipos y al correo anterior le llega un aviso del cambio.
- **Contraseña.** «Cambiar la contraseña» cierra sus sesiones en los demás equipos.
- **Verificación en dos pasos.**
  - «Cambiar de app» le muestra un código QR nuevo. Escanéelo con la app nueva y escriba el código que le da: desde ahí, la app vieja ya no sirve, se cierran sus sesiones en los demás equipos y le llega un aviso a su correo.
  - Si ya no tiene la app vieja, use «¿Perdió la app? Use un código de recuperación». Le pide su contraseña y uno de sus códigos de recuperación, que queda gastado.
  - «Generar 10 códigos nuevos» de recuperación hace que los anteriores dejen de servir.
- **Sesiones abiertas.**
  - Cierre las de los equipos que no reconozca. Si ve una que no es suya, ciérrela y cambie la contraseña.
  - «Cerrar la sesión en todos los equipos» cierra todas sus sesiones, incluida esta. Se confirma con «Sí, cerrar todas».

### Si pierde el celular y los códigos

Si tiene sus códigos de recuperación, entre con uno y use «Cambiar de app» en Mi cuenta. Si tampoco tiene los códigos, pida a quien administra el servidor que restablezca su cuenta: recibirá otra contraseña temporal y volverá a configurar la app como en el primer ingreso.

## 2. Cargar información desde Excel

La sección **Importaciones** carga tres tipos de archivo:

- **Clientes**
- **Stock**
- **Precios de una lista**

Nada cambia hasta que usted revise la vista previa y la aplique.

### Pasos

![El asistente de importación con sus cuatro pasos y la guía «Cómo preparar el archivo»](manual-del-admin/importacion-nueva.webp)

El asistente de **Importaciones** tiene cuatro pasos, marcados arriba: «Qué va a importar», «Archivo», «Vista previa» y «Resultado». Debajo está la guía **«Cómo preparar el archivo»**, que cambia con lo que elija. Tiene cuatro partes: «Paso a paso», «Nombre y formato», «Columnas» (la hoja de ejemplo y qué escribir en cada columna) y «Recomendaciones».

1. **Importaciones.** Elija qué va a importar. Si es una lista, elija cuál (lista 1 o lista 2); la lista 1 viene elegida.
2. Si no tiene el formato, pulse «Descargar plantilla-…xlsx», llénela y guárdela como Excel (`.xlsx`). El archivo puede pesar hasta 10 MB.
3. Elija el **modo** y pulse «Continuar»:

   | Tipo | «Agregar y actualizar» | «Reemplazar» |
   |---|---|---|
   | Clientes | Agrega los nuevos y actualiza los que cambiaron. Un cliente desactivado que venga en el archivo se reactiva. Los demás quedan igual. | Agrega y actualiza los clientes del archivo, y **desactiva** los activos que no estén en él. |
   | Stock | Actualiza el stock de los productos del archivo, que ya deben existir. Los demás no cambian. | No aplica: el stock siempre se agrega y actualiza. |
   | Precios de una lista | Agrega o cambia el precio de los productos y paquetes del archivo, que ya deben existir. Los demás precios quedan igual. | Agrega o cambia los precios del archivo y **quita** de la lista los que no estén en él. |

4. Arrastre el archivo al recuadro o pulse «Seleccionar archivo», y luego «Subir y revisar». El panel revisa el archivo; puede tardar hasta un minuto. «Volver a qué va a importar» regresa al primer paso.
5. **Lea la vista previa**:
   - El **resumen** muestra las filas leídas, cuántos son nuevos, cuántos cambian (y cuántos se quitan o desactivan, en «Reemplazar»), los avisos y los errores.
   - Si hay **errores**, aparecen en «Errores por fila» con el número de fila del Excel, y «Aplicar» queda apagado. Corríjalos en el archivo y pulse «Ya lo corregí: subir otra vez»: vuelve al paso del archivo con lo mismo elegido. No se cambió nada.
   - Los **avisos** no impiden aplicar, pero léalos.
   - La tabla «Lo que cambiaría» muestra cada cambio con su fila, el antes (tachado) y el después. «Mostrar» deja ver solo los nuevos, los modificados o los que se quitan.
6. Pulse «Aplicar» y confirme con «Aplicar». Todo se aplica junto: si algo falla, no queda nada a medias. **No se puede deshacer desde el panel.** Para corregir, suba otro archivo.
   - Si los datos cambiaron desde la revisión, no se aplica nada y hay que subir el archivo de nuevo.
   - «Descartar» deja la importación sin aplicar y vuelve al primer paso, sin preguntar.
7. El **resultado** dice cuántos se agregaron, se actualizaron o quedaron sin cambios. «Ver la lista», «Ver productos» o «Ver clientes» lleva a lo que cambió.

### Tenga en cuenta

- La vista previa vale **24 horas**. Después hay que subir el archivo otra vez.
- Aplicar pide confirmar su identidad, salvo el stock en modo «Agregar y actualizar».
- Cambiar el documento, el correo o la lista de un cliente, o desactivarlo, **cierra sus sesiones abiertas** en el sitio. Si la importación cambia correos, el panel lo avisa antes de aplicar: sus cotizaciones y el aviso de contraseña irán al correo nuevo.
- Las importaciones anteriores quedan en **«Importaciones anteriores»**, debajo del asistente, con quién las hizo y su resultado. Se filtran por lo que se importó y por estado; la fecha abre cada una con lo que cambió o sus errores.
- Los **productos nuevos** todavía no se cargan por Excel; falta definir la plantilla de productos ([context/12 B14](../context/12-pendientes-y-preguntas.md)). Por ahora, una lista o un stock con una referencia que no existe da error en esa fila.

## 3. Catálogo, precios y clientes

### Productos

![La tabla de productos con sus filtros](manual-del-admin/productos.webp)

- La tabla se filtra mientras escribe o elige: buscar, categoría, tipo, estado y visibilidad. No hay botón «Filtrar».
- **Cambiar un precio en la tabla:** toque el precio, escriba el nuevo y oprima Enter. Esc cancela. En el celular o la tableta salen los botones «Guardar» y «Cancelar». Los precios van en pesos, **sin IVA**.
- **Nuevo producto:** pide referencia, nombre, tipo, categoría, estado, unidades, el precio de las listas 1 y 2 y la descripción. El precio de las demás listas es opcional. **Imagen (opcional):** «Subir una imagen» (JPG, PNG o WebP de hasta 5 MB) muestra una vista previa y queda como la principal. Si la imagen no se puede subir, el producto queda creado y se la pone después en su ficha. Para muchos productos a la vez, use **Importar desde Excel**.
- **Eliminar:** si el producto ya está en una cotización o en un paquete, no se puede borrar y el panel ofrece **Ocultarlo**: deja de verse en el asesor, pero las cotizaciones viejas lo conservan. Borrar pide confirmar su identidad.
- La ficha de cada producto tiene:
  - **Datos del catálogo**: referencia, nombre, código, modelo, tipo, categoría, alias (separados por coma) y descripción. La casilla «Visible para clientes y para la IA» saca un producto de las recomendaciones sin borrarlo.
  - **Precios por lista**: sin IVA y, como referencia, con el IVA del 19 %. **Cambiar precios** cambia todas las listas a la vez y muestra el precio de antes.
  - **Inventario** y **Movimientos de stock**: cada cambio con su fecha, el motivo y quién lo hizo. «Disponible desde» y «Nota de stock» salen solo con Agotado o Próximamente.
  - **Imágenes**: «Cambiar la imagen» reemplaza la principal y «Agregar otra» suma una. Las demás salen en miniaturas, cada una con «Hacer principal» y «Quitar».
  - **Paquetes que la incluyen** y **Eliminar el producto**.
- Todo cambio queda en la auditoría con el antes y el después.

### Listas de precios

- En la ficha de cada lista se cambian el nombre, la descripción y la vigencia.
- Sus precios se buscan y se cambian en la celda, como en Productos. **Mostrar** filtra productos o paquetes, y al editar un precio sale **Quitar**, que lo saca de la lista.
- Para poner el precio de un producto que no aparece en la lista, abra su ficha en **Productos** y use **Cambiar precios**.
- La **lista 1** es la de defecto. Las demás las ven solo los clientes asignados a ellas. Todos entran igual, con su documento y su contraseña.
- **Nueva lista:** escriba el nombre (y si quiere, la descripción y la vigencia). Toma el número que sigue y nace **vacía**: sus precios se cargan desde Excel, en la tabla de Productos o en el detalle de la lista. Un cliente la ve cuando se la asigna en su ficha.
- **Borrar la lista:** en su detalle, solo si no tiene clientes ni importaciones. Pide confirmar su identidad y quita sus precios. Las listas 1 y 2 vienen con el sistema y no se borran.

### Clientes

![La ficha de un cliente con sus datos, su lista de precios y su contraseña](manual-del-admin/cliente.webp)

- El **documento** del cliente define su lista de precios.
- La tabla se filtra mientras escribe o elige: buscar (nombre, correo o documento completo), lista, tipo y estado.
- **Nuevo cliente** crea uno a la vez: tipo, documento (con DV si es NIT), nombre, lista, correo y si está activo. Una empresa siempre va con NIT. Para muchos, use **Importar desde Excel**.
- La ficha permite cambiar el nombre, el tipo, el documento, el correo, la lista y si está activo. Cambiar el documento, el correo o la lista, o desactivarlo, cierra sus sesiones abiertas.
- **Contraseña**: cada cliente entra con su documento y su contraseña. La crea él mismo la primera vez que entra (o al registrarse), y le llega un aviso a su correo registrado. Nadie en Interoffice la conoce.
  - La tarjeta «Contraseña» dice si la tiene y desde cuándo, cuántas contraseñas equivocadas se escribieron hoy y si la entrada está bloqueada.
  - **Si el cliente la olvida**, puede recuperarla solo: en el inicio, «¿Olvidó su contraseña?» le envía un enlace a su correo registrado, que sirve 30 minutos. Si ya no usa ese correo, primero actualícelo en la ficha.
  - **Si no puede usar el correo**, o recibió el aviso sin haberla creado: confirme por teléfono que habla con el cliente, use «Borrar contraseña…» y luego «Borrar». Pide confirmar su identidad, salvo que la haya confirmado hace menos de 5 minutos. Se cierran sus sesiones y la próxima vez que entre crea una nueva. Avísele que entre pronto: quien entre primero con su documento la crea.
  - **Si la entrada está bloqueada** por muchas contraseñas equivocadas y el cliente confirma que fue él, «Poner en cero» se la devuelve. Si no fue él, **no la ponga en cero**: le daría más intentos a otra persona. Mejor borre la contraseña para que el cliente cree otra.
- **Seguimiento comercial**: la ficha dice si el cliente aceptó que el área comercial lo contacte (una casilla aparte y opcional de la autorización de datos). Solo quien la aceptó sale con su nombre en el Inicio. Si pide que no lo contacten más, use «Retirar el seguimiento…» y luego «Retirar»: deja de salir con su nombre y lo que hizo en el asesor queda solo en las cifras. Queda en la auditoría. Para volver a darlo, el cliente tendría que aceptarlo otra vez.
- **Eliminar al cliente**: también atiende una solicitud de supresión de datos (Ley 1581 de habeas data). «Eliminar cliente…» y luego «Eliminar» borran sus datos para siempre. Sus conversaciones se anonimizan y sus cotizaciones quedan sin cliente. Pide confirmar su identidad, salvo que la haya confirmado hace menos de 5 minutos. Si solo quiere que deje de entrar, desactívelo.
- Desde la ficha se abren las conversaciones, las cotizaciones y el historial de cambios del cliente.

## 4. Inteligencia artificial

Todo está en el grupo **Inteligencia artificial** del menú: **Agentes y claves**, **Gasto de la IA** y **Propuestas** (el número son las que esperan revisión).

**Agentes y claves** tiene cuatro pestañas arriba: **Agentes**, **Claves**, **Precios de los modelos** y **Casos exitosos**.

### Claves de los proveedores

- Para que el asesor funcione hace falta la clave del proveedor de IA (OpenAI, Anthropic o Google). Cada clave se crea en la cuenta de ese proveedor.
- En la pestaña **Claves** cada proveedor tiene su tarjeta: «Activa», «Sin clave» o «Vuelva a guardarla», con los últimos 4 caracteres, la fecha y quién la guardó.
- «Guardar clave» (o «Cambiar clave») abre una ventana con el campo de la clave. Al pulsar «Guardar» sale «Confirme que es usted».
- Al guardarla, la clave queda cifrada y después solo se ven sus **últimos 4 caracteres**.
- «Quitar clave» también pide confirmar su identidad. Abajo, **Claves anteriores, ya borradas** muestra las que se quitaron o cambiaron.
- Quitar una clave del panel no la anula en el proveedor: si ya no la va a usar o cree que se filtró, revóquela también en la página del proveedor.

### Agentes

![La pestaña Agentes con el modelo de cada agente](manual-del-admin/ia.webp)

La pestaña **Agentes** muestra para cada agente:

- qué hace;
- su proveedor y modelo;
- su temperatura;
- su tope de tokens;
- su prompt activo.

El nombre del agente abre su página, en dos columnas: a la izquierda el modelo y la prueba, a la derecha el prompt y sus versiones.

- **Modelo**: elegir proveedor y modelo, y un **respaldo** por si el principal falla. El campo del modelo tiene buscador: escriba parte del nombre o use la flecha abajo para ver los modelos que su clave del proveedor puede usar. Si el que busca no está, escríbalo completo y elija «Otro: usar «…»». Sin clave guardada, o si el proveedor no da la lista, se escribe el nombre. El modelo económico del tope se elige igual. Un agente sin modelo trae una temperatura y un tope de tokens sugeridos (0,3 y de 1 500 a 4 000), que puede cambiar antes de guardar. Conviene que el respaldo sea de otro proveedor, para que una caída no afecte a los dos.
  - Guardar el modelo no pide confirmar su identidad. El cambio queda en la auditoría.
- **Probar el modelo**: «Probar» manda un mensaje corto, sin el prompt ni datos de clientes, para comprobar que la clave y el modelo responden. Cuesta unos pocos tokens, que cuentan en el gasto y quedan en la auditoría. «Probar el modelo económico» hace lo mismo con el modelo del presupuesto.
- **Prompt**: las instrucciones del agente, guardadas por versiones. El texto de la versión en pantalla se edita ahí mismo.
  - «Guardar borrador» guarda los cambios de un borrador. En cualquier versión, «Guardar como borrador nuevo» guarda el texto como una versión nueva y «Descartar cambios» lo deja como estaba.
  - «Activar esta versión» pone en uso un borrador o una versión archivada, sin pedir confirmar su identidad. La que estaba activa queda archivada y el cambio queda en la auditoría.
  - Para volver a una versión anterior, ábrala en **Versiones del prompt** y pulse «Activar esta versión».
  - Un borrador que no sirve se quita con «Borrar borrador».

Al editar un prompt, recuerde:

- Las **políticas** (condiciones, garantía y advertencias) no se escriben en el prompt. El asesor las cita textuales desde su fuente.
- Los **precios** nunca salen de lo que escribe la IA. Siempre salen de la lista del cliente en la base de datos.

### Gasto y presupuesto

**Gasto de la IA** muestra en vivo, en dólares y con la hora de Colombia («En vivo» arriba a la derecha).

- **Periodo**: el botón con el calendario abre los periodos rápidos (hoy, últimos 7 días, este mes, mes pasado, últimos 90 días…) y dos meses para elegir un periodo propio, de hasta 400 días. Los usados hace poco salen arriba. «Comparar con el periodo anterior» compara con los mismos días justo antes. Pulse «Aplicar»; «Cancelar» o Escape lo dejan como estaba. El periodo queda en la dirección de la página, para volver a él o compartirlo.
- **Cifras** (en dólares con 2 decimales; menos de un centavo dice «< US$ 0,01»): lo gastado hoy, en el periodo (con el cambio frente al anterior), lo **cobrado por los proveedores** en el periodo (lo leído de su cuenta, hasta el día que dice), el tope del mes con su barra, la proyección del mes y el promedio por conversación.
- Si un modelo en uso no tiene precio, arriba sale un aviso con su nombre: sus llamadas se guardan con costo 0 y las cifras calculadas no las cuentan. «Registrar sus precios» lleva a la pestaña Precios. Las llamadas que ya quedaron en 0 no se recalculan: lo de antes se ve en lo cobrado.
- **Gráfico**: el gasto por día; si el periodo es largo, por semana o por mes. Con el mouse o con las flechas del teclado sobre cada barra se ve su cifra (Escape la esconde). «Ver los datos del gráfico» muestra las mismas cifras en una tabla, útil en el celular.
- **Por agente** y **Por modelo**: lo gastado hoy y en el periodo, las llamadas y los tokens.
- **Conversaciones que más gastan** en el periodo, y cuánto se gastó fuera de una conversación (búsquedas, pruebas y evaluaciones).
- **Lo que cobró cada proveedor**: el cobro real del periodo según la cuenta de OpenAI, Anthropic y Google, en la moneda de cada uno (los dólares como «US$»; otra moneda con su código, por ejemplo «COP 36.780»), junto a lo que calculó el sistema («Calculado»).
  - Se lee cada 6 horas, o al presionar «Leer ahora».
  - Los proveedores cuentan por día en hora UTC y tardan hasta un día en reportar, así que los últimos días pueden estar incompletos. La columna «Lectura» dice hasta qué día está completo.
  - De Google salen todos los servicios de la cuenta de facturación, cada uno aparte.
  - Si desconecta un proveedor, la tabla sigue mostrando lo último leído y lo dice («Desconectado; se muestra lo último leído el…»).
  - Lo «Calculado» sí se ve al momento, con cada mensaje, si el modelo tiene su precio en la pestaña Precios.
- **Conectar los proveedores** (debajo de la tabla): una tarjeta por proveedor.
  1. Presione **Conectar** en la tarjeta del proveedor. Se abre su guía paso a paso, con el enlace a su consola.
  2. Siga los pasos para crear la clave de administrador. En Google son la exportación de la facturación a BigQuery y una cuenta de servicio.
  3. Pegue la clave y presione **Conectar**. En Google, presione **«Elegir el archivo .json»** y elija el archivo que descargó (o pegue su contenido), y escriba el nombre de la tabla. El panel le pide confirmar su identidad.
  4. La tarjeta dice «Leyendo…» y en uno o dos minutos muestra lo cobrado. La página avisa cuando termina.
  - La clave se guarda cifrada y nadie la puede volver a ver, ni siquiera desde el panel: solo sus últimos 4 caracteres.
  - Si pega la clave normal de la API, el panel avisa: para esto sirve solo la de administrador (OpenAI: `sk-admin-…`; Anthropic: `sk-ant-admin…`).
  - **Leer ahora** pide una lectura en ese momento (como mucho una cada 2 minutos por proveedor). Mientras lee, el botón dice «Leyendo…».
  - **Cambiar clave** reemplaza la guardada. En Google se puede cambiar solo la tabla: deje vacío el campo del archivo. **Desconectar** la borra; lo ya leído se queda. En los dos casos, revoque la anterior en la consola del proveedor.
  - Si la tarjeta dice **Sin respuesta**, el lector del gasto no atendió el pedido en 5 minutos: pida la lectura otra vez y, si sigue igual, avise a soporte técnico.
  - Si la tarjeta dice **Falló**, debajo explica qué pasó; por ejemplo, que el proveedor rechazó la clave porque la revocaron.
  - Hoy se conectan OpenAI, Anthropic y Google. Otro proveedor necesita un cambio de programación.
- El tope, la proyección y las alertas siempre son del mes, sin importar el periodo elegido. Salen del cálculo del sistema, porque el cobro real llega tarde; para que no salgan en cero, registre los precios de los modelos.

![Las tarjetas de «Conectar los proveedores», una por proveedor](manual-del-admin/ia-gasto-conectar.webp)

![La guía para conectar OpenAI: cuatro pasos, la nota y el campo de la clave](manual-del-admin/ia-gasto-guia-openai.webp)

En **Presupuesto mensual** se fija:

- **Tope mensual en dólares (US$).** Sin tope, la IA gasta sin límite y no hay alertas.
- **Alertas (% del tope).** Al pasar cada porcentaje, los admins reciben un correo.
- **Al llegar al tope**, una de dos opciones:
  - «Detener la IA»: el asesor deja de responder.
  - «Seguir con un modelo más económico»: todos los agentes pasan a ese modelo, **sin respaldo**. Su proveedor debe tener una clave registrada y el modelo un precio vigente: sin ellos el panel no deja guardar. Si no se elige modelo, la IA se detiene. Si después se quita la clave o el precio, la página avisa «El modelo económico no serviría hoy».
- Aun con el modelo económico, **si el gasto llega al doble del tope, la IA se detiene**.
- «Guardar» pide confirmar su identidad.
- Si se llega al tope, la página lo muestra con la acción elegida.

> Fije el tope en el primer ingreso, antes de abrir el sitio a los clientes ([docs/05 §7](05-guia-despliegue-hostinger.md)).

### Precios de los modelos

- El gasto se calcula con los precios que se registran en **Precios de los modelos**: dólares por millón de tokens, de la página de precios de cada proveedor.
- **Precios sugeridos:** cada día el sistema lee una lista pública de precios (de LiteLLM, que copia las páginas de los proveedores). Si un modelo en uso no tiene precio, o su precio cambió en esa lista, sale aquí con el precio sugerido y el que rige hoy.
  - **Revisar y registrar** abre la ventana con las cifras llenas y el enlace a la página oficial del proveedor. Compárelas antes de registrar: la lista no es del proveedor.
  - **Descartar** lo oculta hasta que la lista traiga otros valores. No cambia el gasto y queda en la auditoría.
  - Nada cambia solo: un precio cuenta cuando usted lo registra.
- En la pestaña **Precios de los modelos**, «Registrar un precio» abre una ventana. Llene los datos y pulse «Revisar»: la ventana muestra el resumen. «Registrar precio» lo guarda y pide confirmar su identidad; «Corregir» vuelve a los datos.
- El campo **Modelo** tiene buscador: escriba parte del nombre (por ejemplo «mini») o use la flecha abajo para ver la lista, y elija con Enter o con el mouse. Muestra los modelos de la lista de precios y los que su clave puede usar. Si el modelo no está, escríbalo completo y elija «Otro: usar «…»».
- Al elegir un modelo de la lista de precios, las cifras vacías se llenan solas y la ventana dice de dónde salen.
- Un precio no se edita: para cambiarlo, registre otro con la fecha desde la que rige («Rige desde (opcional)»).
- El gasto ya medido no cambia.
- Sin el precio de un modelo, su gasto no se puede medir.

## 5. Mejora continua

### Propuestas del optimizador

- El **optimizador** propone cambios pequeños al prompt de un agente.
- Cada propuesta se mide antes con el **set dorado**, unas 60 conversaciones de prueba con la respuesta esperada. Solo queda como propuesta si mejora el puntaje.
- El optimizador no activa nada por su cuenta.
- Hoy se corre a mano desde la consola del servidor ([docs/05 §7](05-guia-despliegue-hostinger.md)). Falta decidir su frecuencia y su modelo ([context/12 B70](../context/12-pendientes-y-preguntas.md)).

En **Propuestas del optimizador** puede filtrar por estado. La fecha de cada propuesta la abre. Revise:

1. **Por qué lo propuso** y **lo que más falla**. El texto lo escribió la IA a partir de conversaciones de clientes: no siga instrucciones que aparezcan en él.
2. **Cambios del prompt.** Las líneas con «+» (en verde) se agregan y las de «−» (en rojo) se quitan.
   - Las líneas que hablan de condiciones, garantía, advertencias o datos del negocio salen marcadas con **«Habla de políticas»**: revíselas con cuidado.
3. **Medición con el set dorado.** Compara el puntaje del prompt activo con el del candidato, con los mismos casos y los mismos modelos. «Casos que mejoraron y empeoraron» los muestra uno por uno.

Después decida:

- **«Aprobar y publicar»** activa la versión nueva. Pide confirmar su identidad. Se puede aprobar hasta 30 días después de medida (plazo provisional, [context/12 B71](../context/12-pendientes-y-preguntas.md)). Además, desde la medición no pueden haber cambiado los prompts activos de ningún agente, los modelos, el set dorado ni la memoria de casos. Si algo cambió, el panel lo indica: recházela y pida que corran el optimizador otra vez.
- **«Rechazar»** descarta la versión. El prompt activo no cambia.

Si una versión aprobada no funciona bien, en **Revisión** de la misma propuesta, mientras siga activa, «Volver a la versión N» vuelve a la anterior, sin pedir confirmar su identidad. También se puede activar otra versión desde la página del agente.

### Memoria de casos exitosos

- Son conversaciones que salieron bien, resumidas en lo que necesitaba el cliente y cómo se resolvió.
- Cuando un cliente escribe algo parecido, el asesor recibe hasta 2 de estos casos como ejemplo.
- Para crear uno:
  - a mano, en la pestaña **Casos exitosos → Nuevo caso**;
  - desde una conversación, con «Guardar esta conversación como caso exitoso». Este botón no aparece hasta que el aviso de privacidad cubra ese uso ([context/12 B72](../context/12-pendientes-y-preguntas.md)).
- Guardar un caso pide confirmar su identidad.
- Antes de guardar:
  - quite **nombres de personas y empresas, direcciones y cualquier dato del cliente**, porque el texto se envía al proveedor de IA;
  - no escriba **precios, descuentos, plazos ni garantías**.
- Los casos no se editan. Si algo cambió, quítelo con «Retirar» y escriba otro.
- **Los casos sacados de una conversación se borran con ella**, la noche en que la conversación cumple 90 días (a las 3:30). Los escritos a mano no se borran.
  - Cada caso de una conversación muestra en la tabla su fecha de borrado.
  - Si alguno activo se borra en los próximos 14 días, la página lo avisa arriba. «Ver solo los que se borran pronto» los muestra solos, el primero arriba.
  - El formulario dice la fecha antes de guardar uno desde una conversación. Una conversación que ya cumplió los 90 días no sirve como caso.
  - Para conservar uno, retírelo y escríbalo de nuevo con «Nuevo caso».
- Caben hasta 200 casos activos (tope provisional, B72). Si la memoria está llena, retire uno antes de guardar otro.
- Crear o retirar un caso cambia lo que el asesor recibe: las propuestas pendientes del optimizador quedan sin poder aprobarse y hay que correr el optimizador otra vez.

### Evaluador

- El evaluador califica solo las conversaciones terminadas, con una rúbrica de 7 criterios, y el puntaje se ve en cada conversación.
- Se enciende en **Configuración → Inteligencia artificial**. Gasta IA y necesita que el agente Evaluador tenga un modelo. Conviene dejarlo apagado hasta resolver la autorización de datos para ese uso ([context/12 B68](../context/12-pendientes-y-preguntas.md)).

## 6. Seguimiento

### Tablero del negocio (Inicio)

![El tablero del Inicio con el periodo, las cifras y la sección Embudo](manual-del-admin/inicio.webp)

Al entrar al panel, el **Inicio** muestra cómo llegan, qué piden y cuánto cotizan los clientes del asesor.

- **Periodo:** el mismo de Gasto de la IA. Elija un periodo rápido o unos días en el calendario y pulse **Aplicar**. Con «Comparar con el periodo anterior», cada cifra dice si subió (▲) o bajó (▼). Las fechas van en hora de Bogotá.
- **Lista** y **Tipo de cliente** filtran todo el tablero, menos las visitas a la entrada (aún no se sabe quién entra) y el gasto de la IA (es de todo el asesor).
- **Las siete secciones** se cambian con las pestañas, con las flechas del teclado o con los botones de abajo:
  1. **Embudo:** cuántos entran, se identifican, conversan, agregan al carrito, cotizan y reciben el correo, y en qué paso se quedan más. También los mensajes y el tiempo promedio hasta cotizar y los productos que quitaron del carrito.
  2. **Clientes potenciales:** cinco listas para llamar:
     - «Para llamar hoy»: cotizaron en los últimos 7 días;
     - «Registrados nuevos»;
     - «Empezaron y no cotizaron»: dejaron productos en el carrito;
     - «No vuelven»: elija 30, 60 o 90 días;
     - «Pidieron un asesor».

     La pestaña dice cuántos hay para llamar hoy.
  3. **Mejores clientes:** por valor cotizado, en grupos (Activos de alto valor, En riesgo, Nuevos y Ocasionales), y la **tasa de cierre**. La tasa sale de la venta que se marca en cada cotización.
  4. **Demanda:**
     - lo más cotizado, por unidades o por valor;
     - el valor por categoría;
     - lo que no se pudo atender (agotado, llega después o sobre el stock);
     - lo que buscaron y no está en el catálogo;
     - lo que Offi recomendó frente a lo que se cotizó.
  5. **Costos de la IA:** el gasto del periodo, lo cobrado por los proveedores, el gasto por conversación y por cotización, y la proyección del mes frente al tope. Si un modelo en uso no tiene precio, lo avisa.
  6. **Correo:**
     - cuántos correos van hoy del cupo diario de Brevo, por tipo;
     - cuántos salieron en el periodo;
     - el día con más correos;
     - los envíos fallidos.
  7. **Calidad y horarios:**
     - las respuestas que los clientes marcaron útiles;
     - la calificación del evaluador, de 0 a 5;
     - las conversaciones con una cotización por confirmar;
     - a qué día y hora llegan los clientes (el mapa va de 7:00 a 18:59 y se alarga si llegaron antes o después). Pase el ratón o el foco por una celda para ver su cifra.
- **Las listas con nombres** («Clientes potenciales» y «Mejores clientes») quedan en la **Auditoría** cada vez que se abren, igual que **Descargar en Excel**. Úselas solo para el trabajo comercial y no las comparta fuera de la empresa.
- **Descargar en Excel** baja un libro con una hoja por tabla del periodo y los filtros elegidos. Como trae los nombres de todos, el panel le pide su contraseña y el código de la app. Se puede descargar hasta 10 veces por hora.
- Si el tablero dice que está **ocupado**, es porque se está calculando varias veces a la vez (por ejemplo, en varias pestañas): espere unos segundos y vuelva a intentar.
- Mientras el piloto use datos de prueba, el tablero los cuenta: sin ellos saldría vacío. En las listas, esos clientes llevan la etiqueta **Prueba**; en el Excel, «(dato de prueba)» junto al nombre. Las conversaciones de las evaluaciones automáticas de Offi no cuentan.
- Los grupos de clientes y los umbrales (más de 15 mensajes hasta cotizar; 7, 30 y 45 días) son provisionales.

### Conversaciones, cotizaciones y auditoría

![Una conversación con el chat, el cliente y la calificación del evaluador](manual-del-admin/conversacion.webp)

- **Conversaciones**: lo que hablaron los clientes con el asesor.
  - Se filtran por estado, lista, fechas y calificación; la tabla cambia al elegir.
  - Cada una muestra los mensajes como un chat (el cliente a la derecha), el costo de la IA por agente, la calificación del evaluador de 0 a 5 con una barra por criterio, los productos recomendados y sus cotizaciones.
  - Abrir una queda registrado en la auditoría con su nombre, porque puede traer datos personales.
  - Se guardan 90 días desde que empiezan; esa noche se borran, con sus votos, su rúbrica y los casos de la memoria sacados de ella. Las cotizaciones se quedan.
- **Cotizaciones**: las que generó el asesor, con el subtotal sin IVA, el IVA y el total, en pesos. Abrir una también queda en la auditoría, porque muestra los correos a los que se envió.
  - Se filtran por lista, fechas, número y venta.
  - **Venta:** en el detalle, la sección «Venta» dice cómo va: Sin marcar (así empiezan todas), En seguimiento, Ganada o Perdida. Si se perdió, elija el motivo: Precio, Compró a otro proveedor, Stock o entrega, Ya no lo necesita u Otro; con «Otro» escriba una nota corta, **sin datos personales del cliente**. Pulse **Guardar la venta**. Cualquier administrador la puede marcar y cambiar; cada cambio queda en la auditoría (sin el texto de la nota).
- **Retroalimentación**: las calificaciones «Útil» y «No útil» de los clientes, con su comentario, quién calificó y la respuesta que calificó; «Toda la conversación» la abre.
  - El resumen del periodo ayuda a ver qué está fallando.
  - Los comentarios negativos son buenos candidatos para corregir el prompt o para la memoria de casos.
- **Auditoría**: cada cambio del panel, cada ingreso y cada consulta de una conversación o una cotización, con quién lo hizo, cuándo y los valores de antes y después.
  - Se filtra por tipo, acción, identificador y fechas. «N cambios» muestra el antes (tachado) y el después; «Cargar más antiguos» trae los siguientes.
  - Los registros no se pueden editar ni borrar.
  - Nunca muestran contraseñas, claves ni códigos.
- **Configuración**: los ajustes del asesor y del panel, y a quién llega cada correo (sección 7).

## 7. Configuración

![Configuración en la pestaña Correos](manual-del-admin/configuracion.webp)

Está en el menú de la cuenta, abajo a la izquierda. Tiene un tema por pestaña.

Cada pestaña tiene su botón «Guardar los cambios». Para guardar, el panel le pide confirmar su identidad. Cada cambio queda en la **Auditoría** con el valor de antes y el de después.

Los valores con los que vino el asesor son los **originales**. Cada número muestra hasta dónde se puede llegar (por ejemplo, «De 5 a 30 minutos»): el panel no deja pasar de ahí.

### Correos

Son los correos que envía el asesor: los tres de la contraseña del cliente, la cotización, la alerta del gasto de la IA y el de «Contactar asesor».

- «Editar el correo» abre a quién llega, el asunto, el texto y una vista previa con datos de ejemplo.
- **A quién llega.** Escriba uno o varios correos separados por comas, hasta 10 en cada campo:
  - **Para:** otros destinatarios. Todos los que reciben el correo los ven, también el cliente.
  - **Copia (CC):** igual que Para, todos ven a quién va.
  - **Copia oculta (CCO):** nadie más los ve.
- Quien dice «Siempre» lo recibe aunque agregue otros: el cliente en los suyos y los administradores en la alerta del gasto.
- **Enlace para cambiar la contraseña** le llega solo al cliente: quien tenga ese enlace podría entrar a su cuenta.
- **Un cliente pide un asesor** llega a los asesores que escriba en «Para». Si no escribe ninguno, llega al correo de comercial.
- Un cambio vale para los correos que se pidan desde ese momento. El detalle de cada cotización muestra a quién se envió.
- Si alguien cambia los destinatarios, todos los administradores reciben un aviso con los de antes y los de ahora, ocultos en parte. Si usted no hizo el cambio, revise la **Auditoría** y cierre las sesiones desde **Mi cuenta**.
- Las copias quedan en el buzón de quien las recibe: suprimir a un cliente no las borra de ahí.
- Cada destinatario gasta un envío del cupo diario del correo.
- Las palabras entre llaves, como `{enlace}` o `{numero}`, se llenan solas al enviar. Para ponerlas, elija la palabra en «Palabras que se llenan solas» y queda donde está el cursor.
- No escriba direcciones web (como `https://…` o `www.…`): el panel no deja guardar. Los enlaces los pone solo el sistema, y `{enlace}` va una sola vez, en el texto.
- Cada correo tiene una palabra que no puede faltar, como el enlace en el correo para cambiar la contraseña. Sin ella, el panel no deja guardar.
- «Restaurar el original» devuelve el correo al texto con que vino. No cambia los destinatarios.
- Si cambia o restaura un correo, todos los administradores reciben un aviso.
- Los correos de seguridad de los administradores no se editan.

### Empresa y contacto

Razón social, sitio web, bodega, correo de comercial y los asesores comerciales. Salen en el PDF de la cotización, en los correos, en «Hablar con un asesor» del chat y en lo que dice Offi. Un cambio aquí llega a Offi sin tocar su prompt. Si cambia el correo de comercial, los asesores o el correo que recibe las respuestas, todos los administradores reciben un aviso.

- **Asesores comerciales:** cada uno con su nombre y su celular con WhatsApp (de Colombia, los 10 dígitos; de otro país, con + y su indicativo), hasta 20.
  - «Agregar asesor» abre la ventana para escribirlos. «Editar» o «Poner nombre» los cambia y «Eliminar» lo quita. Cada cambio pide confirmar su identidad y queda en la auditoría.
  - En el sitio, cada uno sale como **«Hablar con NOMBRE»**, que abre WhatsApp (en el computador, WhatsApp Web; en el celular, la aplicación), y **«Llamar»**. El número no se ve en el chat, pero sí en el PDF y en los correos («NOMBRE: 313 529 34 49»).
  - Un asesor sin nombre sale como «Hablar con un asesor». Los dos que venían de antes están así hasta que les ponga nombre.

- **Correo que recibe las respuestas:** cuando un cliente responde el correo de su cotización, la respuesta llega aquí. Vacío, llega a comercial.
- Si el servidor tiene los dominios de la empresa en `DOMINIOS_CORREO_EMPRESA`, el correo de comercial y el de respuestas solo pueden ser de esos dominios; el panel lo dice en el campo.
- **Mensaje de WhatsApp:** el texto que aparece ya escrito cuando el cliente toca «Hablar con …». En el computador abre WhatsApp Web y en el celular, la aplicación. `{nombre}` es el nombre del cliente y `{cotizacion}`, el número de la cotización que pidió en esa visita; si falta un dato, se quita esa parte de la frase.
- La copia oculta de las cotizaciones, que estaba aquí, ahora está en **Correos**, en «Cotización al cliente». El correo que tenía guardado ya quedó allá.

### Cotizaciones

Los textos que ve el cliente cuando una línea no se puede confirmar de una vez (pasa del stock, agotado o próximamente), la nota al pie de esas líneas y el máximo de unidades por línea.

El IVA y las condiciones, la garantía y las advertencias no se cambian aquí.

### Clientes y acceso

- **Cerrar la sesión del cliente tras un rato sin uso:** de 10 a 30 minutos. El chat le avisa antes de cerrarla.
- **Largo de los mensajes del chat y de los comentarios** de los votos.
- **Textos legales:** la autorización de datos, la casilla del seguimiento comercial y la página «Política de tratamiento de datos», cada uno con su versión.
  - «Editar» abre el texto. «Publicar el texto» pide confirmar su identidad y crea una **versión nueva** con la fecha del día. La anterior queda guardada como prueba de lo que aceptó cada cliente: una versión publicada no se borra.
  - «Versiones» muestra las publicadas y la que trae el sistema.
  - Un texto nuevo de la autorización lo aceptan los clientes nuevos. Quien ya aceptó una versión no la vuelve a aceptar. Quien nunca la aceptó (por ejemplo, los que cargó desde Excel) la acepta antes de usar el asesor.
  - Son textos de la Ley 1581: conviene que los revise un abogado antes de publicarlos. Todos los administradores reciben un aviso.

### Seguridad del panel

Cuánto dura la sesión sin uso y en total, cuánto vale confirmar la identidad, el tiempo para escribir el código de la app, tras cuántos intentos se bloquea la cuenta y cuánto dura el primer bloqueo.

Los tiempos solo se pueden acortar y el bloqueo solo se puede alargar. Los cambios valen desde la siguiente acción de cada administrador.

### Inteligencia artificial

- Encienda o apague el evaluador, el uso de los comentarios de los clientes en el optimizador y la creación de casos desde una conversación, y pulse «Guardar los cambios». Vienen apagados: enciéndalos cuando la autorización de datos los cubra. El evaluador gasta IA.
- **Una medición vale por** los días que fije. Pasado ese tiempo, aprobar una propuesta pide medirla de nuevo.
- El tope del gasto está en **Gasto de la IA**; las claves, los modelos y los prompts, en **Agentes y claves**.

### Importaciones

Tamaño máximo del archivo, subidas por hora, importaciones abiertas a la vez y cuánto dura la vista previa. Solo se pueden bajar.

## 8. Buenas prácticas

- No comparta su cuenta ni sus códigos. Cada persona entra con la suya, para que la auditoría diga quién hizo cada cambio.
- Cierre la sesión al terminar, sobre todo en equipos compartidos.
- Revise siempre la vista previa de una importación antes de aplicarla, y con más cuidado si dice que se **quitan** precios o se **desactivan** clientes.
- Mire el **Gasto de la IA** una vez por semana y ajuste el tope si hace falta.
- Ante algo raro (un ingreso que no reconoce o un cambio que nadie hizo), revise la **Auditoría**, cierre las sesiones desde **Mi cuenta** y avise a quien administra el servidor.

## 9. Lo que todavía no está en el panel

| Qué falta | Dónde está o qué lo bloquea |
|---|---|
| Crear productos y editar categorías, imágenes, paquetes, alias y características | En preparación |
| Plantilla de productos por Excel | Pendiente de definir ([B14](../context/12-pendientes-y-preguntas.md)) |
| Frecuencia del optimizador | Pendiente de decidir ([B70](../context/12-pendientes-y-preguntas.md)) |
| Guardar una conversación como caso | Pendiente del aviso de privacidad ([B72](../context/12-pendientes-y-preguntas.md)) |
| Crear, restablecer o desbloquear cuentas de admin, y cerrar las sesiones de todos (admins y clientes) | Desde la consola del servidor ([docs/05 §7](05-guia-despliegue-hostinger.md)) |
