# ADR-020: Costos de la IA y tope de gasto

- **Estado:** Propuesta
- **Fecha:** 2026-12-13
- **Relacionado:** [ADR-014](014-tablero-de-gasto-en-vivo.md), [ADR-016](016-gateway-de-ia.md), [ADR-017](017-herramientas-del-asesor.md), [docs/03 §27](../03-seguridad.md), [context/12 B41 y B50](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 5.5 pide medir cada llamada (`UsageEvent`), una tabla de precios (`ModelPricing`) y un tope de presupuesto que degrade o corte. El criterio de aceptación es que el gasto coincida con el panel del proveedor con un margen de ±5 %.

Lo que ya había al empezar:
- el gateway registraba cada llamada con sus tokens de entrada y salida, y el costo con el precio vigente (ADR-016);
- el tablero de gasto y el presupuesto mensual, con su acción al tope (`DEGRADAR` o `BLOQUEAR`), se guardaban pero nadie los aplicaba (ADR-014, context/12 B41).

Lo que faltaba:
- los tokens leídos o escritos en la caché del proveedor se cobraban como entrada normal. Con prompts largos que se repiten, la caché es buena parte de la entrada y su precio es otro: el gasto se desviaría más del 5 %;
- los embeddings de las búsquedas del asesor no se medían;
- los precios solo se podían cargar en la BD a mano;
- no se sabía qué modelo era «el más económico» de `DEGRADAR`.

## Decisión

1. **Caché.** `UsageEvent` guarda `tokensCacheLectura` y `tokensCacheEscritura`, que salen del uso del AI SDK y nunca pasan de la entrada. `ModelPricing` admite un precio para cada una; sin él se cobran como entrada. El costo de una llamada es:
   - (entrada − caché leída − caché escrita) al precio de entrada;
   - más la caché leída y la escrita, cada una a su precio;
   - más la salida a su precio;
   - todo por millón de tokens, redondeado a 6 decimales.
2. **Embeddings.** El embedding de cada búsqueda del asesor queda en `UsageEvent` (OpenAI `text-embedding-3-small`, solo entrada), a nombre del asesor y de su conversación. Las búsquedas de los subagentes también van a nombre del asesor. Los embeddings del catálogo que calcula el worker al importar no se cuentan (context/12 B50).
3. **Precios desde el panel.** `/ia/precios` lista los precios y registra nuevos, con reautenticación y auditoría.
   - Los precios **solo se agregan**: un precio que cambia se registra con la fecha desde la que rige, y el gasto ya medido no se recalcula.
   - La vigencia va desde ahora (con un minuto de margen para el reloj) hasta un año adelante, nunca en el pasado.
   - La página avisa qué modelos en uso no tienen precio vigente: el modelo y el respaldo de cada agente, el modelo económico y el de embeddings. Su gasto se mide en cero y no cuenta para el tope.
   - El código no trae precios: los escribe el admin desde la página de cada proveedor.
4. **Tope.** `PresupuestoService` compara el gasto del mes de Colombia con el tope antes de cada llamada de un agente:
   - con `BLOQUEAR`, el gateway rechaza la llamada con el código `PRESUPUESTO`;
   - con `DEGRADAR`, todos los agentes pasan al **modelo económico** que eligió el admin en el presupuesto, sin modelo de respaldo. Sin modelo económico, la IA se detiene como con `BLOQUEAR`: el gateway no elige un modelo por su cuenta;
   - la búsqueda por significado se detiene igual y el asesor busca solo por texto;
   - la prueba de un agente desde el panel no se detiene: sirve para revisar la clave y el modelo, y cuesta unos pocos tokens.
5. **Lo que ve el cliente.** Con la IA detenida, el chat responde 503 con el código `asesor_no_disponible` y el mensaje «El asesor no está disponible en este momento. Para cotizar, contacte a comercial.», seguido del contacto de comercial. No se crea la conversación ni se llama al modelo. Para eso, `ErrorNoDisponible` es un 503 que lleva su propio mensaje y no va al log como error; los demás 5xx siguen saliendo con el mensaje genérico.
6. **Suma del mes.** La suma del mes se guarda 10 segundos en memoria y se comparte entre las llamadas que llegan juntas. La configuración del presupuesto se lee en cada llamada, así que subir el tope o cambiar la acción rige de inmediato.

## Alternativas consideradas

- **Fijar en el código cuál es el modelo más económico de cada proveedor.** Los nombres y los precios cambian cada pocos meses, y el modelo elegido debe tener clave y precio. Lo elige el admin.
- **Bajar a cada agente al modelo más barato de su mismo proveedor.** Exigiría saber cuál es y tener precio de todos. Un solo modelo económico es más fácil de revisar.
- **Editar o borrar precios.** El gasto pasado dejaría de cuadrar con lo que se cobró. Agregar con vigencia guarda la historia.
- **Sumar el mes en cada llamada sin memoria.** Agrega una consulta por paso del agente. Diez segundos de retraso son poco frente a un tope mensual.
- **Detener también la prueba del panel.** El admin no podría comprobar el modelo económico antes de que hiciera falta.

## Consecuencias

- **El tope puede pasarse un poco.** La suma se guarda 10 segundos y las llamadas que ya empezaron terminan, así que el gasto puede superar el tope en lo que cuestan unas pocas llamadas.
- **Sin precio, un modelo no cuenta.** El gasto de un modelo sin precio vigente queda en cero y el tope no lo ve. El panel lo avisa y el log registra `ia.sin_precio`.
- **El ±5 % no se puede comprobar todavía.** Hace falta que el admin cargue los precios reales y compare un mes con el panel de cada proveedor (context/12 B50). La medición cubre ya lo que cobra el proveedor por token: entrada, salida, caché y embeddings.
- **Con `DEGRADAR` no hay respaldo.** Si el modelo económico falla, el turno falla. Elegirlo de otro proveedor que el principal reduce el riesgo de una caída.
- **Un 503 propio tiene su mensaje.** `ErrorNoDisponible` se usa solo para mensajes escritos por nosotros, sin detalles internos.
