# ADR-027: Optimizador que propone cambios al prompt y los mide con el set dorado

- **Estado:** Propuesta
- **Fecha:** 2026-12-13
- **Relacionado:** [ADR-013](013-configuracion-de-ia.md), [ADR-016](016-gateway-de-ia.md), [ADR-019](019-guardarrailes-del-asesor.md), [ADR-020](020-costos-y-tope-de-gasto.md), [ADR-025](025-evaluador-asincrono.md), [ADR-026](026-set-dorado-v2-y-evaluaciones-en-ci.md), [docs/04 §6](../04-agentes-ia.md), [docs/03 §35](../03-seguridad.md), [context/12 B70](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 7.3 pide un optimizador que agrupe las fallas y **proponga** cambios de prompt o de reglas, y que cada propuesta muestre sus diferencias y las métricas del set dorado. docs/04 §6 fija la regla de aprobación: una propuesta solo se aprueba si no empeora ningún criterio crítico (exactitud y políticas) y si mejora el puntaje global. La aprobación y la publicación son de la 7.4, en el panel.

Hay tres riesgos:

- **El optimizador lee texto que escribieron los clientes** (comentarios de los 👎) y los motivos del evaluador. Alguien podría escribir un comentario que le pida meter un descuento o un teléfono en el prompt.
- **Un prompt nuevo podría quitar las reglas que protegen los precios y las políticas** (ADR-019) o agregar un precio, una garantía o un contacto inventado.
- **Medir un candidato no puede cambiar lo que ven los clientes**, ni siquiera mientras corre el set.

## Decisión

1. **Un agente más, `OPTIMIZADOR`, con su prompt versionado.** El v1 está en `packages/ai/src/agentes/optimizador.ts` y lo carga `ia prompts-iniciales`. El modelo se elige en el panel (docs/04 lo pide de gama alta). Su gasto entra en el tablero y en el tope (ADR-020), como cualquier agente.
2. **La evidencia sale de la BD y va sin datos personales.** Se toman las calificaciones del evaluador de la ventana (30 días por defecto y hasta 500) con los criterios en 2 o menos y hasta 5 motivos por criterio. También los votos 👍 y 👎, hasta 20 comentarios de 👎 (sin los suprimidos) y los casos fallidos de la última corrida guardada del set dorado (hasta 30). Se suman los prompts activos de ASESOR, REPUESTOS y COTIZADOR. Los motivos y comentarios pasan por el mismo ocultador del chat (correos y números largos) y van dentro de `<evidencia>`, que el prompt trata como dato. Sin fallas, sin 👎 y sin casos fallidos no se llama al modelo.
3. **El modelo propone cambios, no un prompt.** Responde en JSON: un diagnóstico, hasta 8 patrones y una propuesta con el agente, el tipo (`PROMPT` o `REGLA`), la justificación y de 1 a 5 cambios `buscar → reemplazar`. Zod valida la respuesta con topes de largo y el texto que se guarda se vuelve a ocultar.
4. **Los cambios se aplican en código y se rechazan en código.** `aplicarCambios` exige que cada texto buscado aparezca una sola vez y que el cambio no sea vacío ni repetido. Rechaza la propuesta si toca la sección «Reglas que nunca se rompen» o el contacto de comercial, o si agrega precios, valores en pesos, porcentajes, correos, enlaces o números largos que no estaban. También si pasa el largo máximo de un prompt o contiene algo con forma de clave. Una propuesta rechazada no corre el set ni crea nada.
5. **El candidato se mide con el set dorado sin tocar el prompt activo.** El gateway acepta prompts sustitutos por agente dentro de un `AsyncLocalStorage` (`conPromptsSustitutos`). Solo las llamadas de esa evaluación los ven: el chat de los clientes, que corre en paralelo, sigue con el activo. El set corre dos veces con el mismo modelo, primero la base (o la última corrida completa guardada con `--sin-base`) y después el candidato. La corrida del candidato se guarda en `EvalRun` a su nombre y nunca sirve de base.
6. **La regla de docs/04 §6 se calcula en código.** El candidato queda como propuesta solo si cumple todo esto:
   - las dos corridas son comparables (misma versión, misma huella y los mismos casos);
   - las dos están enteras;
   - el puntaje sube;
   - no aumentan las fallas críticas: reglas en código, guardián, lo prohibido, políticas y contacto.

   El diff de líneas, las dos corridas, los casos que empeoraron y los que mejoraron quedan en la propuesta.
7. **Nada se publica.** El candidato es una `PromptVersion` en estado `PROPUESTA`, con autor `OPTIMIZADOR` y el `evalRunId` de su corrida. La `ImprovementProposal` queda `PENDIENTE`, con su agente, el diff, la justificación, la evidencia y el `promptVersionId`. Al crearla se comprueba, con el agente bloqueado, que el prompt activo sea el mismo que se midió. El `AgentConfig` no cambia: activar es de la 7.4, con reautenticación (ADR-013). Si el candidato no mejora o su corrida falla, se borra y se audita `prompt.descartado`.
8. **Topes.** Con 10 propuestas pendientes no se pide otra. La llamada al modelo tiene 180 s. El set acepta `--tope-tokens` y `--concurrencia`. La consola `optimizar` pide `--confirmar` en producción y Ctrl+C corta las dos corridas y limpia.
9. **Se corre a mano.** `pnpm --filter @interoffice/api optimizar`; en el VPS, `node dist/optimizador/cli.js --confirmar`. docs/04 dice «semanal o manual»: la frecuencia la decide el usuario (B70). Mientras tanto no hay un job programado.

## Alternativas consideradas

- **Que el modelo escriba el prompt entero.** El diff sería todo el texto, el admin no vería qué cambió y una regla de seguridad podría desaparecer sin que nadie la note. Con cambios pequeños, cada uno se revisa en código y se lee en el diff.
- **Medir el candidato activándolo un rato.** Los clientes lo verían. El sustituto por contexto no cambia nada fuera de la evaluación.
- **Guardar todas las propuestas, mejoren o no.** El admin tendría que leer propuestas que el set ya descartó. Se guardan solo las que cumplen la regla, y las demás quedan en la auditoría.
- **Proponer cambios de modelo, FAQ o ejemplos.** La 7.3 cubre prompts y reglas. Los ejemplos llegan con la memoria de casos (7.5) y el modelo se cambia en el panel.
- **Correrlo por sí solo cada semana.** Cada corrida gasta dos veces el set dorado. Hasta que el usuario decida la frecuencia y el presupuesto (B70), se corre a mano.

## Consecuencias

- **Cuesta unas dos corridas del set dorado** (algo más de 2 millones de tokens con `gpt-5.4-mini`), más una llamada al modelo de gama alta. Con `--sin-base` es una corrida, contra una base que puede ser de otro día.
- **El puntaje varía entre corridas** (ADR-026): una propuesta puede «mejorar» por azar. El admin debería repetir la corrida antes de aprobar (7.4).
- **Sin el evaluador activo** (B68) solo cuentan los 👎 y el set dorado como evidencia.
- **Hace falta elegir el modelo del OPTIMIZADOR en el panel** y activar su prompt.
- **La 7.4 lee la propuesta**, su diff y sus métricas, y activa la `PromptVersion` con la reautenticación de siempre.
