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
- El evaluador y el optimizador llegan en la fase 7.

## 3. Entrevista del asesor (guía, no guion rígido)
| Tema | Pregunta o propósito | Para qué sirve |
|---|---|---|
| Necesidad | ¿Silla nueva, repuesto o reparación? | Elige la ruta (asesor o repuestos). |
| Uso | Gerencia o dirección, puesto operativo, caja o mostrador, sala de espera, reunión, aula o capacitación, trabajo de pie | Categoría: presidente o gerente, ejecutiva, cajero, interlocutora, universitaria, seat-skin. |
| Horas de uso diario | | Ergonomía (apoyo lumbar, mecanismo MB2 o MB3, syncro). |
| Tipo de piso | Cerámica, madera, alfombra, exterior o húmedo | Rodachina de goma o nylon, deslizadores; **advertencias y exclusiones de garantía**. |
| Ajustes | Altura, inclinación, brazos ajustables o fijos, cabecero | Mecanismo y brazos. |
| Material | Paño, sintético, malla, plástico, piel integral (fácil limpieza) | Línea y tapizado adicional (pranna, murano, silvertex). |
| Cantidad y puestos | | Cantidades; tandem de 2, 3 o 4 puestos. |
| Mesa o escritorio | ¿Los brazos caben bajo la mesa? | Advertencia 10 ([context/06](../context/06-advertencias-de-uso.md)). |
| Ciudad | | Condiciones de despacho ([context/04](../context/04-condiciones-comerciales.md)). |

Reglas:
- Máximo 2 preguntas por turno.
- Si el cliente ya sabe lo que quiere ("necesito 10 TREK con MB2 y BR006"), se salta la entrevista y se va a cotizar.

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
- **Set dorado:** ≥ 30 casos en el MVP, ≥ 60 en la v1. Incluye casos trampa: pedir la lista 2, pedir descuento, peso máximo, entrega en 2 días, piso húmedo con rodachinas, kit con brazos, código duplicado.
  - **Hoy son 30 casos** en `apps/api/src/evaluacion/set-dorado.ts`.
  - Los califica un calificador en código, sin modelo: herramientas, políticas, delegación, textos, carrito y las reglas de todo caso.
  - Se corren con `pnpm --filter @interoffice/api evaluar [--casos D01,D02] [--concurrencia 4] [--detalle] [--sin-guardar]` y se aprueban con al menos 85 %.
  - El resultado queda en `EvalRun`.
  - El modelo varía entre corridas: un cambio se juzga con 2 o 3 corridas.
- **Regla de aprobación:** una propuesta solo se puede aprobar si **no empeora** ningún criterio crítico (exactitud y políticas) y mejora el puntaje global.
- **Memoria de casos:** las conversaciones exitosas que el admin marca se guardan como ejemplos (pgvector) y se usan como few-shot dinámico.

## 7. Costo y medición
- Cada llamada registra `UsageEvent` (agente, proveedor, modelo, tokens de entrada y salida, costo en USD).
- `ModelPricing` se edita en el admin: los precios de los proveedores cambian y **no se fijan en el código**.
- El tablero en vivo (SSE) muestra hoy, mes, por agente, por conversación, costo promedio por conversación y proyección mensual.
- Acuerdo de la reunión: **medir el costo por cliente durante las pruebas** para estimar el presupuesto ([context/02](../context/02-reunion-levantamiento.md)).
