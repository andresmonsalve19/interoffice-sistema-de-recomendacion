# ADR-016: Gateway de IA multiproveedor con respaldo por agente y uso medido

- **Estado:** Propuesta
- **Fecha:** 2026-12-12
- **Relacionado:** [ADR-001](001-stack-tecnologico.md), [ADR-013](013-configuracion-de-ia.md), [ADR-014](014-tablero-de-gasto-en-vivo.md), [docs/03 §2, §20 y §23](../03-seguridad.md), [docs/04](../04-agentes-ia.md), [context/12 B43](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 5.1 pide un gateway en `packages/ai` sobre el Vercel AI SDK, con OpenAI, Anthropic y Google, el modelo elegido por agente, reintentos y respaldo. El criterio de aceptación: **cambiar de proveedor desde el admin sin desplegar**.

La 4.4 (ADR-013) ya guarda, por agente, el proveedor, el modelo, la temperatura y el tope de tokens en `AgentConfig`, además de los prompts versionados y las claves cifradas con la llave maestra. La 4.5 (ADR-014) lee el gasto de `UsageEvent`. Hasta ahora nadie escribía en esa tabla.

Restricciones del proyecto:
- el modelo nunca escribe precios;
- la clave del proveedor solo existe descifrada en memoria;
- cada llamada se mide con el precio de `ModelPricing`, sin costos fijos en el código;
- ningún log lleva la conversación del cliente (docs/03 §2).

## Decisión

1. **`packages/ai` no conoce la base.** `crearGateway(puertos)` recibe cuatro funciones:
   - `configuracion(agente)`: modelo, respaldo, ajustes y prompt activo;
   - `clave(proveedor)`: la clave en claro, o `null`;
   - `registrarUso(uso)`;
   - `alFallar(aviso)`.

   La API las implementa con Prisma en `GatewayIaService`; el worker podrá hacer lo mismo. Las pruebas del paquete usan `MockLanguageModelV4`, sin red.
2. **La configuración se lee en cada llamada**, sin caché. Cambiar el proveedor, el modelo o el prompt activo en el panel vale desde la siguiente llamada, sin reiniciar nada. La clave también se pide por llamada y solo si se va a usar ese proveedor. Leerla cuesta una consulta y un descifrado AES-GCM, poco frente a la llamada al modelo.
3. **Un `LanguageModelV4` envuelve al principal y al respaldo** (`crearModeloConRespaldo`). Como cada paso del SDK pasa por él, también los de herramientas, el respaldo y la medición valen para `generateText`, `streamText` y los pasos con herramientas, sin código aparte.
   - **Reintentos propios, los del SDK en 0** (`maxRetries: 0`), para no multiplicarlos.
   - Cada modelo se reintenta **2 veces** ante errores pasajeros: 408, 409, 429, 5xx o red. Las esperas son de 0,5 s y 1,5 s (×3 cada vez). Se respeta `retry-after` si el proveedor lo envía.
   - Si pide esperar más de 10 s, se pasa al respaldo.
   - Un 400, 401, 403 o 404 no se reintenta: pasa directo al respaldo.
4. **El respaldo es opcional y se configura en el panel**, en `AgentConfig.proveedorRespaldo` y `modeloRespaldo`.
   - Van juntos o no van: un CHECK lo impone en la BD.
   - Debe ser otro modelo que el principal.
   - Ponerlo o cambiarlo exige reautenticación, igual que el principal: cambia a qué empresa va la conversación. Quitarlo no la exige.
   - Si el proveedor del respaldo no tiene clave, se salta.
5. **En streaming, el respaldo entra solo si el flujo falla al abrirse.** Si ya empezó a llegar texto, un error llega como parte `error` saneada: lo que el cliente ya vio no se retira.
6. **Un solo error hacia afuera, `ErrorDeIA`.**
   - Sus códigos son `SIN_CONFIGURACION`, `SIN_PROMPT`, `SIN_CLAVE`, `PROVEEDOR` y `CANCELADA`.
   - Trae los intentos con proveedor, modelo, motivo (`sin_clave`, `http`, `red` u `otro`), estado HTTP y cuántas llamadas se hicieron.
   - **Nunca copia el error del SDK**, ni como `cause`: ese error trae el cuerpo enviado (la conversación), las cabeceras y la respuesta del proveedor.
   - `alFallar` recibe lo mismo para el log.
7. **Cada llamada que responde se mide.**
   - `registrarUso` recibe agente, proveedor, modelo, tokens de entrada y de salida, conversación y si respondió el respaldo.
   - La API toma el precio vigente de `ModelPricing` (el más reciente con `vigenteDesde <= ahora`) y calcula `entrada × usdEntrada + salida × usdSalida` por millón, redondeado a 6 decimales. Luego crea el `UsageEvent`.
   - Si el modelo no tiene precio, el costo queda en 0 y se loguea `ia.sin_precio`. La llamada no se corta, porque el modelo pudo cambiarse en el panel antes de cargar su precio.
   - Si registrar falla, la respuesta sigue y se loguea el nombre del error (`alFallarRegistro`).
   - En streaming se mide al terminar el flujo. Un flujo que el cliente corta no se mide (B43).
8. **Prueba desde el panel:** `POST admin-api/ia/agentes/:agente/probar`.
   - Manda el mensaje fijo «Responda solo con la palabra: listo», **sin el prompt del agente ni datos del negocio** (`sinPrompt`), con 32 tokens de salida y 30 s de tope.
   - Responde 200 con quién respondió, o con el código y los intentos, porque la API oculta los mensajes de un 5xx.
   - Se permite una prueba por agente cada 10 s (429 `prueba_reciente`).
   - Queda en la auditoría como `agente_ia.probado`, con el modelo y el resultado.
   - Su uso se mide como cualquier llamada, sin conversación.

## Alternativas consideradas

- **Reintentos del SDK (`maxRetries`)**: no pasan a otro modelo, y combinados con un respaldo propio multiplican las llamadas.
- **`wrapLanguageModel` con middleware**: cubre la medición, pero el respaldo necesita elegir otro modelo, con otra clave, en cada intento. Un `LanguageModelV4` propio es más claro y se prueba igual.
- **Guardar la configuración en caché con invalidación**: ahorra una consulta por llamada, pero exige avisar a cada proceso (API y worker) al guardar en el panel. Por ahora no hace falta.
- **Cortar la llamada si el modelo no tiene precio**: evita gasto sin medir, pero dejaría al asesor caído por un dato administrativo. Se prefirió medir en 0 y avisar en el log; el tope de la 5.5 decidirá qué pasa con el gasto.
- **Proveedores por URL configurable** (compatibles con OpenAI): abre la puerta a SSRF y a mandar la conversación a cualquier servidor. Solo se admiten los tres proveedores, con sus URL por defecto.

## Consecuencias

- Cambiar el proveedor o el modelo de un agente en el panel vale desde la siguiente llamada. La prueba contra la BD lo comprueba (`gateway.integracion.test.ts`).
- El gasto del tablero (4.5) empieza a llenarse con datos reales. Mientras `ModelPricing` no tenga precios, cada llamada cuesta 0: hace falta cargarlos (B43) antes de aplicar el tope (5.5).
- Un error a mitad de un stream no pasa al respaldo: el asesor (5.2) debe mostrar un aviso y dejar reintentar.
- La espera máxima de una llamada es acotada: hasta 3 llamadas por modelo y 2 modelos, más las esperas (hasta unos 2 s, o 10 s si el proveedor lo pide). Quien llama pone su tope con `AbortSignal`.
- El límite de la prueba vive en la memoria del proceso: con varias réplicas de la API, cada una tendría el suyo. Hoy hay una sola (docs/05).
