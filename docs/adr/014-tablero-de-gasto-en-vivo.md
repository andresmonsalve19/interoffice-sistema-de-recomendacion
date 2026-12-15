# ADR-014: Tablero de gasto de la IA en vivo con SSE y presupuesto mensual

- **Estado:** Propuesta
- **Fecha:** 2026-12-12
- **Relacionado:** [ADR-006](006-autenticacion-del-admin.md), [ADR-007](007-autorizacion-del-admin.md), [ADR-012](012-frontend-del-panel-admin.md), [ADR-013](013-configuracion-de-ia.md), [docs/03 §1 y §21](../03-seguridad.md), [context/12 B41](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 4.5 pide un tablero del gasto de la IA: hoy, el mes, por agente y por conversación, con un tope y alertas, que **se actualice sin recargar**. docs/03 §1 fija el tope mensual con alertas al 50, 80 y 100 % y una acción configurable al llegar: «modelo barato o bloqueo».

El gasto se registra en `UsageEvent` (costo en USD, con 6 decimales, como lo cobran los proveedores) y el presupuesto en `BudgetConfig`, una sola fila (`id = 1`). Los dos existen desde la migración inicial (ADR-003). Quien escribe en `UsageEvent` es el gateway de la fase 5; hoy la tabla solo tiene datos de prueba.

## Decisión

1. **Server-Sent Events con `fetch`, no `EventSource` ni WebSocket.**
   - `GET admin-api/ia/gasto` da el resumen; `GET admin-api/ia/gasto/flujo` lo manda por SSE (`text/event-stream`).
   - El panel lee el flujo con `fetch` y un lector propio (`LectorSse`): así controla el reintento, ve el estado HTTP (429, 401) y corta con `AbortSignal`. `EventSource` reintenta solo y no muestra el estado.
   - La API no empuja cada evento: cada 5 s calcula una **firma** barata del mes (cantidad, suma, último `createdAt` y la fecha del presupuesto) y manda el resumen completo solo si cambió, o cada 60 s. Así el tablero no depende de que el gateway avise, y la base hace una consulta agregada por flujo cada 5 s.
2. **El flujo no mantiene viva la sesión.** La ruta lleva `@SinActividad()`: la guardia la valida con `tocar: false`, así que abrir o renovar el flujo cada 10 min tampoco cuenta como actividad. Cada ciclo revisa la sesión con `validarSesion(token, { tocar: false })`: si venció, se cerró o rotó (reautenticación), el flujo termina con `event: fin` y `{"motivo":"sesion"}`. Una pestaña abierta con el tablero no evita el cierre por inactividad de 30 min. El panel no cuenta el flujo como actividad.
3. **Límites para no agotar el pool de la base ni la memoria:**
   - 3 flujos por sesión y 10 en total; el siguiente recibe 429 `demasiados_flujos` y el panel ofrece «Volver a conectar».
   - Cada flujo dura hasta 10 min y termina con `{"motivo":"renovar"}`; el panel lo abre otra vez de inmediato.
   - Un comentario de latido cada 20 s, por debajo de los 100 s en que Cloudflare corta una conexión callada.
   - Si el cliente no lee (más de 256 KiB pendientes, o `write` sin vaciarse por más de 60 s), la API destruye la conexión.
   - Si el navegador cortó mientras la guardia revisaba la sesión, no se toma cupo; el aviso de cierre se registra antes de escribir, para que un corte temprano lo suelte.
   - Todos los flujos comparten la firma (una consulta cada 2,5 s) y el resumen de una misma firma (uno por intervalo): un gasto nuevo no lanza las consultas del resumen una vez por flujo.
4. **Cabeceras para que ningún proxy lo retenga:** `cache-control: no-store, no-transform` y `x-accel-buffering: no`. Sin `no-transform`, el proxy de desarrollo de Next comprimía el flujo y lo guardaba hasta llenar su búfer; Cloudflare puede hacer lo mismo. Caddy manda `text/event-stream` sin búfer por sí solo.
5. **Periodos en hora de Colombia (UTC−5, sin horario de verano).** «Hoy» y «el mes» van de la medianoche de Colombia a la siguiente. La proyección del mes es lineal: lo gastado dividido por la fracción del mes transcurrida; no se muestra en las primeras horas del mes (menos de un día de datos).
6. **Presupuesto en USD, con reautenticación.** `PUT admin-api/ia/gasto/presupuesto` pide reautenticación (cambia cuánto se puede gastar) y valida con un esquema estricto: tope de 1 a 100 000 USD con hasta 2 decimales, de 1 a 5 alertas enteras distintas entre 1 y 100, y la acción `DEGRADAR` o `BLOQUEAR`. Se audita como `presupuesto_ia.creado` o `presupuesto_ia.cambiado`, con solo lo que cambió.
7. **El tablero muestra, no aplica.** El resumen dice qué alertas se alcanzaron y si se llegó al tope. Aplicar la acción al tope es del gateway (tarea 5.5) y avisar por correo es de la tarea 8.5.

## Alternativas consideradas

- **Consultar cada pocos segundos desde el panel (polling):** descartada. Cada consulta pasaría por la guardia completa y renovaría la sesión, y el criterio pide «en vivo».
- **WebSocket:** descartada. Es bidireccional sin necesidad, necesita otra ruta en Caddy y no reutiliza la cookie y la guardia de las rutas HTTP con la misma facilidad.
- **Notificar desde la base (`LISTEN/NOTIFY`) en cada `UsageEvent`:** pospuesta. Ocupa una conexión dedicada y, con pocos admins, una firma cada 5 s cuesta menos. Se puede reconsiderar si el volumen de eventos crece.
- **Guardar el gasto en COP:** descartada por ahora. Los proveedores cobran en USD y la conversión depende de la TRM del día (context/12 B41).

## Consecuencias

- Sin importar cuántos flujos haya, la firma se consulta como mucho cada 2,5 s y el resumen completo una vez por cambio (y por intervalo). Si hace falta, se sube el intervalo en `OPCIONES_GASTO_DEFECTO`.
- Un cambio se ve en el tablero hasta 7,5 s después (5 s del ciclo y 2,5 s de la firma compartida).
- «Se llegó al tope» lo decide la API sin redondear (`topeAlcanzado`), y las alertas se comparan en micro-dólares enteros: 99,96 % no es el tope aunque se muestre como 100 %.
- El estado de los flujos (cupos) vive en la memoria del proceso: con varias réplicas de la API, el cupo total es por réplica.
- Una pestaña oculta cierra su flujo y lo abre al volver; mientras tanto el tablero dice «Pausado mientras la pestaña no se ve».
