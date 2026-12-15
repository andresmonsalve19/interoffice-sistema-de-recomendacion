# ADR-009: Importación masiva por Excel: un job por paso, vista previa con huella y proceso propio
- **Estado:** Aceptada
- **Fecha:** 2026-12-11
- **Relacionado:** [ADR-004](004-importacion-de-excel.md), [ADR-007](007-autorizacion-del-admin.md), [ADR-008](008-crud-del-admin-e-imagenes.md), [docs/03 §9 y §14](../03-seguridad.md), [context/12 A20, A21, B20, B26, B28–B31](../../context/12-pendientes-y-preguntas.md)

## Contexto
La tarea 3.5 sigue este flujo: subir el Excel, ver una vista previa con la simulación de los cambios, aplicar (upsert o reemplazo) y recibir un reporte. Todo corre como job de pg-boss y un archivo de 5.000 filas no debe bloquear la API. Los lectores estrictos y aislados ya existen (ADR-004). Faltaba decidir dónde corre cada paso, cómo garantizar que lo aplicado sea lo que el admin vio, qué hace cada tipo de archivo y cómo se protege el archivo, que trae datos personales.

## Decisión
1. **La API no lee el Excel.**
   - Recibe el archivo como cuerpo crudo (`Content-Type` de .xlsx, máx. 10 MB, solo en su ruta), como las imágenes (ADR-008).
   - Antes de leer un byte valida la sesión, el origen y el token CSRF.
   - Revisa la firma ZIP, lo guarda con un nombre aleatorio en `IMPORTACIONES_DIR`, crea el `ImportJob` y encola `importacion.analizar`.
   - Responde 202.
2. **Un proceso propio para las importaciones** (ADR-004 §4).
   - Es un contenedor `worker-importaciones` que corre `dist/importaciones.js`, con límite de memoria, sin salida a internet y aparte de la cola de correos y OTP.
   - Atiende **un job a la vez entre sus tres colas** (analizar, aplicar y limpiar), con una fila en memoria: dos aplicaciones nunca se pisan y un análisis no compite con una aplicación. Por eso corre **una sola réplica**; si un día hacen falta más, la fila tendría que pasar a la BD.
   - Al arrancar marca `FALLIDA` los análisis que quedaron en `VALIDANDO` (el proceso se cayó a mitad de uno). Las aplicaciones que quedaron en `APLICANDO` las cierra la limpieza: su transacción ya se deshizo o ya terminó, y la limpieza lo distingue por el tiempo.
   - Los análisis usan solo los lectores aislados (hilo con tope de tiempo y memoria).
   - pg-boss no reintenta: un error de formato no mejora al repetirlo. El vencimiento de pg-boss (20 minutos) cubre lo más que tarda un job contando la espera en la fila.
3. **Simulación con huella.**
   - El análisis lee el archivo, lo cruza con la BD y arma el **plan**: la lista de operaciones, en un orden fijo. Guarda en `ImportJob.preview` el resumen, los cambios y el SHA-256 del plan.
   - Al aplicar, el worker vuelve a leer el archivo, comprueba su SHA-256 y, dentro de la transacción y con las filas bloqueadas, rearma el plan.
   - Si la huella no coincide (alguien cambió los datos entre la vista previa y la aplicación), no aplica nada y pide simular otra vez: **se aplica exactamente lo que el admin vio**.
4. **Estados.**
   - `PENDIENTE` → `VALIDANDO` → `VISTA_PREVIA` → `APLICANDO` → `COMPLETADA`.
   - Si el archivo no se puede leer, o falla la aplicación, el estado es `FALLIDA`. El admin puede cancelar antes de aplicar (`CANCELADA`).
   - Con errores por fila el job queda en `VISTA_PREVIA` con sus errores y no se puede aplicar.
   - El modo (`UPSERT` o `REEMPLAZO`) se elige al subir, porque la simulación debe mostrar lo que el reemplazo quitaría. `SIMULACION` queda en el enum sin uso: toda importación se simula.
   - Los cambios de estado se hacen con una condición sobre el estado anterior: cancelar y terminar un análisis a la vez no se pisan.
5. **Qué hace cada tipo.**
   - **Clientes.**
     - Se identifican por tipo y número de documento.
     - Upsert crea los nuevos (`origen: IMPORTACION`) y actualiza los demás, incluido reactivarlos.
     - Reemplazo además **desactiva** (no suprime) los activos que no vienen en el archivo (B29).
     - Cambiar la lista o el correo, o desactivar, cierra las sesiones del cliente, como en el CRUD. El documento no cambia: es la llave con la que se identifica la fila.
     - Un cambio de correo se muestra enmascarado en la vista previa, se cuenta aparte en el resumen y queda en la auditoría como `correoCambiado` (sin el correo).
   - **Stock.**
     - Solo upsert: un producto que no viene no se toca (B20).
     - Cada cambio de cantidad deja un `StockMovement` con el job.
   - **Lista de precios.**
     - El admin elige la lista (A21).
     - Cada fila debe corresponder a un producto que ya existe (código y referencia), y cada paquete del archivo a un paquete del catálogo **con exactamente esos productos**. Como se busca por los productos y no por la clave de códigos, los códigos repetidos (B26) no confunden la importación.
     - No crea productos ni paquetes y no cambia el catálogo; solo precios (B28).
     - Reemplazo además quita los precios de esa lista que no vienen en el archivo.
   - **Productos:** se rechaza hasta definir la plantilla (B14).
6. **Seguridad.**
   - Aplicar pide reautenticación (docs/03 §2), salvo el stock en modo upsert: tocar clientes o precios es una operación sensible aunque no quite nada (B31).
   - La aprobación se audita (`importacion.aprobada`, con el admin y la IP). La cola solo lleva el id del job y el worker toma de esa auditoría quién aprobó: el mensaje de la cola no decide el autor. Si encolar falla, el job vuelve a la vista previa con su fecha original (no gana vigencia) y se audita `importacion.aprobacion_revertida`.
   - Los cambios de estado que hace el sistema (fallida, vencida, interrumpida) también se auditan, sin actor.
   - Cada admin tiene a lo sumo 3 importaciones sin terminar y sube a lo sumo 20 archivos por hora; la API tiene a lo sumo 20 sin terminar. Una vista previa con errores no cuenta: no se puede aplicar y su archivo ya se borró. El tope se revisa antes de escribir el archivo y otra vez dentro de la transacción.
   - La vista previa de clientes guarda el documento y el correo **enmascarados**, nunca el nombre. La auditoría guarda una fila por cambio, con la lista permitida (sin datos personales), más una de la importación con los conteos.
   - El archivo se borra al terminar, al fallar, al cancelar, al vencer (24 horas sin aplicar) o cuando la vista previa trae errores, y nunca se vuelve a servir. Queda su SHA-256.
   - Los textos del archivo pasan la misma regla de caracteres invisibles que la API (`tieneInvisibles` de `@interoffice/shared`) y los mismos topes de precio y stock.
7. **Auditoría compartida.** La lista permitida (`cambios.ts`) pasa a `@interoffice/db/auditoria`, porque ahora escriben la API y el worker.

## Alternativas consideradas
- **Analizar en la API**: el análisis usa CPU y memoria en el mismo proceso que atiende el login y el chat. Un archivo hostil podría tumbar la API.
- **Guardar las filas leídas y aplicar desde ahí**: evita leer otra vez, pero deja en la BD una copia de los datos personales del archivo, y sin la huella del plan no se sabe si la BD cambió.
- **Aplicar sin comparar con la simulación**: más simple, pero el admin aprobaría una cosa y se aplicaría otra.
- **Que la lista cree productos y paquetes**: el catálogo tiene datos que el Excel no trae (categoría, tipo, atributos, B14). Crear con valores inventados viola la regla de no inventar.

## Consecuencias
- El despliegue suma un contenedor (`worker-importaciones`) y un volumen compartido con la API para los archivos subidos.
- Una vista previa vence: si la BD cambió, el admin vuelve a subir el archivo.
- La API depende de pg-boss para encolar. Si la cola no responde, la subida falla con 503 y no queda nada a medias.
- El worker de importaciones no escala horizontalmente sin mover la fila a la BD.
- Las decisiones B28 a B31 están adoptadas, pero el usuario debe confirmarlas.
