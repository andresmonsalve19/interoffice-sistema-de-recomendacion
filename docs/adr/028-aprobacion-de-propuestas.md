# ADR-028: Aprobación de las propuestas del optimizador y volver atrás en un clic

- **Estado:** Propuesta
- **Fecha:** 2026-12-13
- **Relacionado:** [ADR-007](007-autorizacion-del-admin.md), [ADR-013](013-configuracion-de-ia.md), [ADR-026](026-set-dorado-v2-y-evaluaciones-en-ci.md), [ADR-027](027-optimizador.md), [docs/04 §6](../04-agentes-ia.md), [docs/03 §36](../03-seguridad.md), [context/12 B71](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 7.4 pide aprobar en el admin las propuestas del optimizador (7.3), publicar su `PromptVersion` y poder **volver atrás en un clic**. El optimizador deja una `ImprovementProposal` PENDIENTE con un prompt candidato en estado PROPUESTA, el diff, el prompt base (`basePromptVersionId`) y las dos corridas del set dorado. B70 (6) pidió además mostrar el diff en texto plano, publicar solo el texto que se midió, con reautenticación, rechazar si la base ya no es la activa y resaltar las líneas que tocan las políticas.

Hay tres riesgos:

- **Publicar algo distinto de lo que se midió.** La medición solo vale para un texto, un prompt base, unos modelos, los prompts de los demás agentes y una versión del set dorado. Si algo de eso cambió, el número que ve el admin ya no dice nada.
- **Dos admins, o un admin y el optimizador, al mismo tiempo.** Uno aprueba mientras otro activa a mano otra versión, o mientras el optimizador cierra otra propuesta.
- **Volver atrás a una versión que no es la que el admin cree.** Si alguien activó otra cosa entre que se cargó la página y el clic, el botón no debe adivinar.

## Decisión

1. **La API expone las propuestas en `admin-api/ia/propuestas`:**
   - el listado, filtrable por estado, de 25 en 25, de la más nueva a la más vieja, con el conteo de pendientes;
   - el detalle: diff, justificación, diagnóstico, patrones, métricas, fuentes (solo conteos), el candidato con su texto y su huella, la base, quién la revisó y, si está pendiente, su vigencia;
   - `POST :id/aprobar`, con reautenticación (ADR-007) y la huella del texto que vio el admin;
   - `POST :id/rechazar`, sin reautenticación: no publica nada.
2. **Aprobar publica el candidato con las mismas reglas que activar a mano** (`PromptsService.activarEn`): bloquea la fila, exige la huella, archiva la activa y apunta el `AgentConfig` al candidato, todo en una transacción. Activar a mano un prompt PROPUESTA sigue prohibido (409 `es_propuesta`); solo la aprobación lo puede publicar. Un prompt DESCARTADO nunca se activa.
3. **Solo se aprueba una medición vigente.** Al mostrar el detalle y otra vez al aprobar (dentro de la transacción) se comprueba que:
   - la base sigue siendo la versión ACTIVA del agente y la de su `AgentConfig` (si no, `base_cambio`);
   - la medición más vieja (la de la base, que con `--sin-base` puede ser anterior, o la propuesta) no tiene más de 30 días (`VIGENCIA_MEDICION_DIAS`, provisional, B71);
   - el candidato es del agente de la propuesta y lo escribió el optimizador;
   - la corrida del candidato existe, es de ese prompt y de ese agente, cubre el set dorado entero sin cortarse por el tope de gasto y es de la versión y la huella del set de hoy;
   - los modelos y los prompts de todos los agentes del chat son los mismos con que se midió (las firmas de `evaluacion/firmas.ts`, compartidas con el optimizador).

   Si algo falla, la respuesta es 409 `medicion_vencida` o `base_cambio` con un mensaje que dice qué hacer: rechazarla y correr el optimizador de nuevo. **No se vuelve a medir desde el panel**: medir cuesta dos corridas del set y es trabajo de la consola (B71).
4. **Los mismos candados que el optimizador.** Aprobar toma el candado `optimizador` y luego los de todos los agentes del chat en orden fijo, igual que la transacción final del optimizador (ADR-027): así nadie cambia un prompt o un modelo mientras se revisa la vigencia, y no hay bloqueos cruzados. Rechazar no revisa la vigencia: toma `optimizador` y solo el candado de su agente. Activar a mano también toma el candado del agente, de modo que no corre a la vez que una aprobación.
5. **Rechazar deja la propuesta RECHAZADA y su prompt DESCARTADO.** El texto se conserva (se puede copiar a un borrador desde la página del agente), pero no se puede activar. Una propuesta solo se revisa una vez (409 `ya_revisada`).
6. **Volver atrás en un clic.** `PromptVersion.archivadaAt` guarda cuándo se archivó cada versión; la «anterior» de un agente es la ARCHIVADA más reciente. `GET ia/prompts` la devuelve junto con la activa. `POST ia/prompts/volver-atras` recibe el agente y los ids de la activa y la anterior que ve el admin: si cualquiera ya no coincide, responde 409 `version_cambio` y no hace nada. Volver atrás es una activación más, con reautenticación y con la huella del contenido de la versión anterior, así que la que estaba activa queda archivada y se vuelve la nueva «anterior»: un segundo clic deshace el primero.
7. **El panel muestra la evidencia y no decide por el admin.**
   - El diff va en texto plano, una línea por renglón, con «+» y «−» y su nombre para el lector de pantalla.
   - Las líneas agregadas que tocan las políticas (las marca la API con `tocaPoliticas`) llevan una etiqueta visible «Toca las políticas» y un aviso arriba: el prompt no puede cambiar ni resumir las políticas, el agente las cita con su herramienta.
   - Se ven las métricas del prompt activo y del candidato, los casos que mejoraron y empeoraron, los patrones y de dónde salió la evidencia.
   - Aprobar y rechazar piden confirmación; si la medición no está vigente, el botón de aprobar no aparece y se explica por qué.
   - La página del agente tiene «Volver a la versión N», con confirmación.
8. **La evidencia se valida al leerla.** Los patrones, las métricas y las fuentes que guardó el optimizador pasan por esquemas Zod antes de salir al panel: solo salen los campos esperados, y si la evidencia no tiene la forma esperada, el detalle la muestra vacía en vez de fallar. El panel marca la justificación y el diagnóstico como «texto escrito por la IA».
9. **Auditoría.** Aprobar deja `prompt.archivado`, `prompt.activado`, `agente_ia.prompt_cambiado` y `propuesta.aprobada`. Rechazar deja `prompt.descartado` y `propuesta.rechazada`. Volver atrás deja las tres de la activación y `prompt.vuelto_atras` sobre la versión a la que se vuelve, con su estado antes y después. `ImprovementProposal` entra en `CAMPOS_AUDITABLES` solo con su agente, su estado y sus versiones: el diff y la justificación no se copian a la auditoría.

## Alternativas consideradas

- **Volver a medir al aprobar.** Daría números frescos, pero una aprobación tardaría minutos y gastaría dos corridas del set desde el panel. Se prefirió rechazar y volver a correr el optimizador desde la consola.
- **Volver atrás por id, sin comprobar la activa.** Un clic sobre una página vieja podría deshacer el cambio de otro admin sin que nadie lo note.
- **Aprobar sin reautenticación**, como rechazar. Publicar cambia lo que leen los clientes; igual que activar a mano (ADR-013), exige confirmar la identidad.

## Consecuencias

- Lo que se publica es exactamente el texto que se midió, sobre la base que se midió y con la misma configuración. Si el mundo cambió, el admin lo ve antes de aprobar y la API lo vuelve a comprobar al aprobar.
- Volver atrás no necesita saber de propuestas: sirve también para deshacer una activación manual.
- Una propuesta vieja o sobre una base que cambió no se puede «refrescar»: se rechaza y el optimizador propone de nuevo. Es más caro, pero no deja aprobar con números de otra configuración.
- La ventana de 30 días y la semántica de volver atrás (alternar entre las dos últimas, no recorrer el historial) quedan por confirmar con el uso (B71). Para ir a una versión más vieja sigue el botón «Volver a esta versión» de cada archivada.
- Alternar puede volver a publicar un prompt del optimizador que ya se había retirado. Se acepta: la confirmación dice quién escribió la versión y cuándo se retiró, y avisa si la escribió la IA.
- La firma de la configuración compara proveedor y modelo de cada agente, pero no la temperatura, el máximo de tokens ni el modelo de respaldo (B71).
- Las versiones archivadas antes de la columna `archivadaAt` la toman de la auditoría (`prompt.archivado`) con una migración de relleno; las que no aparecen ahí quedan sin fecha y no cuentan como «anterior».
