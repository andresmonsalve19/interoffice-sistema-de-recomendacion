# ADR-013: Configuración de IA en el panel: claves cifradas, modelo por agente y prompts versionados

- **Estado:** Propuesta
- **Fecha:** 2026-12-12
- **Relacionado:** [ADR-003](003-modelo-de-datos-y-migraciones.md), [ADR-007](007-autorizacion-del-admin.md), [docs/03 §20](../03-seguridad.md), [docs/04](../04-agentes-ia.md), [context/12 B40](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 4.4 deja configurar desde el panel lo que el gateway de IA de la fase 5 va a usar. Son tres cosas:

- la clave de cada proveedor (OpenAI, Anthropic y Google);
- el proveedor, el modelo, la temperatura y el tope de tokens de cada uno de los seis agentes de docs/04;
- el texto del prompt de cada agente.

El criterio de la tarea es que **la clave nunca llega al navegador**. Las tablas `AIProviderConfig`, `AgentConfig` y `PromptVersion` ya existían desde la migración inicial (ADR-003). `apiKeyEnc` está entre las columnas que Prisma omite siempre.

## Decisión

1. **La clave solo entra.**
   - `POST admin-api/ia/claves` la recibe, la cifra con la llave maestra (AES-256-GCM, la misma de los secretos TOTP) y guarda `last4` y `keyVersion`.
   - El dato adicional autenticado es `AIProviderConfig:apiKeyEnc:<id>`: un cifrado copiado a otra fila no se descifra.
   - Ninguna respuesta, error de validación ni registro de auditoría lleva la clave. El panel solo muestra «Termina en …».
   - El campo del panel muestra puntos sin ser de contraseña, para que el gestor de contraseñas del navegador no ofrezca guardar la clave; no autocompleta ni corrige, y su valor se borra del estado cuando la API la guardó.
   - El panel recuerda revocar la clave anterior en la consola del proveedor.
2. **Una clave activa por proveedor, y la anterior se borra.** Guardar una clave nueva desactiva la anterior y deja su cifrado vacío en la misma transacción. Quitar una clave hace lo mismo. Queda la fila (proveedor, `last4`, quién y cuándo) como historial, y el panel muestra las últimas 20.
3. **Reautenticación para lo que cambia a quién se mandan las conversaciones o cuánto cuestan.** La piden guardar o quitar una clave, activar un prompt, configurar un agente por primera vez, cambiar su proveedor o modelo y subir su tope de tokens. Cambiar la temperatura, bajar el tope y editar borradores no la piden, pero quedan en la auditoría con antes y después.
4. **Prompts versionados e inmutables.**
   - Cada cambio es una versión nueva, numerada por agente. Solo un `BORRADOR` se edita o se borra.
   - Activar uno archiva la versión activa y apunta la configuración del agente a la nueva, todo en una transacción con la fila bloqueada (`FOR UPDATE`). La base garantiza una sola activa por agente.
   - **Activar manda la huella SHA-256 del texto que se revisó**; si el borrador cambió en otra pestaña, la API responde 409 y el panel lo vuelve a mostrar.
   - Crear, activar y configurar toman un candado por agente (`pg_advisory_xact_lock`): el prompt atado a la configuración es siempre el activo.
   - «Volver a esta versión» activa una archivada.
   - Una `PROPUESTA` del optimizador (fase 7, tarea 7.3) no se activa desde aquí: pasará por la evaluación del set dorado.
   - La auditoría guarda la huella SHA-256 del texto, no el texto.
   - El texto no puede llevar algo con forma de clave de API, ni pasar de 30 000 caracteres o 60 000 bytes; hay un tope de 50 borradores por agente.
5. **El gateway descifra en el servidor.** `ClavesService.claveActiva(proveedor)` es la única salida de la clave en claro, para la fase 5. Si la clave se cifró con otra versión de la llave maestra, falla con un mensaje que pide volver a guardarla; el panel la marca y no cuenta como clave del proveedor.
6. **El nombre del modelo no cambia la URL.** Se valida según el proveedor: sin barras para OpenAI y Anthropic; para Google, `models/` o `tunedModels/` opcionales y nada más; nunca `..`. Los rangos propios de cada proveedor (la temperatura de Anthropic va de 0 a 1) los aplica el gateway.

## Alternativas consideradas

- **Guardar las claves en variables de entorno del VPS:** descartada. docs/01 pide gestionarlas desde el admin, y cambiar una obligaría a reiniciar contenedores y entrar al servidor.
- **Conservar el cifrado de las claves anteriores para poder volver a ellas:** descartada. Una clave reemplazada suele ser una clave comprometida o rotada, y guardarla solo amplía lo que se pierde si se filtra la base.
- **Probar la clave contra el proveedor al guardarla:** pospuesta. Mandaría la clave a un tercero desde el flujo del panel, con costos y errores que aún no se manejan. Se hará con el gateway de la fase 5.
- **Editar el prompt activo en su lugar:** descartada. Sin versiones no hay forma de volver atrás ni de saber con qué texto respondió la IA en una conversación pasada.

## Consecuencias

- Al rotar la llave maestra (`MASTER_KEY_VERSION`), las claves de IA se deben volver a guardar; el gateway falla con un mensaje claro hasta entonces.
- Se pierde la clave anterior: si la nueva no sirve, hay que pegar otra vez la vieja desde el proveedor.
- El registro de cada uso de una clave queda para el gateway de la fase 5.
- Si se borra el borrador más reciente, su número de versión se vuelve a usar en el siguiente. La auditoría distingue las dos por su id y su huella.
- Salir de la página con un clic en el menú no avisa de un borrador sin guardar (Next no tiene un evento para eso); cerrar o recargar la pestaña sí, y cambiar de versión dentro de la página se bloquea.
