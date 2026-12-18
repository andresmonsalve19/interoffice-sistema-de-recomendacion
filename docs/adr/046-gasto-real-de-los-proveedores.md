# ADR-046: Gasto real de la IA leído de las cuentas de los proveedores

- **Estado:** Aceptada. El [ADR-047](047-conexion-del-gasto-real-desde-el-panel.md) reemplaza el punto 1 (la cola y el horario: ahora una vuelta cada minuto con «Leer ahora»), el punto 3 (las claves como secretos: ahora se pegan en el panel) y reduce el riesgo que quedaba
- **Fecha:** 2026-12-17
- **Relacionado:** [ADR-014](014-tablero-de-gasto-en-vivo.md), [ADR-020](020-costos-y-tope-de-gasto.md), [ADR-043](043-datos-del-tablero.md) (cupo de Brevo, el mismo patrón), [docs/03 §47](../03-seguridad.md), [docs/05 §5](../05-guia-despliegue-hostinger.md), [context/12 B96](../../context/12-pendientes-y-preguntas.md)

## Contexto

El tablero de gasto (ADR-014) suma lo que calcula el sistema con los precios de `ModelPricing` (ADR-020). En producción no había precios registrados y el gasto salía en cero, aunque la cuenta de OpenAI sí mostraba consumo.

El usuario pidió ver el gasto real, consultado en la cuenta de cada proveedor y no calculado por el sistema: OpenAI, Anthropic y Google, y los que se agreguen después.

## Decisión

1. **Un contenedor aparte, `worker-costos`, lee el gasto en cada cuenta cada 6 horas** (cola `ia.costos-proveedores`, a los 17 minutos, en UTC). Al arrancar lee solo si alguna lectura tiene más de una hora.
   - Usa la misma imagen del worker con otro punto de entrada (`dist/costos.js`), que solo carga lo de los costos: sin correo, sin PDF ni las colas de los clientes.
   - Cada vuelta relee los últimos 35 días, porque los proveedores corrigen días pasados.
   - Guarda en `CostoProveedor` lo que cobró cada proveedor por día UTC, en su moneda y sin convertir. Reemplaza solo los días que llegaron: una respuesta vacía o parcial no borra días buenos.
   - Anthropic da un balde por día terminado, aunque esté vacío. Si falta un día, la lectura queda como incompleta (`LecturaIncompleta`) y no se guarda. Lo mismo pasa si un proveedor dice «hay más» sin dar la página siguiente.
   - En `LecturaCosto` anota:
     - la última lectura buena;
     - el primer día con datos (`cubreDesde`): antes de él, el panel dice «Sin datos antes del…», no un cobro de cero;
     - el último día terminado con datos;
     - el tipo del último error, sin el mensaje (`HTTP_401`, `HTTP_503`, `LecturaIncompleta`…).
   - Un candado por proveedor evita que dos lecturas a la vez se pisen.
   - Un proveedor que falla no frena a los demás.
2. **Lectores**, uno por proveedor (`apps/worker/src/costos/lectores.ts`):
   - **OpenAI:** `GET https://api.openai.com/v1/organization/costs` con una clave de administrador, por día (`bucket_width=1d`), con paginación. Montos en la moneda que indica (`usd`).
   - **Anthropic:** `GET https://api.anthropic.com/v1/organizations/cost_report` con una clave de administrador (`sk-ant-admin…`), por día y con paginación. Los montos llegan en centavos como texto decimal y se pasan a dólares con aritmética decimal.
   - **Google:** la exportación estándar de la facturación de Google Cloud a BigQuery.
     - Se consulta con una cuenta de servicio de solo lectura: alcance `bigquery.readonly`, «BigQuery Data Viewer» solo en el dataset de la exportación y «BigQuery Job User» en el proyecto.
     - Toma el costo más los créditos, redondeado a 6 decimales, por día y por servicio.
     - La factura de Google incluye todos los servicios de la cuenta de facturación, por eso se muestran separados.
   - Un proveedor nuevo es otro lector con la misma firma (`LeerCostos`) y su clave.
3. **Las claves son secretos de Docker que solo ve `worker-costos`:** `openai_costos_key`, `anthropic_costos_key` y `google_costos_cuenta` (el JSON de la cuenta de servicio en base64), más `GOOGLE_COSTOS_TABLA` en el `.env`.
   - La API no las tiene: lee lo guardado.
   - Sin clave queda la marca `ninguna` y ese proveedor no se lee. Una clave mal formada (o un archivo que no se puede leer) tampoco se usa y se avisa en el log, sin detener el contenedor.
   - La cuenta de Google se entrega a `crear-secretos.sh` por la entrada estándar (`GOOGLE_COSTOS_JSON=-`), sin copiar el JSON al disco del VPS. No pisa una que ya exista.
   - No se guardan en la BD ni en el panel: se cambian en el servidor, como la de Brevo.
4. **El panel** («Gasto de la IA») tiene la sección «Lo que cobró cada proveedor» con el mismo periodo del tablero.
   - Por proveedor: lo cobrado (en su moneda), lo que calculó el sistema para los mismos días UTC y el estado de la lectura (hora, último día completo, fallo o «Sin conectar»).
   - Los servicios de Google van aparte.
   - El tope mensual, la proyección y las alertas siguen con el cálculo del sistema: el dato real llega con horas o un día de retraso y no sirve para detener la IA a tiempo.

## Consecuencias

- Las claves de administrador de OpenAI y Anthropic pueden más que leer: crean claves, invitan miembros y manejan la organización. La documentación de los proveedores no ofrece una de solo lectura para los costos.
  - Que el código solo haga GET a dos direcciones fijas, sin redirecciones, y que los errores no lleven el cuerpo evita que **el sistema** las filtre. No protege si alguien ya ejecuta código en el contenedor.
  - La defensa real es el aislamiento: solo `worker-costos` las tiene, y ese contenedor carga poco código.
  - El usuario debe además:
    - revisar al crearlas si la consola ofrece permisos restringidos o restricción por IP, y usarlos;
    - rotarlas cada 90 días;
    - activar las alertas de la auditoría de cada organización (claves, miembros e invitaciones nuevos);
    - revocarlas en la consola si algo no cuadra.
  - Riesgo que quedaba: el contenedor usaba la conexión de la BD de la aplicación y salía a internet sin lista de destinos. El ADR-047 lo reduce (rol propio, red propia y salida solo a los proveedores); lo que sigue abierto está allí.
- El dato real llega con retraso: los proveedores cuentan por día UTC y el último día puede estar incompleto. El panel lo dice.
- Cada lectura de Google es una consulta de BigQuery, con un tope de 2 GB leídos por consulta (`maximumBytesBilled`). La exportación de la facturación solo trae datos desde el día en que se activa.
- La consulta filtra por `usage_start_time` y lee toda la tabla. Si la exportación crece hasta el tope, las lecturas de Google fallarán: habrá que filtrar por la columna de partición, que todavía no está confirmada en la documentación de Google (context/12 B96).
- Lo confirmado en la documentación de cada proveedor está en context/12 B96. La forma de la respuesta de costos de OpenAI no se pudo leer textual: si la primera lectura no coincide con el panel de OpenAI, se ajusta el lector.
- El tope del mes todavía necesita los precios de `ModelPricing` (context/12 B50).
