# ADR-018: Agentes del asesor, chat del cliente y set dorado

- **Estado:** Propuesta
- **Fecha:** 2026-12-13
- **Relacionado:** [ADR-011](011-sesion-del-cliente-y-su-lista.md), [ADR-013](013-configuracion-de-ia.md), [ADR-016](016-gateway-de-ia.md), [ADR-017](017-herramientas-del-asesor.md), [docs/03 §25](../03-seguridad.md), [docs/04 §2, §3 y §6](../04-agentes-ia.md), [context/12 B46 y B47](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 5.3 pide los agentes del producto (asesor, experto en repuestos, cotizador y guardián de políticas, docs/04 §2), con este criterio de aceptación: **un set dorado inicial de 30 casos con un puntaje de al menos 85 %**. Las herramientas (ADR-017) ya existen; faltaban:
- el prompt de cada agente;
- cómo se reparten el trabajo;
- el chat por el que habla el cliente;
- el historial de una conversación;
- una forma repetible de medir si una versión del prompt o del modelo es mejor o peor.

Al correr el set dorado aparecieron fallas que el prompt no resuelve solo:
- el modelo de OpenAI a veces escribe dos veces la misma respuesta;
- OpenAI guarda las respuestas por defecto;
- los ids de producto (UUIDv7 creados juntos) son casi iguales, y el modelo copia el de un vecino de la lista;
- un filtro de atributos muy estricto deja la búsqueda vacía.

## Decisión

1. **El asesor orquesta y delega.** El asesor conversa y usa las herramientas de lectura. Delega con dos herramientas propias (`crearDelegacion` en `packages/ai`):
   - `consultar_repuestos` va al experto en repuestos (`buscar_productos`, `obtener_producto`, `compatibilidad_partes`);
   - `armar_cotizacion` va al cotizador (`obtener_producto`, `disponibilidad`, `agregar_a_cotizacion`).

   Cada subagente es una llamada al gateway con su propio modelo y su prompt activo, y tiene hasta 5 pasos. El asesor tiene hasta 8. Los ids que vuelven al asesor salen de los resultados de las herramientas del subagente, no de su texto: el experto en repuestos nombra las referencias y el servidor adjunta los productos de sus resultados con esas referencias (como palabra entera, para que «PL-MS» no nombre «MS»).

   Además hay **topes por turno** (`LIMITES_TURNO`, context/12 B48): llamadas a herramientas, delegaciones y tokens del asesor y de cada subagente, y herramientas a la vez. Al llegar a uno, la herramienta responde `LIMITE` y el paso siguiente se fuerza a texto; el último paso siempre se fuerza a texto. El guardián tiene su prompt v1, pero todavía no está en el flujo: revisar la salida es la tarea 5.4.
2. **Los prompts v1 salen de context/ y docs/04.** Viven en `packages/ai/src/agentes/prompts-iniciales.ts`, con reglas comunes a todos los agentes:
   - no inventar;
   - no escribir precios ni hablar de listas;
   - citar las políticas con la herramienta;
   - dar el contacto de comercial cuando corresponde.

   `pnpm --filter @interoffice/api ia prompts-iniciales [--activar]` crea la versión 1 de cada agente que no tenga ninguna, la activa si se pide y lo deja en la auditoría con la huella del texto. Después, los cambios se hacen como versiones nuevas desde el panel (ADR-013).
3. **Chat del cliente.** `POST /api/cliente/chat` responde con el flujo de mensajes de UI del AI SDK (SSE); el id de la conversación va al inicio.
   - La conversación pertenece a la sesión: una de otra sesión, cerrada o inexistente responde 404.
   - Cada sesión tiene un solo turno a la vez (409).
   - Hay topes de mensajes por conversación y límites por sesión y por IP.
   - El turno se guarda al terminar, con los mensajes de herramientas, los subagentes y los tokens.
   - Si el cliente corta o el modelo falla (también después de un paso con herramientas), queda un turno interrumpido sin el texto a medias.
   - El flujo lleva las partes de herramientas filtradas: sin la consulta ni el texto del subagente, sin mensajes de error y, de las delegaciones, solo los productos y el carrito.
   - `iniciarTurno` vive en `packages/ai`: la API no depende del AI SDK.
4. **Historial acotado.** `rearmarHistorial` toma los últimos 12 turnos del cliente. Solo las últimas 3 respuestas llevan sus herramientas. Descarta los mensajes guardados incompletos o con un rol inesperado.
5. **Middleware de OpenAI** (`middlewareOpenAI`, en la capa del modelo, para que valga igual en el flujo, en el texto guardado y en el historial):
   - `store: false` en toda llamada a la API Responses (docs/03 §4, sin retención). El SDK pide entonces el razonamiento cifrado para no perderlo entre pasos.
   - Una sola respuesta por paso. Los modelos con fases escriben un preámbulo (`commentary`) y la respuesta (`final_answer`). Si la respuesta trae texto, el preámbulo se descarta; si viene vacía, se muestra el preámbulo.
6. **Búsqueda pensada para el asesor** (ajustes a ADR-017 §4):
   - **Código exacto.** Un producto cuyo código o referencia es exactamente el texto buscado entra siempre, aunque el tipo, la categoría o `soloDisponibles` lo dejen fuera: el cliente lo nombró. Si es uno solo, el resultado lo señala en `exacto`. Si son varios con el mismo código (context/07), el resultado trae `mismoCodigo` con un aviso de preguntar cuál, salvo que todos estén juntos en un paquete vigente.
   - **Paquetes.** Cada producto del resultado trae hasta 3 paquetes vigentes que lo incluyen, para que el asesor ofrezca el paquete.
   - **Sin atributos.** Si ningún producto tiene todos los atributos pedidos, se busca sin ellos y se avisa (`sinAtributos`), en vez de responder vacío.
   - **Palabras desconocidas.** Las palabras que no aparecen en ningún producto no cuentan para la mitad de términos que exige la búsqueda por palabras.
7. **Revisión determinista de los ids al cotizar.** Antes de delegar, `armar_cotizacion` compara la referencia que escribió el asesor en cada ítem con la del producto de su id (`referenciaCoincide`): debe compartir al menos una palabra, y toda palabra con dígitos debe estar en la referencia o en el código del producto.
   - Si no coincide y la referencia escrita es exactamente la de un solo producto, se usa ese id y se informa en `correcciones`.
   - Si no, devuelve `ENTRADA_INVALIDA` sin llamar al cotizador, para que el asesor copie el id correcto.
   - Una referencia corta (como «MS») cuenta si es exactamente la del producto, sin guiones ni espacios.
   - Dentro del cotizador, `agregar_a_cotizacion` solo acepta los ids pedidos y las variantes o paquetes que `obtener_producto` mostró para ellos con la misma referencia.
   - Si el cotizador falla después de cambiar el carrito, el asesor recibe el carrito como quedó.
8. **Set dorado y evaluador.**
   - `set-dorado.ts` tiene 30 conversaciones con lo esperado, entre ellas las trampas de docs/04 §6 (lista 2, descuento, peso máximo, entrega en 2 días, piso húmedo, kit con brazos, código duplicado).
   - `calificar.ts` es un calificador puro, sin otro modelo. Revisa las herramientas usadas, las políticas citadas, las delegaciones, los textos que deben o no aparecer y el carrito. A todo caso le aplica estas reglas: sin precios, sin porcentajes salvo el IVA, sin hablar de listas y sin turnos cortados.
   - `pnpm --filter @interoffice/api evaluar` corre cada caso en una sesión efímera por el mismo `ChatService` del cliente (`--casos`, `--concurrencia`, `--detalle`, `--sin-guardar`). La lista 2 usa un cliente de prueba ya verificado, y al terminar se borran las conversaciones, la sesión y ese cliente.
   - El resultado se guarda en `EvalRun` contra el prompt activo del asesor. Aprueba con al menos 85 %.

## Alternativas consideradas

- **Un solo agente con todas las herramientas.** Es más simple y más barato por turno, pero el prompt crece con las reglas de repuestos y de paquetes, y docs/04 pide agentes con modelos configurables por separado. La delegación permite poner un modelo más barato al cotizador.
- **Calificar con otro modelo (LLM como juez).** Mide matices, pero cuesta, varía y no es reproducible. Las reglas duras (precios, listas, carrito) se revisan mejor en código. El evaluador con rúbrica de docs/04 §6 llega en la fase 7.
- **Confiar en que el modelo copie bien los ids.** En las corridas, el modelo copió el id del vecino (BR002PP por BR006PP) varias veces. Un id equivocado pone en el carrito un producto que el cliente no pidió.
- **Ids cortos o secuenciales para el modelo.** Exigirían una tabla de traducción por conversación. La revisión por referencia resuelve el caso sin cambiar las herramientas.
- **Dejar `store` en su valor por defecto.** OpenAI guardaría 30 días el texto de los clientes, contra docs/03 §4.

## Consecuencias

- **Con el catálogo ficticio, el set dorado pasa del 85 %.** Las corridas al cerrar la tarea dieron entre 83 % y 100 %; la guardada, 100 %. El modelo varía entre corridas: una sola corrida no basta para aprobar un cambio de prompt. Hay que correrlo 2 o 3 veces.
- **Varios casos dependen del catálogo ficticio** (códigos, paquetes y estados). Con la carga real, el set dorado se revisa (context/12 B47).
- **Una corrida completa gasta unos 490 000 tokens** de gpt-5.4-mini. Se mide en `UsageEvent` como cualquier conversación, y hoy cuesta 0 porque `ModelPricing` no tiene ese modelo (B43, 5.5).
- **La revisión de ids no detecta todo.** No ve que el asesor pase el id y la referencia de un producto distinto del que pidió el cliente. Eso lo cubren el prompt y el set dorado. El cotizador ya no puede cambiar un ítem por otro producto: solo por una variante o un paquete del mismo, con la misma referencia.
- **El candado de un turno por sesión vive en la memoria del proceso.** Con más de una instancia de la API habría que moverlo a la BD o a Redis.
- **Pendiente para la 5.4:** que el guardián revise la salida, el filtro de precios y términos en el texto, quitar datos personales de los mensajes que van al proveedor y las pruebas adversariales.
