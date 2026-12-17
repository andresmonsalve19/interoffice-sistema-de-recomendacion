# ADR-041: Venta de la cotización y seguimiento del panel rediseñado (etapa 6)

- **Estado:** Aceptada
- **Fecha:** 2026-12-16
- **Relacionado:** [ADR-039](039-rediseno-del-panel.md), [ADR-015](015-conversaciones-y-auditoria-en-el-panel.md), [ADR-023](023-carrito-y-cotizacion.md), [docs/03 §45](../03-seguridad.md), [docs/11](../11-plan-rediseno-panel.md), [context/12 B94](../../context/12-pendientes-y-preguntas.md) punto (15)

## Contexto

El usuario decidió que la venta de cada cotización se marque en el panel (B94 punto 3): en seguimiento, ganada o perdida con su motivo. Hasta ahora una cotización era solo de lectura. El diseño de Retroalimentación muestra además quién calificó, y la API no lo devolvía.

## Decisión

1. **Columnas nuevas en `Quote`** (migración `venta_cotizacion`), todas nulas: así revertir el despliegue no exige deshacerla (ADR-031).
   - `ventaEstado` (`EN_SEGUIMIENTO`, `GANADA` o `PERDIDA`); nula = «Sin marcar», como empiezan todas.
   - `ventaMotivo`: Precio, Compró a otro proveedor, Stock o entrega, Ya no lo necesita u Otro.
   - `ventaNota` (de 1 a 200 caracteres), `ventaAt` y `ventaPorId` (FK a `AdminUser`, `SET NULL`).
   - Restricciones `CHECK`: el motivo va solo con «perdida», la nota solo y siempre con «Otro», y la fecha solo si hay estado.
2. **`PUT /admin-api/cotizaciones/:id/venta`** con `{ estado, motivo?, nota? }`; `SIN_MARCAR` la deja como al principio.
   - Cualquier admin, sin reautenticación (decisión del usuario), con la guardia y el CSRF de todo cambio.
   - Bloquea la fila (`FOR UPDATE`) y, en la misma transacción, deja `cotizacion.venta_cambiada` en la auditoría con el estado y el motivo de antes y de después.
   - **La nota nunca va a la auditoría**, que es de solo inserción y no se borra: la escribe el admin y podría nombrar al cliente. Solo queda «con texto», o «texto cambiado» si se cambió una nota por otra.
   - La nota se valida como los demás textos del panel: espacios normalizados y sin caracteres invisibles ni de control.
   - Una cotización **sin cliente** (suprimido, o de antes de la contraseña) no recibe una nota nueva: responde 409 `cotizacion_sin_cliente`, porque ninguna supresión futura la alcanzaría. El panel no ofrece «Otro» en ese caso.
   - Marcar lo mismo otra vez no deja fila.
3. **Filtro `venta`** en `GET /admin-api/cotizaciones` (un estado o `SIN_MARCAR`). El listado y el detalle devuelven la venta; el detalle dice además quién la marcó y cuándo.
4. **Suprimir al cliente** cambia por el texto de supresión la nota de las cotizaciones que ya se le borran los correos (las suyas, las de sus sesiones y las enviadas a su correo); el estado y el motivo se conservan para las métricas.
5. **Retroalimentación:** cada fila trae el cliente de su conversación (id, nombre y si es de prueba), si la sesión se identificó. Cada página ya queda en la auditoría.

## Consecuencias

- La tasa de cierre podrá contar solo las ganadas y perdidas; las «Sin marcar» no cuentan.
- Una nota con datos personales vive en la cotización hasta que se cambia o se suprime al cliente. El panel pide no escribirlos.
