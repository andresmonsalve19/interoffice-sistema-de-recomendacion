# ADR-040: Productos y listas del panel rediseñado (etapa 2)

- **Estado:** Aceptada
- **Fecha:** 2026-12-16
- **Relacionado:** [ADR-039](039-rediseno-del-panel.md), [ADR-008](008-crud-del-admin-e-imagenes.md), [ADR-009](009-importacion-masiva.md), [docs/03 §45](../03-seguridad.md), [docs/11](../11-plan-rediseno-panel.md), [context/12 B94](../../context/12-pendientes-y-preguntas.md)

## Contexto

El diseño de Productos, la ficha y las listas pide cosas que la API no tenía:
- crear un producto con el precio de cada lista;
- cambiar los precios de todas las listas a la vez;
- saber si un producto se puede borrar antes de intentarlo;
- cambiar la imagen principal y elegir otra como principal;
- ver las fotos en el panel.

## Decisión

1. **Precios en el alta y «Cambiar precios».** `POST /admin-api/productos` acepta `precios` (`[{listaId, precio}]`, cada lista una vez, hasta 50). `PUT /admin-api/productos/:id/precios` los cambia juntos. Las dos usan `fijarPreciosAuditados`:
   - todo va en una transacción, o nada;
   - comparte (`FOR SHARE`) cada lista en orden de id, como la importación;
   - pone en fila los cambios del mismo precio con un candado de transacción (`pg_advisory_xact_lock`), que también usa el precio de una celda (`PUT listas/:id/productos/:productoId`): así la auditoría encadena bien el antes y el después;
   - audita `precio.creado` o `precio.cambiado`. El mismo precio otra vez no deja fila.

   No piden reautenticación, igual que el precio de una celda (ADR-007).
2. **`GET /admin-api/productos/:id/usos`** devuelve cuántas cotizaciones (una vez cada una) y cuántos paquetes lo usan. Con eso el panel ofrece «Eliminar» u «Ocultarlo». El borrado conserva su regla (409 `en_uso`) y su reautenticación.
3. **Imágenes.**
   - `POST …/imagenes?reemplaza=<id>` borra la vieja y crea la nueva en una transacción. La nueva toma el orden y el texto alternativo de la vieja.
   - `POST …/imagenes/:id/principal` la pone primera y reordena las demás.
   - Todo queda en la auditoría.
   - El archivo viejo se borra del disco después de confirmar. Si eso falla, solo queda un archivo huérfano en el registro, no un error.
4. **`GET /admin-api/imagenes/…`** sirve las fotos al panel con la guardia del admin. Comparte el lector de la web (`LectorImagenes`, docs/03 §29), con `Cache-Control: private` y `@SinActividad`: pintar una foto no estira la sesión.
5. **El panel.**
   - Filtros en vivo: la búsqueda espera 400 ms y las listas 300 ms. El campo que tiene el foco no se reescribe desde la dirección.
   - El precio se edita en su celda: Enter guarda y Esc cancela. En pantallas táctiles, «Guardar» y «Cancelar» van a la vista.
   - El diálogo general va sobre `<dialog>` (`componentes/dialogo.tsx`).
   - Los precios se escriben como el diseño: «$410.000».

## Consecuencias

- Las rutas nuevas son solo de `/admin-api` y cada cambio queda en la auditoría con antes y después.
- La foto que reemplaza a otra se pierde del disco; la auditoría guarda la ruta vieja.
- Dos guardados del mismo precio a la vez esperan uno al otro; la espera es de milisegundos.
