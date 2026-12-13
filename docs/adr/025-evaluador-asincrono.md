# ADR-025: Evaluador asíncrono de las conversaciones

- **Estado:** Propuesta
- **Fecha:** 2026-12-13
- **Relacionado:** [ADR-015](015-conversaciones-y-auditoria-en-el-panel.md), [ADR-016](016-gateway-de-ia.md), [ADR-018](018-agentes-y-set-dorado.md), [ADR-019](019-guardarrailes-del-asesor.md), [ADR-020](020-costos-y-tope-de-gasto.md), [docs/04 §6](../04-agentes-ia.md), [docs/03 §33](../03-seguridad.md), [context/12 B67](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 7.1 pide que un agente califique cada conversación con la rúbrica de docs/04 §6. Es la entrada del bucle de mejora: el optimizador (7.3) agrupa las fallas que etiqueta y el admin aprueba sus propuestas (7.4). El panel ya tenía `Conversation.puntaje` y `Conversation.resumen` (tarea 4.6), pero nada los llenaba. Faltaba decidir:

- cuándo se da por terminada una conversación, si el chat no tiene un botón de cierre;
- dónde corre el evaluador y cómo se evita calificar dos veces la misma conversación;
- qué ve el proveedor de IA de la conversación del cliente;
- cómo convive con la supresión de datos (§22) y con el tope de gasto (ADR-020).

## Decisión

1. **Una conversación termina por inactividad.** Se califica cuando su último mensaje tiene más de 30 minutos y menos de 7 días, tiene al menos un mensaje del cliente y uno del asesor, y no está suprimida (`Conversation.suprimidaAt` vacío; la anonimización lo llena). Si después llega un mensaje nuevo, se vuelve a calificar entera. Los valores son provisionales (B67).
2. **Corre dentro de la API, apagado por defecto.** `EvaluadorService` hace una pasada cada 5 minutos solo con `EVALUADOR_ACTIVO=si`. La API ya tiene el gateway, las claves descifradas y el tope de gasto; el worker no tiene nada de eso. También se corre a mano con `pnpm --filter @interoffice/api calificar` (en producción exige `--confirmar`).
3. **La calificación queda en `ConversationEval`**, una por conversación: estado (`EN_CURSO`, `CALIFICADA`, `FALLIDA`), los 7 criterios de 0 a 5 (con un `CHECK` en la BD), el puntaje global de 0 a 100, el porqué de cada criterio, las señales, el prompt, el proveedor y el modelo. El puntaje y el resumen se copian a `Conversation` sin tocar su `updatedAt`, para que el panel siga ordenando por la última actividad.
4. **La toma es atómica.** Una sola sentencia elige hasta 10 conversaciones y las marca `EN_CURSO` con `INSERT … ON CONFLICT DO UPDATE … WHERE`. Solo actualiza si la fila sigue como se vio al elegirla (mismo `updatedAt`), así dos instancias de la API no toman la misma ni pisan una calificación recién guardada. Una toma que lleva más de 15 minutos se puede retomar. Se califican 2 a la vez, con 90 s de plazo cada una.
5. **El modelo lee una transcripción, no los datos.** `transcripcionParaEvaluar` arma «Cliente:» y «Asesor:», con las herramientas usadas, las delegaciones y lo que corrigió el guardián en cada respuesta. A los mensajes del cliente y a los del asesor se les quitan los correos y los números largos con el mismo ocultador del chat (que conserva los códigos de producto), y todo va dentro de `<conversacion>` como dato. Cada mensaje va en una sola línea: los saltos se cambian por « / », se quitan los caracteres de control y los signos `<` y `>` se cambian por ‹ y ›, para que nadie pueda fingir una línea «Asesor:» ni cerrar la etiqueta. Los motivos y el resumen que devuelve el modelo también pasan por el ocultador antes de guardarse. Si es muy larga se omite lo más antiguo (120 mensajes o 60.000 caracteres) y se dice.
6. **La respuesta se valida en código.** `leerCalificacion` exige el JSON exacto con Zod: los 7 criterios con un entero de 0 a 5 y un motivo corto, las dos señales que juzga el modelo y un resumen. El puntaje global lo calcula el código (el promedio llevado a 0–100). Una respuesta inválida, un fallo del proveedor o el fin del plazo cuentan como intento fallido y fijan `proximoIntentoAt` 1 hora después; tras 3 seguidos sobre los mismos mensajes se deja de intentar hasta que llegue uno nuevo. Lo que no es culpa de la conversación (cambió mientras se calificaba, el tope de gasto, la pasada cortada o el apagado de la API) suelta la toma sin contar el intento y se puede retomar en la próxima pasada.
7. **Las señales se miden en código** cuando se puede: votos 👍 y 👎, si hubo cotización, turnos del cliente, turnos hasta la primera recomendación, cuántas veces dijo «no encontré», respuestas interrumpidas y hallazgos del guardián. El modelo solo juzga las preguntas repetidas y el abandono.
8. **La supresión gana.** Al guardar, la transacción pone la conversación en fila (`FOR UPDATE`) y compara una huella de los mensajes con la que se leyó: si cambiaron (llegó un mensaje o se anonimizó), no guarda. La anonimización de un cliente pone en fila sus conversaciones en el mismo orden y borra los motivos de sus calificaciones; deja los puntajes.
9. **El gasto es del evaluador.** Cada llamada queda en `UsageEvent` con el agente `EVALUADOR` y la conversación. Respeta el tope mensual: si la IA está detenida no corre, y si el tope corta una llamada se suelta el resto del lote. Además tiene su propio cupo para no comerse el presupuesto del asesor: no toma nada si el gasto del mes llega al 80 % del tope ni pasa de 300 llamadas al día (valores provisionales, B68). No cuenta en el cupo diario del cliente, que ahora suma solo al asesor, repuestos, cotizador y guardián.
10. **El panel muestra la rúbrica.** El detalle de una conversación trae cada criterio con su puntaje, su motivo y si es crítico; los puntajes de 2 o menos se marcan como falla. También el estado, el proveedor y el modelo de la última calificación, el error en palabras con lo que sigue y si los motivos se borraron por una supresión.
11. **Se apaga antes que la BD.** El servicio deja de tomar y aborta lo que esté calificando en `beforeApplicationShutdown`, que Nest corre antes de que se cierre Prisma; así alcanza a soltar las tomas con el código `CANCELADA`.

## Alternativas consideradas

- **Calificar al cerrar la sesión.** La sesión dura hasta 12 horas y muchas personas cierran la pestaña sin salir; la inactividad no depende de que alguien pulse algo.
- **Un job del worker (pg-boss).** El worker no tiene el gateway, las claves ni el tope; llevarlos allí duplica la configuración de la IA en otro contenedor. Una pasada con toma atómica en la API basta para el volumen esperado.
- **Calificar en línea, al terminar cada respuesta.** Suma costo y latencia a cada turno y califica conversaciones a medias.
- **Que el modelo calcule el puntaje global.** Un número que sale del texto del modelo no se puede confiar; el promedio se calcula en código.
- **Mandar la conversación sin ocultar.** El evaluador no necesita los correos ni los documentos del cliente para calificar.

## Consecuencias

- **El puntaje es una opinión de otro modelo.** Sirve para encontrar conversaciones a revisar y para comparar versiones, no como verdad. Varía entre corridas y entre modelos: un cambio de modelo del evaluador cambia la escala.
- **Un cliente puede escribir texto que intente torcer su propia calificación.** El prompt le dice al modelo que la conversación es un dato y el código valida la forma, pero el contenido de los motivos y el puntaje pueden quedar sesgados. Solo afecta las métricas, nunca lo que ve un cliente ni un precio (docs/03 §33).
- **Cuesta tokens por cada conversación.** Con el modelo más barato el costo por conversación es pequeño, pero se mide en el tablero como `EVALUADOR`.
- **Necesita configuración**: el modelo del agente EVALUADOR en el panel y su prompt activo (`prompts-iniciales --activar`). Sin ellos, la pasada no hace nada y lo dice una vez en el log.
- **Los valores son provisionales** (B67 y B68).
- **No se activa en producción hasta resolver B68**: la finalidad de evaluación ante la Ley 1581 y cuánto tiempo se guardan los resúmenes y los motivos.
- **La imagen Docker de la API debe reconstruirse** para tener el evaluador.
