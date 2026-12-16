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
   - `alFallar(aviso)` y `alUsoSinMedir(aviso)`, para el log.

   La API las implementa con Prisma en `GatewayIaService`; el worker podrá hacer lo mismo. Las pruebas del paquete usan `MockLanguageModelV4`, sin red.
2. **La configuración se lee en cada llamada**, sin caché. Cambiar el proveedor, el modelo o el prompt activo en el panel vale desde la siguiente llamada, sin reiniciar nada. La clave también se pide por llamada y solo si se va a usar ese proveedor. Leerla cuesta una consulta y un descifrado AES-GCM, poco frente a la llamada al modelo.
3. **Un `LanguageModelV4` envuelve al principal y al respaldo** (`crearModeloConRespaldo`). Como cada paso del SDK pasa por él, también los de herramientas, el respaldo y la medición valen para `generateText`, `streamText` y los pasos con herramientas, sin código aparte.
   - **Reintentos propios, los del SDK en 0** (`maxRetries: 0`), para no multiplicarlos.
   - Cada modelo se reintenta **2 veces** ante errores pasajeros: 408, 409, 429, 5xx o red. Las esperas son de 0,5 s y 1,5 s (×3 cada vez). Se respeta `retry-after` si el proveedor lo envía.
   - Si pide esperar más de 10 s, se pasa al respaldo.
   - Un 400, 401, 403 o 404 no se reintenta: pasa directo al respaldo. Tampoco un 429 por saldo agotado (`insufficient_quota`).
   - **Plazo por intento de 25 s.** Un proveedor que no contesta se corta y pasa al respaldo sin reintentarse (motivo `tiempo`). En streaming el plazo cubre solo hasta el primer contenido: no corta una respuesta larga que ya está llegando. Un flujo que llega después del corte se cancela para que no siga generando tokens.
   - Si el tiempo total se acaba (o quien llama cancela), el error conserva los intentos que ya fallaron, incluido el que estaba en curso (motivo `tiempo`): el panel dice qué modelo no contestó.
   - Un nombre de modelo inválido, una clave que no se puede descifrar o una fábrica que falla también pasan al respaldo, con su motivo (`modelo_invalido`, `clave_ilegible`, `otro`) y el nombre de la clase del error como causa, nunca su mensaje.
4. **El respaldo es opcional y se configura en el panel**, en `AgentConfig.proveedorRespaldo` y `modeloRespaldo`.
   - Van juntos o no van: un CHECK lo impone en la BD.
   - Debe ser otro modelo que el principal.
   - Ponerlo o cambiarlo exige reautenticación, igual que el principal: cambia a qué empresa va la conversación. Quitarlo no la exige.
   - Si el proveedor del respaldo no tiene clave, se salta.
5. **En streaming, el respaldo vale hasta el primer contenido.** Las partes de arranque (`stream-start`, `response-metadata`, `raw`, `text-start`, `reasoning-start`) se guardan sin entregarlas. Si antes del primer contenido llega una parte `error` (p. ej. Anthropic responde 200 y luego `overloaded_error`) o vence el plazo, se reintenta o se pasa al respaldo como si el flujo no hubiera abierto. Cuando ya empezó a llegar texto, un error llega como parte `error` saneada (`ErrorDeIA` con el número real de llamadas): lo que el cliente ya vio no se retira.
6. **Un solo error hacia afuera, `ErrorDeIA`.**
   - Sus códigos son `SIN_CONFIGURACION`, `SIN_PROMPT`, `SIN_CLAVE`, `PROVEEDOR`, `TIEMPO` (se acabó el plazo de todos los intentos o el tiempo total de la llamada, 60 s por defecto) y `CANCELADA` (solo cuando quien llama aborta).
   - Trae los intentos con proveedor, modelo, motivo (`sin_clave`, `clave_ilegible`, `modelo_invalido`, `http`, `red`, `tiempo` u `otro`), estado HTTP, causa y cuántas llamadas se hicieron.
   - **Nunca copia el error del SDK**, ni como `cause`: ese error trae el cuerpo enviado (la conversación), las cabeceras y la respuesta del proveedor.
   - `alFallar` recibe lo mismo para el log.
7. **Cada llamada que responde se mide.**
   - `registrarUso` recibe agente, proveedor, modelo, tokens de entrada y de salida, conversación y si respondió el respaldo.
   - La API toma el precio vigente de `ModelPricing` (el más reciente con `vigenteDesde <= ahora`) y calcula `entrada × usdEntrada + salida × usdSalida` por millón, redondeado a 6 decimales. Luego crea el `UsageEvent`.
   - Si el modelo no tiene precio, el costo queda en 0 y se loguea `ia.sin_precio`. La llamada no se corta, porque el modelo pudo cambiarse en el panel antes de cargar su precio.
   - Si registrar falla, la respuesta sigue y se loguea el nombre del error (`alFallarRegistro`).
   - En streaming se mide al terminar el flujo. Un flujo cortado (por el cliente o por la red), uno que termina sin la parte `finish` o una respuesta sin conteo de tokens no se pueden medir: se avisa en el log (`ia.uso_sin_medir`, con el motivo `cancelada`, `interrumpida`, `sin_cierre` o `sin_conteo`) (B43).
   - Los tokens leídos de la caché del proveedor se cobran al precio de entrada normal (`inputTokens.total` los incluye): el costo puede quedar algo por encima del real. Los de razonamiento van en la salida.
8. **Prueba desde el panel:** `POST admin-api/ia/agentes/:agente/probar`.
   - Usa `gateway.probar(agente)`, que manda el mensaje fijo «Responda solo con la palabra: listo», **sin el prompt del agente ni datos del negocio**, con 32 tokens de salida (o menos, si el agente tiene un tope menor), 11 s por intento y 25 s en total: si el principal se cuelga, el respaldo alcanza a contestar, y todo termina antes de los 30 s que el panel espera cada pedido.
   - Si después de responder no se puede leer el precio del modelo, la prueba sale bien y avisa «sin precio» (log `ia.precio_sin_leer`): la llamada ya se cobró y un 500 invitaría a repetirla. `generarTexto` siempre exige el prompt activo: no hay una opción para saltarlo.
   - Responde 200 con quién respondió, o con el código y los intentos, porque la API oculta los mensajes de un 5xx.
   - Se permite una prueba por agente cada 10 s (429 `prueba_reciente`) y 30 por hora entre todos (429 `demasiadas_pruebas`).
   - Queda en la auditoría como `agente_ia.probado`, con el id del agente, el modelo y el resultado, también si falla por dentro (`error_interno`).
   - Su uso se mide como cualquier llamada, sin conversación. Si el modelo que respondió no tiene precio, la respuesta lo dice (`sinPrecio`) y el panel lo advierte.
9. **Ajustes fijos en toda llamada** (`AgentePreparado.ajustes`): `maxRetries: 0`, telemetría del SDK apagada (`telemetry: { isEnabled: false }`, para que el texto no salga a OpenTelemetry) y `experimental_download` que rechaza toda URL: el servidor no descarga archivos que vengan en un mensaje (SSRF), y los modelos declaran `supportedUrls: {}`. En la 5.2, `streamText` debe recibir un `onError` que loguee solo `describirFallo`: el de por defecto escribe el error completo en la consola.
10. **Lista de modelos para el panel** (agregado el 2026-12-15, context/12 B79): `gateway.modelos(proveedor)` también vive aquí porque necesita la clave descifrada, y solo el gateway la descifra. Llama a `listarModelos` de `packages/ai` (URL fija por proveedor, sin redirecciones, 10 s y 2 MB como tope) y guarda la lista 10 minutos con la huella SHA-256 de la clave; una falla se recuerda 1 minuto. Responde `ok`, `sin_clave`, `clave_rechazada` (401 o 403 del proveedor) o `no_disponible`. Detalle en docs/03 §20.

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
- La espera máxima de una llamada es acotada: 25 s por intento, hasta 3 intentos por modelo y 2 modelos, más las esperas, y siempre dentro del tiempo total (60 s por defecto; en la prueba, 11 s por intento y 25 s en total). Quien llama puede cortar antes con `AbortSignal`.
- El límite de la prueba vive en la memoria del proceso: con varias réplicas de la API, cada una tendría el suyo. Hoy hay una sola (docs/05).
