# ADR-008: CRUD del admin: borrar, desactivar o suprimir, e imágenes en un volumen local
- **Estado:** Aceptada
- **Fecha:** 2026-12-11
- **Relacionado:** [docs/03 §13](../03-seguridad.md), [ADR-007](007-autorizacion-del-admin.md), [context/12 B21–B26](../../context/12-pendientes-y-preguntas.md), [docs/02 §4](../02-arquitectura.md)

## Contexto
La tarea 3.4 abre el CRUD del catálogo, las listas, los clientes y el stock. Había que decidir qué significa "eliminar" en cada entidad sin romper cotizaciones ni la auditoría, cómo cumplir el derecho de supresión de la Ley 1581, dónde guardar las imágenes de los productos y cómo probar todo de punta a punta contra PostgreSQL sin dejar filas en una tabla de solo inserción (`AuditLog`). El usuario decidió B21 a B25 de context/12; B26 queda abierta.

## Decisión
1. **Productos:** "eliminar" es desactivar (`activo: false`, reversible). Borrar de verdad pide reautenticación y solo se permite si el producto no está en un paquete ni en una cotización (B21).
2. **Clientes:** desactivar (su documento deja de dar su lista) o **suprimir** con reautenticación: se borran sus datos, sus códigos y sus sesiones, y se vacían los destinatarios de sus cotizaciones, que quedan sin cliente (B22): todos, porque el correo pudo cambiar después de enviarlas.
3. **Listas:** borrar pide reautenticación (docs/03 §2) y no se permite con la de defecto, con clientes asignados ni con importaciones en el historial. Una lista nueva siempre exige OTP; cuál es la de defecto no se cambia desde el admin. El número no cambia.
4. **Paquetes:** CRUD completo (B23); borrar pide reautenticación porque se lleva sus precios en todas las listas. La clave sale de los códigos de sus productos, como en la importación, así que un producto sin código, o con un código repetido en el catálogo (B26), no entra a un paquete. Si cambia el código de un producto, se recalcula la clave de sus paquetes, y otro producto no puede tomar el código de uno que está en un paquete. Para no bloquearse entre sí, los cambios bloquean siempre los productos antes que los paquetes. Si cambian los productos de un paquete (no solo su orden), sus precios se quitan en todas las listas (B25).
5. **Stock:** solo por su propia ruta, que bloquea la fila y deja un `StockMovement` con la diferencia y un motivo opcional ("ajuste manual", B24).
6. **Imágenes en un volumen local** (`IMAGENES_DIR`, `/data/uploads/imagenes` en Docker), no en S3 ni R2: JPG, PNG o WebP de hasta 5 MB como cuerpo de la solicitud (sin multipart), solo en su ruta; firma por *magic bytes*, tope de píxeles y recodificación a WebP con sharp (≤ 1600 px, sin metadatos), con nombre aleatorio.
7. **Auditoría** con lista permitida por entidad (ADR-007). La de `Client` no guarda nombre, documento, DV ni correo; la de `ProductBundle` guarda los ids de sus productos; la de `Product` guarda los alias y los atributos como texto, porque llegan a la IA. Los precios que se van por un borrado o un cambio de paquete quedan cada uno como `precio.quitado`.
8. **Pruebas de punta a punta**: la app completa corre dentro de una transacción que se deshace al final, y sus `$transaction` se vuelven SAVEPOINT. Así se prueba HTTP → guardia → SQL real con el rol de la aplicación sin dejar nada. Todo corre en una sola conexión: estas pruebas no ven carreras entre transacciones, y las solicitudes de una prueba van una tras otra.
9. **Valores técnicos** (no son datos del negocio; se pueden ajustar y quedan por validar en context/12 B27): hasta 12 imágenes por producto, "alta del producto" como motivo del movimiento de stock inicial, 4 imágenes leyéndose a la vez y 60 s para recibir una solicitud.

## Alternativas consideradas
- **Borrado lógico en todo** (`deletedAt`): cada consulta tendría que filtrarlo, y la Ley 1581 exige poder borrar los datos de un cliente de verdad.
- **Borrar en cascada siempre**: un producto o paquete borrado dejaría paquetes incompletos; para los clientes, la supresión es la cascada correcta y por eso pide reautenticación.
- **S3 o Cloudflare R2**: una cuenta y un secreto más para cientos de fotos. El volumen cabe en el VPS y en el backup; migrar a R2 después es copiar archivos (docs/02 §2).
- **multipart/form-data**: otro parser y más superficie para un solo archivo. El cuerpo crudo con un `Content-Type` de imagen es una solicitud "no simple" (preflight de CORS) y la ruta exige el token CSRF.
- **Una BD de pruebas que se vacía**: no se puede vaciar `AuditLog` (triggers) y las pruebas en paralelo se pisarían.

## Consecuencias
- El backup (fase 8) debe incluir el volumen de las imágenes, no solo la BD.
- Servir las imágenes es de las fases 4 y 6 (Caddy o la API, con `nosniff` y `Content-Disposition`).
- Las imágenes del seed viven en `context/catalogo/` con otras rutas; solo se borran del disco los archivos que creó la API.
- Tras cambiar un producto, su embedding se recalcula con el comando del worker (ADR-005) hasta que la fase 5 lo dispare como job.
- La identificación del cliente (3.6) debe tratar al cliente inactivo como no registrado (lista por defecto).
- Cambiar el inventario a DISPONIBLE no borra `disponibleDesde`: el asesor solo usa esa fecha con PROXIMAMENTE (context/12 B18).
- La importación de listas (3.5) depende de B26: con códigos repetidos, dos paquetes distintos podrían tener la misma clave.

## Cambios

- **2026-12-15. Las listas 1 y 2 las crea una migración.** En producción la BD empezó vacía y el registro del cliente respondía 500: la identificación necesita la lista por defecto y el panel no puede crearla. La migración `20261224090000_listas_base` inserta la lista 1 (CLIENTE FINAL, por defecto y sin OTP) y la 2 (CLIENTE FINAL REPETITIVO, con OTP), con los nombres de context/07 y `esPrueba = false`, si no existen, y les quita la marca de prueba que les ponía el seed en las BD de desarrollo. Son estructura: el seed ficticio falla si faltan, solo les pone la vigencia, y sus precios de prueba se borran por el producto o el paquete de prueba. Así, borrar lo de prueba (tarea 9.2) nunca se lleva las listas. La importación de listas (ADR-009) les carga los precios reales.
