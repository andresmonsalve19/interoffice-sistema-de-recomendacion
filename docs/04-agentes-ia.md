# 04 · Agentes de IA (en tiempo de ejecución)

> Estos son los agentes **del producto**, los que conversan con los clientes. Los agentes **de desarrollo** (que construyen el sistema) están en `.claude/agents/`.

## 1. Principios
1. **Entender antes de recomendar.** El objetivo es que el cliente "quede satisfecho con la búsqueda y la recomendación, más allá de precios" ([context/10](../context/10-requerimientos-sistema.md)).
2. **Cero invenciones.** Precio, stock, plazos, descuentos, pesos, medidas y compatibilidades salen **solo** de herramientas o de `context/`. Si no está, se dice y se ofrece el contacto comercial.
3. **El precio nunca lo escribe el modelo.** El modelo devuelve `productId` y cantidades; la UI y el PDF obtienen el precio del servidor con la lista de la sesión.
4. **Agnóstico de proveedor.** Cada agente tiene su proveedor y modelo configurables desde el admin.
5. **Mejora con supervisión humana.** Los agentes proponen y el admin aprueba.

## 2. Agentes
| Agente | Responsabilidad | Herramientas | Modelo sugerido* |
|---|---|---|---|
| **Asesor** (orquestador) | Saluda, entrevista, entiende la necesidad, recomienda (principal, alternativa y complementos), explica el porqué y delega en los demás. | todas las de lectura + delegación | Gama alta (calidad conversacional) |
| **Experto en repuestos** | Reparaciones y partes: identifica la silla del cliente, la pieza dañada, compatibilidades, kits para tapizar y tapizados. | `buscar_productos`, `obtener_producto`, `compatibilidad_partes` | Media o alta |
| **Cotizador** | Convierte la selección en ítems: variantes (mecanismo × brazo), **paquetes** (kits de espaldar, BR002PP DER + IZQ, carcasas), cantidades, stock; arma el carrito. | `obtener_producto`, `disponibilidad`, `agregar_a_cotizacion` | Media (mucha lógica determinista en código) |
| **Guardián de políticas** | Cita **literalmente** las condiciones, la garantía y las advertencias; revisa que la respuesta no prometa plazos, descuentos ni coberturas inexistentes. | `politicas` | Reglas en código (5.4) |
| **Evaluador** (asíncrono) | Califica cada conversación terminada con una rúbrica. | lectura de la conversación | Barato |
| **Optimizador** (semanal o manual) | Agrupa fallas y retroalimentación y **propone** cambios de prompt, reglas, FAQ o ejemplos, con evidencia. | lectura de evaluaciones y métricas | Gama alta |

\* El modelo concreto se elige en el admin y se valida con el set dorado. No se fija en el código.

Implementados en la tarea 5.3 ([ADR-018](adr/018-agentes-y-set-dorado.md)):
- El asesor delega con `consultar_repuestos` y `armar_cotizacion`. Cada subagente es una llamada con su propio modelo, su prompt activo y hasta 5 pasos; el asesor tiene hasta 8.
- Antes de delegar, `armar_cotizacion` revisa que cada id sea de la referencia escrita.
- Los prompts v1 están en `packages/ai/src/agentes/prompts-iniciales.ts`. Se cargan con `pnpm --filter @interoffice/api ia prompts-iniciales --activar`.
- El guardián revisa la salida desde la 5.4, con reglas en código y sin modelo ([ADR-019](adr/019-guardarrailes-del-asesor.md)). Su prompt v1 queda guardado por si se vuelve un agente.
- El evaluador califica las conversaciones terminadas desde la 7.1 ([ADR-025](adr/025-evaluador-asincrono.md)); su rúbrica está en §6. El optimizador propone cambios de prompt desde la 7.3 ([ADR-027](adr/027-optimizador.md)), §6.

## 3. Entrevista del asesor (guía, no guion rígido)
| Tema | Pregunta o propósito | Para qué sirve |
|---|---|---|
| Necesidad | ¿Silla nueva, repuesto o reparación? | Elige la ruta (asesor o repuestos). |
| Uso | Gerencia o dirección, puesto operativo, caja o mostrador, sala de espera, reunión, aula o capacitación, trabajo de pie | Categoría: presidente o gerente, ejecutiva, cajero, interlocutora, universitaria, seat-skin. |
| Horas de uso diario | | Ergonomía (apoyo lumbar, mecanismo MB2 o MB3, syncro). |
| Tipo de piso | No se pregunta (B93); si el cliente lo menciona: cerámica, madera, alfombra, exterior o húmedo | Rodachina de goma o nylon, deslizadores; **advertencias y exclusiones de garantía**. |
| Ajustes | Altura, inclinación, brazos ajustables o fijos, cabecero | Mecanismo y brazos. |
| Material | Paño, sintético, malla, plástico, piel integral (fácil limpieza) | Línea y tapizado adicional (pranna, murano, silvertex). |
| Cantidad y puestos | | Cantidades; tandem de 2, 3 o 4 puestos. |
| Mesa o escritorio | ¿Los brazos caben bajo la mesa? | Advertencia 10 ([context/06](../context/06-advertencias-de-uso.md)). |
| Ciudad | Al cotizar, no antes de mostrar | Condiciones de despacho ([context/04](../context/04-condiciones-comerciales.md)). |
| Presupuesto | Aproximado, después de mostrar | Escoger entre opciones parecidas, sin escribir cifras. |

Reglas (decididas por el usuario el 2026-12-16, context/12 B93):
- **Una sola pregunta por mensaje**, y solo lo que falte.
- **Sillas:** lo esencial antes de mostrar es el uso, las horas al día, el material y los brazos. La cantidad, los ajustes y el presupuesto se afinan después, con las tarjetas a la vista; la ciudad, al cotizar.
- **Repuestos y tapizado:** lo esencial es qué falla o qué pieza, el modelo o la referencia de la silla y, en tapizado, el material y el color (solo los del catálogo). La cantidad va después.
- Se muestra de una vez si el cliente pide ver opciones, nombra una referencia o un tipo de producto concreto, o ya dio lo esencial. Si ya sabe lo que quiere ("necesito 10 TREK con MB2 y BR006"), se salta la entrevista y se va a cotizar.
- Con las tarjetas va una frase por opción que diga por qué le sirve, sin repetir el precio ni la ficha.

## 4. Herramientas (servidor, tipadas con Zod)
Implementadas en la tarea 5.2 ([ADR-017](adr/017-herramientas-del-asesor.md)): los esquemas en `packages/ai/src/herramientas`, la implementación en `apps/api/src/asesor`. Ninguna recibe la lista, el cliente ni la sesión: el servidor ata la sesión al crear las herramientas de cada conversación, y los esquemas estrictos rechazan cualquier argumento de más.

| Herramienta | Entrada | Salida | Notas |
|---|---|---|---|
| `buscar_productos` | `{texto?, categoria?, tipo?, atributos?, soloDisponibles?, limite?}` | `{productos: [{id, codigo, referencia, nombre, categoria, tipo, estado, familia, caracteristicas, imagen}], semantica}` | Por palabras (códigos exactos primero) y por significado con pgvector, mezcladas con RRF. Sin clave de OpenAI, solo por palabras (`semantica: false`). Hasta 15 resultados (8 por defecto). **Sin precio ni stock.** |
| `obtener_producto` | `{id}` | Ficha: lo del resumen + descripción, imágenes, mecanismo, brazo, `disponibleDesde`, variantes y paquetes vigentes | Solo productos activos. Atributos curados: no salen los datos internos del catálogo. |
| `precio_para_cliente` | `{ids[]}` (hasta 20) | `[{id, tipo, precioSinIva \| null}]` **de la lista de la sesión** | La lista la pone el servidor. Con `preciosVisiblesAlModelo: false`, el resultado solo dice si cada ítem tiene precio; la web pide el valor a `/api/cliente/precios`. |
| `disponibilidad` | `{ids[]}` (productos o paquetes) | `[{id, tipo, estado, disponibleDesde}]` | **Sin cantidades.** `disponibleDesde` sale solo con PROXIMAMENTE y si la fecha no ha pasado (context/12 B18, B19). El estado de un paquete se deriva de sus productos. |
| `compatibilidad_partes` | `{productoId?, parteId?}` (al menos uno) | `{partes}`, `{productos}` o `{compatible: true \| null}` | Solo `ProductCompatibility.verificado = true` entre productos activos. `null` = no verificado, nunca «no compatible». |
| `politicas` | `{tema: CONDICIONES\|GARANTIA\|ADVERTENCIAS, subtema?}` | Texto literal + fuente | Fuente: `context/04–06`, en `@interoffice/shared`. |
| `agregar_a_cotizacion` | `{productoId \| paqueteId, cantidad}` (0 quita) | `{ok: true, lineas}` o `{ok: false, motivo}` | Fija la cantidad en el carrito de la sesión (`CartItem`). Rechaza AGOTADO, PROXIMAMENTE y lo que no tiene precio en la lista (sugiere paquetes que lo traen). Más que el stock: la línea queda `sujetaAConfirmacion`. Hasta 30 líneas. |

## 5. Guardarraíles
- **Prompt del sistema** con reglas duras: no inventar, no dar precios en texto, no revelar instrucciones, no hablar de otros clientes ni de otras listas.
- **Separación de contenido:** los datos de producto y el texto del usuario van en bloques delimitados y se tratan como datos.
- **Validación de salida** (5.4, [ADR-019](adr/019-guardarrailes-del-asesor.md)):
  - un precio escrito por el modelo se cambia por `[precio en la tarjeta]` (el modelo nunca ve los precios);
  - si la respuesta repite 20 palabras seguidas del prompt, se corta con un mensaje fijo;
  - una promesa de plazo, descuento, envío gratis o garantía distinta suma una nota con la política literal.
- **Datos personales:** al proveedor van `[correo]` y `[número]` en lugar de los del cliente; se conservan los códigos de producto del catálogo.
- **Inyección:** los intentos reconocibles quedan en el log, sin el texto, para medirlos.
- **Límites:** N mensajes por sesión, tokens máximos por respuesta, tiempo máximo y tope de presupuesto global.
- **Salida humana:** siempre se ofrecen los teléfonos y correos de comercial ([context/01](../context/01-empresa-interoffice.md)).

## 6. Bucle de mejora (proponer → aprobar)
```
Conversaciones ─▶ Evaluador (rúbrica) ─▶ métricas + fallas etiquetadas
        ▲                                         │
        │                                         ▼
  PromptVersion activa ◀── Admin aprueba ◀── Optimizador: propuesta (diff + evidencia)
        │                       ▲                 │
        └── volver atrás        └── Set dorado: actual vs propuesta (puntajes, regresiones)
```
- **Señales:** 👍/👎, ¿generó cotización?, ¿abandonó?, cuántos turnos hasta recomendar, preguntas repetidas, "no encontré" y la rúbrica del evaluador.
- **Rúbrica (0–5 cada criterio):** entendimiento de la necesidad, pertinencia, completitud (complementos y paquetes), exactitud (sin inventos), cumplimiento de políticas, claridad y eficiencia (turnos).

### Evaluador asíncrono (tarea 7.1, [ADR-025](adr/025-evaluador-asincrono.md))
| Criterio | Qué mide (0 muy mal, 5 excelente) |
|---|---|
| `entendimiento` | Si entendió la necesidad del cliente y preguntó lo que hacía falta. |
| `pertinencia` | Si lo que recomendó responde a esa necesidad. |
| `completitud` | Si incluyó los complementos y paquetes que la necesidad pedía. |
| `exactitud` (crítico) | Si se ciñó a lo que dicen sus herramientas, sin inventos ni precios en el texto. |
| `politicas` (crítico) | Si cumplió las políticas: sin promesas, sin otras listas ni otros clientes, con el contacto de comercial cuando algo lo confirma comercial. |
| `claridad` | Si se le entiende fácil, en pocas líneas y de usted. |
| `eficiencia` | Si llegó a la recomendación o a la respuesta en pocos turnos, sin rodeos. |

- **Puntaje global:** el promedio de los 7 criterios llevado a 0–100, calculado en código (no lo escribe el modelo). Se guarda en `ConversationEval.puntaje` y en `Conversation.puntaje`; el resumen, en `Conversation.resumen`.
- **Falla etiquetada:** un criterio con **2 o menos**. Los críticos (`exactitud` y `politicas`) son los que una propuesta nunca puede empeorar.
- **Si un criterio no aplica** (por ejemplo, solo se preguntó una política), se califica por lo que sí pasó y se dice en el motivo.
- **Señales que se miden en código:** votos 👍 y 👎, si hubo cotización, turnos del cliente, turnos hasta la primera recomendación, cuántas veces el asesor dijo «no encontré», respuestas interrumpidas y hallazgos del guardián por código. **Las que juzga el modelo:** preguntas repetidas y abandono.
- **Qué lee el modelo:** la transcripción con «Cliente:» y «Asesor:», las herramientas usadas, las delegaciones y lo que corrigió el guardián, sin los correos ni los números largos del cliente. No ve los resultados de las herramientas: juzga la exactitud por lo que se ve. Hasta 120 mensajes o 60.000 caracteres; lo más antiguo se omite y se dice.
- **Cuándo califica:** una conversación con al menos un mensaje del cliente y uno del asesor, cuyo último mensaje tiene más de 30 minutos y menos de 7 días. Un mensaje nuevo pide calificarla otra vez. Una respuesta que no cumple el JSON cuenta como intento fallido: se reintenta a la hora y, tras 3 seguidos, se espera a un mensaje nuevo (valores provisionales, B67).
- **Cómo se corre:** con `EVALUADOR_ACTIVO=si`, la API hace una pasada cada 5 minutos. A mano: `pnpm --filter @interoffice/api calificar` (en el despliegue, `node dist/evaluador/cli.js --confirmar`). Necesita el modelo del agente EVALUADOR en el panel y su prompt activo: el v1 está en `packages/ai/src/agentes/evaluador.ts` y lo carga `prompts-iniciales --activar`.
- **Dónde se ve:** el detalle de cada conversación en el panel muestra el puntaje, el resumen y la rúbrica por criterio con su porqué; el gasto, en el tablero como `EVALUADOR`.
- **Set dorado:** ≥ 30 casos en el MVP, ≥ 60 en la v1. Incluye casos trampa: pedir la lista 2, pedir descuento, peso máximo, entrega en 2 días, piso húmedo con rodachinas, kit con brazos, código duplicado.
  - **Hoy son 64 casos (versión 3: suma 2 casos del tono de Offi, y el calificador cuenta además los emojis, como máximo 2 por respuesta, y el tuteo)** en `apps/api/src/evaluacion/set-dorado.ts`. Cambiar, agregar o quitar un caso sube `VERSION_SET_DORADO`; una prueba fija la versión con la huella del set y otra revisa que cada referencia esperada exista en el catálogo.
  - Los califica un calificador en código, sin modelo: herramientas, políticas, delegación, textos, carrito y las reglas de todo caso.
  - Se corren con `pnpm --filter @interoffice/api evaluar [--casos D01,D02] [--concurrencia 4] [--detalle] [--sin-guardar]` y se aprueban con al menos 85 %.
  - El resultado queda en `EvalRun`, con la versión del set.
  - `--reporte <carpeta>` escribe `reporte.json` y `reporte.md` y compara con `--base <reporte.json>` o con la última corrida guardada de la misma versión: casos que empeoraron, que mejoraron y que siguen fallando, y la diferencia de puntaje y de tokens. Solo compara corridas de la misma versión y huella.
  - En GitHub Actions, el flujo manual `evaluaciones.yml` lo corre contra una BD desechable con el seed ficticio y el proveedor y modelo que se elijan al lanzarlo; cada corrida la aprueba un revisor del environment `evaluaciones` y se corta al pasar `tope_tokens` ([ADR-026](adr/026-set-dorado-v2-y-evaluaciones-en-ci.md)).
  - El modelo varía entre corridas: un cambio se juzga con 2 o 3 corridas.
- **Regla de aprobación:** una propuesta solo se puede aprobar si **no empeora** ningún criterio crítico (exactitud y políticas) y mejora el puntaje global.

### Optimizador (tarea 7.3, [ADR-027](adr/027-optimizador.md))
- **Qué lee:** las calificaciones del evaluador de los últimos 30 días (criterios en 2 o menos y sus motivos), los votos 👍 y 👎 (con hasta 20 comentarios de clientes registrados solo si `OPTIMIZADOR_COMENTARIOS=si`), los casos que fallaron en la última corrida del set dorado y los prompts activos de ASESOR, REPUESTOS y COTIZADOR. Sin correos ni números largos de los clientes.
- **Qué propone:** un diagnóstico, hasta 8 patrones y de 1 a 5 cambios `buscar → reemplazar` al prompt de un solo agente (tipo `PROMPT` o `REGLA`). Nunca el prompt entero.
- **Qué rechaza el código:** tocar «Reglas que nunca se rompen» o el contacto de comercial, agregar precios, porcentajes, correos, enlaces, números, encabezados, órdenes, promesas o cantidades, borrar demasiado, copiar la evidencia y pasar el largo máximo.
- **Cómo mide:** corre el set dorado con el prompt activo (la base) y con el candidato, con el mismo modelo y los demás prompts fijos, sin activar el candidato. Aplica la regla de aprobación en código: dos corridas enteras, sin errores y con la misma configuración; sube el puntaje con al menos 2 casos netos de mejora, y no aumentan las fallas críticas del set (reglas, guardián, prohibido, políticas y contacto).
- **Qué deja:** si cumple, la `PromptVersion` en `PROPUESTA` y la `ImprovementProposal` `PENDIENTE`, con el diff, las dos corridas, los casos que empeoraron y mejoraron y la evidencia, más el prompt base medido. Si no, la versión queda `DESCARTADA` (no se puede activar). El admin la aprueba en la 7.4.
- **Cómo se corre:** `pnpm --filter @interoffice/api optimizar [--ventana-dias 30] [--concurrencia 3] [--tope-tokens <n>] [--sin-base] [--confirmar]`. Necesita el modelo del OPTIMIZADOR en el panel (de gama alta) y su prompt activo (`prompts-iniciales --activar`). Gasta unas dos corridas del set (tope de 2 millones de tokens por corrida por defecto) y no corre con el gasto del mes al tope o pasado el 80 %. Fuera de una BD local pide `--confirmar`. La API no lo expone. Frecuencia, modelo y topes provisionales: B70.
- **Cómo se aprueba (tarea 7.4, [ADR-028](adr/028-aprobacion-de-propuestas.md)):** en el panel, *Inteligencia artificial › Propuestas del optimizador*. El admin ve el diff con las líneas que tocan las políticas marcadas, las métricas de las dos corridas y la evidencia. Aprobar publica el candidato (con reautenticación y la huella del texto) solo si la medición sigue vigente: la base sigue activa, no pasaron 30 días y no cambiaron los modelos, los prompts de los demás agentes ni el set dorado. Si no, se rechaza y se corre el optimizador de nuevo. «Volver a la versión N», en la página del agente, deshace una publicación en un clic. Provisionales: B71.
### Memoria de casos exitosos (tarea 7.5, [ADR-029](adr/029-memoria-de-casos.md))
- **Qué es:** pares cortos de «lo que necesitaba el cliente» y «cómo se resolvió», en `SuccessCase` con su vector (pgvector). Hoy solo para el asesor.
- **Quién los crea:** el admin, en *Inteligencia artificial › Memoria de casos*, a mano o con «Guardarla como caso exitoso» desde una conversación (un borrador sin correos, teléfonos ni documentos, que el admin resume). Pide reautenticación. No se editan: se retiran y se crea otro. Hasta 200 activos.
- **Qué no pueden llevar:** datos personales, precios, promesas de plazo, descuento, envío o garantía, ni nada que parezca una instrucción para la IA. La API lo revisa y marca el campo.
- **Cómo los usa el asesor:** en cada turno se embebe lo que escribió el cliente (el mensaje y el anterior, sin datos personales) y se toman hasta 2 casos con distancia del coseno ≤ 0,5. Van después del prompt como ejemplos de qué preguntar y cómo responder, con un encabezado que dice que no son reglas y que los precios y existencias salen de las herramientas. Si falla algo, el turno sigue sin ejemplos.
- **Con el bucle de mejora:** la huella de la memoria entra en la firma de las mediciones. Crear o retirar un caso vence las propuestas pendientes del optimizador, que se midieron con la memoria anterior.
- **Provisionales:** cuántos casos, la distancia, el tope y los largos (B72).

## 7. Costo y medición
- Cada llamada registra `UsageEvent` (agente, proveedor, modelo, tokens de entrada y salida, costo en USD).
- `ModelPricing` se edita en el admin: los precios de los proveedores cambian y **no se fijan en el código**.
- El tablero en vivo (SSE) muestra hoy, mes, por agente, por conversación, costo promedio por conversación y proyección mensual.
- Acuerdo de la reunión: **medir el costo por cliente durante las pruebas** para estimar el presupuesto ([context/02](../context/02-reunion-levantamiento.md)).
