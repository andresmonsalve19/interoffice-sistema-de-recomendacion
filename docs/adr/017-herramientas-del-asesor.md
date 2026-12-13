# ADR-017: Herramientas del asesor atadas a la sesión y precios fuera del modelo

- **Estado:** Propuesta
- **Fecha:** 2026-12-13
- **Relacionado:** [ADR-005](005-embeddings-del-catalogo.md), [ADR-011](011-sesion-del-cliente-y-su-lista.md), [ADR-016](016-gateway-de-ia.md), [docs/03 §16, §23 y §24](../03-seguridad.md), [docs/04 §4](../04-agentes-ia.md), [context/09](../../context/09-inventario-ficticio.md), [context/12 B18, B19 y B44](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 5.2 pide siete herramientas para el asesor: `buscar_productos`, `obtener_producto`, `precio_para_cliente`, `disponibilidad`, `compatibilidad_partes`, `politicas` y `agregar_a_cotizacion`. El criterio de aceptación: **ninguna herramienta acepta la lista como parámetro: sale de la sesión**.

Reglas que mandan:
- un precio nunca sale del texto del LLM: viene de la BD con la lista atada a la sesión (CLAUDE.md regla 4, ADR-011);
- las políticas se citan literalmente desde context/04–06 (regla 6);
- los estados de context/09: DISPONIBLE se recomienda y se cotiza; AGOTADO no se cotiza y se ofrece una alternativa; PROXIMAMENTE da la fecha sin prometer entrega; NO_APLICA se cotiza como adicional; un paquete exige todos sus productos;
- la fecha de llegada solo vale con PROXIMAMENTE y no se da si no hay o ya pasó (B18, B19).

Hasta ahora no había dónde guardar lo que el cliente quiere cotizar: `Quote` es la cotización enviada, no un borrador.

## Decisión

1. **Las herramientas viven en `packages/ai` y no conocen la BD.** `crearHerramientas(implementacion, opciones)` arma los `tool()` del AI SDK con esquemas Zod estrictos (`z.strictObject`): un argumento de más, como `lista` o `cliente`, se rechaza. Una prueba recorre el JSON Schema de cada herramienta y falla si alguna propiedad se llama como lista, precio, cliente, sesión, NIT o cédula, o si falta `additionalProperties: false`.
2. **La API ata la sesión en un cierre.** `HerramientasAsesorService.paraSesion(sesion)` recibe la `SesionValidada` (ADR-011) y crea la implementación por conversación: `precio_para_cliente` llama a `PreciosClienteService.paraSesion(sesion, ids)` y `agregar_a_cotizacion` escribe en el carrito de esa sesión. El modelo solo elige la herramienta y sus argumentos.
3. **El modelo no ve el valor de los precios.** `precio_para_cliente` devuelve el bloque estructurado (`{id, tipo, precioSinIva}`) para la web, y `toModelOutput` le pasa al modelo solo si cada ítem tiene precio, con la nota de no escribir valores (`preciosVisiblesAlModelo: false`, docs/04 §4: «opcional y configurable»). Así no hay un número en el contexto del modelo que pueda copiar mal o inventar.
4. **Búsqueda híbrida.** `buscar_productos` carga los productos activos que pasan los filtros (categoría, tipo, `soloDisponibles`, atributos), y entre ellos:
   - **por palabras**: código o referencia exactos (sin signos ni mayúsculas) primero; luego un código contenido en la consulta; luego la fracción de términos encontrados, ponderada por lo raros que son en el catálogo. Ignora tildes, plurales y palabras vacías (sin perder «sin»). Hace falta encontrar al menos la mitad de los términos;
   - **por significado**: el texto se convierte en embedding con la clave de OpenAI del panel (4 s de plazo) y se buscan los 50 vecinos en pgvector (ADR-005);
   - las dos listas se mezclan con RRF (k = 60), con prioridad para los códigos exactos y para lo que trae todas las palabras;
   - sin clave o si OpenAI falla, busca solo por palabras y responde `semantica: false`; el log guarda solo el motivo, no el texto.
5. **Lo que ve el modelo está curado.** El resumen y la ficha traen id, códigos, nombre, categoría, tipo, estado, familia, imagen, hasta 3 (resumen) o 15 (ficha) características, mecanismo y brazo. **No traen stock, precio ni datos internos** (`atributos.catalogo`, las listas de mecanismos y brazos del modelo, la fuente de una compatibilidad). La ficha suma hasta 20 variantes de la misma familia y hasta 10 paquetes vigentes (todos sus productos activos).
6. **La disponibilidad no da cantidades.** `disponibilidad` devuelve el estado de cada producto o paquete y `disponibleDesde` solo si el estado es PROXIMAMENTE y la fecha no ha pasado (día de Colombia). El estado de un paquete se deriva de sus productos: uno agotado lo agota; uno por llegar lo deja por llegar, con la fecha más tardía si todas son visibles.
7. **Compatibilidades verificadas.** `compatibilidad_partes` solo usa filas con `verificado = true` entre productos activos. Con los dos ids responde `compatible: true` o `null` («no está verificado»), nunca `false`: la tabla no registra incompatibilidades. Un id que no existe o está inactivo devuelve `NO_ENCONTRADO`.
8. **Carrito por sesión en `CartItem`** (migración `carrito_sesion`). Cada línea es un producto o un paquete (CHECK), con cantidad de 1 a 9 999 (CHECK) y una sola línea por ítem (dos índices únicos). Se borra en cascada con la sesión. `agregar_a_cotizacion` **fija** la cantidad, no la suma (0 quita la línea):
   - rechaza lo que no existe o está inactivo (`NO_EXISTE`), lo agotado (`AGOTADO`) y lo que está por llegar (`PROXIMAMENTE`, con la fecha si es visible);
   - rechaza lo que no tiene precio en la lista de la sesión (`SIN_PRECIO`) y, si es un producto, sugiere hasta 5 paquetes que lo traen y sí tienen precio (en las listas de hoy, 17 productos de los paquetes no tienen precio propio);
   - tope de 30 líneas por sesión (`CARRITO_LLENO`), contado dentro de una transacción con `SELECT … FOR UPDATE` sobre la fila de la sesión, para que dos llamadas a la vez no lo pasen;
   - una cantidad mayor que el stock se acepta pero la línea sale `sujetaAConfirmacion` (también si el producto se agotó después): comercial confirma, sin decirle el stock al modelo;
   - el resultado son las líneas (id, tipo, referencia, nombre, cantidad, `sujetaAConfirmacion`), sin precios ni stock.
9. **Políticas literales.** `politicas` usa `citarPolitica` de `@interoffice/shared`, que guarda los bloques de context/04–06 tal cual, por tema y subtema; una prueba compara cada bloque con su archivo.
10. **Errores sin detalles.** Una implementación puede lanzar `ErrorDeHerramienta` con un código (`NO_ENCONTRADO`, `ENTRADA_INVALIDA`) para que el modelo lo vea. Cualquier otro error llega al modelo como `NO_DISPONIBLE` con un mensaje fijo, y al log solo con el nombre de la herramienta y la clase del error (`ia.herramienta_fallo`).
11. **`IaModule` es global.** El asesor necesita `ClavesService` para el embedding de la consulta. Importar otra vez `IaModule.con()` crea otra instancia y registra sus rutas dos veces (Fastify lo rechaza), así que el módulo de IA se registra una vez y exporta sus servicios a toda la app.

## Alternativas consideradas

- **Pasar la lista como argumento validado contra la sesión**: funciona, pero deja al modelo un parámetro que puede intentar cambiar y obliga a validar en cada herramienta. Con el cierre, el parámetro no existe.
- **Dejar que el modelo vea los precios**: le permitiría comparar en texto, pero cualquier número que escriba sale del texto del LLM. La web muestra el precio desde el bloque estructurado.
- **Solo búsqueda por significado**: falla con códigos y referencias («EJ-260», «BR-T»), que es como buscan los distribuidores, y deja al asesor sin búsqueda si OpenAI no responde.
- **Búsqueda por palabras en SQL (`tsvector`)**: con 156 productos, filtrar en memoria es más simple y permite reglas propias para códigos. Si el catálogo crece mucho, se pasa a SQL.
- **Guardar el carrito en el navegador**: el cotizador (fase 6) necesita leerlo en el servidor con la lista de la sesión, y el modelo debe saber qué hay en él.
- **Sumar la cantidad en vez de fijarla**: un reintento del modelo duplicaría la cantidad. Fijarla hace la herramienta idempotente.

## Consecuencias

- Cambiar la lista de un cliente cambia los precios que ve en la siguiente llamada, sin tocar al modelo (lo comprueba `herramientas.integracion.test.ts` con dos sesiones).
- El asesor puede decir que un producto tiene precio, pero no cuánto: la web debe mostrar las tarjetas con el precio del bloque estructurado (fase 6).
- El embedding de cada búsqueda con texto manda ese texto a OpenAI y cuesta, aunque poco; todavía no se registra en `UsageEvent` (5.5). El texto puede traer datos personales si el cliente los escribe en la búsqueda: lo cubren los guardarraíles de la 5.4.
- `buscar` lee todos los productos activos que pasan los filtros en cada llamada: con el catálogo de hoy es poco; con varios miles habría que pasar la parte por palabras a SQL.
- El carrito vive mientras viva la sesión; el cotizador (fase 6) lo convertirá en `Quote` con los precios de la lista de la sesión.
- Pendiente para la 5.3/5.4: el prompt del sistema y los agentes que usan estas herramientas, quitar datos personales del texto que va al proveedor, filtrar precios en la salida y el `onError` de `streamText`.
