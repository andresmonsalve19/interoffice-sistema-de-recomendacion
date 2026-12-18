# ADR-046: Gasto real de la IA leído de las cuentas de los proveedores

- **Estado:** Aceptada
- **Fecha:** 2026-12-17
- **Relacionado:** [ADR-014](014-tablero-de-gasto-en-vivo.md), [ADR-020](020-costos-y-tope-de-gasto.md), [ADR-043](043-datos-del-tablero.md) (cupo de Brevo, el mismo patrón), [docs/03 §47](../03-seguridad.md), [docs/05 §5](../05-guia-despliegue-hostinger.md), [context/12 B95](../../context/12-pendientes-y-preguntas.md)

## Contexto

El tablero de gasto (ADR-014) suma lo que calcula el sistema con los precios de `ModelPricing` (ADR-020). En producción no había precios registrados y el gasto salía en cero, aunque la cuenta de OpenAI sí mostraba consumo.

El usuario pidió ver el gasto real, consultado en la cuenta de cada proveedor y no calculado por el sistema: OpenAI, Anthropic y Google, y los que se agreguen después.

## Decisión

1. **El worker lee el gasto en cada cuenta cada 6 horas** (cola `ia.costos-proveedores`, a los 17 minutos, en UTC) y una vez al arrancar.
   - Cada vuelta relee los últimos 35 días, porque los proveedores corrigen días pasados.
   - Guarda en `CostoProveedor` lo que cobró cada proveedor por día UTC, en su moneda y sin convertir, y reemplaza el rango leído.
   - En `LecturaCosto` anota la última lectura buena, el último día completo y el tipo del último error, sin el mensaje.
   - Un proveedor que falla no frena a los demás.
2. **Lectores**, uno por proveedor (`apps/worker/src/costos/lectores.ts`):
   - **OpenAI:** `GET https://api.openai.com/v1/organization/costs` con una clave de administrador, por día (`bucket_width=1d`), con paginación. Montos en la moneda que indica (`usd`).
   - **Anthropic:** `GET https://api.anthropic.com/v1/organizations/cost_report` con una clave de administrador (`sk-ant-admin…`), por día y con paginación. Los montos llegan en centavos como texto decimal y se pasan a dólares con aritmética decimal.
   - **Google:** la exportación estándar de la facturación de Google Cloud a BigQuery. Se consulta con una cuenta de servicio que solo tiene lectura (alcance `bigquery.readonly`, roles «BigQuery Data Viewer» y «BigQuery Job User»). Toma el costo más los créditos, por día y por servicio. La factura de Google incluye todos los servicios de la cuenta de facturación, por eso se muestran separados.
   - Un proveedor nuevo es otro lector con la misma firma (`LeerCostos`) y su clave.
3. **Las claves son secretos de Docker que solo ve el worker:** `openai_costos_key`, `anthropic_costos_key` y `google_costos_cuenta` (el JSON de la cuenta de servicio en base64), más `GOOGLE_COSTOS_TABLA` en el `.env`.
   - La API no las tiene: lee lo guardado.
   - Sin clave queda la marca `ninguna` y ese proveedor no se lee. Una clave mal formada tampoco se usa y se avisa en el log.
   - No se guardan en la BD ni en el panel: se cambian en el servidor, como la de Brevo.
4. **El panel** («Gasto de la IA») tiene la sección «Lo que cobró cada proveedor» con el mismo periodo del tablero.
   - Por proveedor: lo cobrado (en su moneda), lo que calculó el sistema para los mismos días UTC y el estado de la lectura (hora, último día completo, fallo o «Sin conectar»).
   - Los servicios de Google van aparte.
   - El tope mensual, la proyección y las alertas siguen con el cálculo del sistema: el dato real llega con horas o un día de retraso y no sirve para detener la IA a tiempo.

## Consecuencias

- Las claves de administrador de OpenAI y Anthropic pueden más que leer: la documentación de los proveedores no ofrece una de solo lectura. Por eso:
  - solo las tiene el worker;
  - solo se llaman dos direcciones fijas con GET, sin seguir redirecciones;
  - los errores llevan solo el estado HTTP, y el cuerpo nunca va al log ni a Sentry.

  El usuario las crea, y puede revocarlas en la consola del proveedor en cualquier momento.
- El dato real llega con retraso: los proveedores cuentan por día UTC y el último día puede estar incompleto. El panel lo dice.
- Cada lectura de Google es una consulta de BigQuery, con un tope de 2 GB leídos por consulta (`maximumBytesBilled`). La exportación de la facturación solo trae datos desde el día en que se activa.
- Lo confirmado en la documentación de cada proveedor está en context/12 B95. La forma de la respuesta de costos de OpenAI no se pudo leer textual: si la primera lectura no coincide con el panel de OpenAI, se ajusta el lector.
- El tope del mes todavía necesita los precios de `ModelPricing` (context/12 B50).
