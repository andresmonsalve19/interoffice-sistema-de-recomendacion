# ADR-005: Embeddings del catálogo con OpenAI en una tabla aparte
- **Estado:** Aceptada
- **Fecha:** 2026-12-11
- **Relacionado:** [ADR-001](001-stack-tecnologico.md), [ADR-003](003-modelo-de-datos-y-migraciones.md), [docs/02 §4](../02-arquitectura.md), [docs/04](../04-agentes-ia.md), [context/12 C4](../../context/12-pendientes-y-preguntas.md)

## Contexto
La herramienta `buscar_productos` del asesor (docs/04) combina filtros en SQL con búsqueda semántica en pgvector (ADR-001). El cliente describe una necesidad ("silla para cajero con apoyo de pies") que no coincide palabra por palabra con la lista ni con el catálogo ("Columna cajero", "Aro descansapies"). Hacen falta embeddings de los productos y de la búsqueda.

El modelo de embeddings fija el tamaño de la columna `vector(n)`: cambiarlo obliga a migrar y a recalcular todos los vectores. El usuario eligió OpenAI para los embeddings y después, para todo: una sola cuenta de OpenAI para el chat y la búsqueda (context/12 C4).

## Decisión
1. **Modelo:** OpenAI `text-embedding-3-small`, de 1536 dimensiones, elegido por el usuario el 2026-12-11. Se llama con el AI SDK (`@interoffice/ai`, `crearGeneradorOpenAI`).
2. **Tabla `ProductEmbedding`**, una fila por producto, en vez de una columna en `Product`:
   - Guarda el `modelo` ("openai:text-embedding-3-small") y el `hashTexto`, un SHA-256 del modelo y del texto embebido. Si ninguno cambia, el vector no se vuelve a pedir, así que recalcular después de cada importación no cuesta nada.
   - Prisma no maneja el tipo `vector`: las lecturas y escrituras van en SQL parametrizado en `@interoffice/db` (`embeddings.ts`).
   - La búsqueda filtra por modelo: un vector de otro modelo nunca se compara con la búsqueda.
3. **Texto del producto** (`textoParaEmbedding`): nombre, referencia, tipo, categoría, modelo y alias, descripción de la lista, sección del catálogo, características, mecanismo, brazo, y los mecanismos y brazos del modelo. **No lleva** precio, stock, estado ni código: los tres primeros cambian a diario y obligarían a recalcular, y el código no describe el producto. El precio nunca sale de la búsqueda (CLAUDE.md, regla 4).
4. **Búsqueda exacta, sin índice.** Con cientos de productos, recorrer la tabla toma milisegundos y no pierde resultados. Un índice HNSW se agrega si el catálogo pasa de unas decenas de miles.
5. **Solo productos activos** en la búsqueda. Los inactivos conservan su embedding para cuando se reactiven.
6. **Clave:** hasta la fase 5, `OPENAI_API_KEY` en el entorno del worker, nunca en el repo. La URL de OpenAI va fija en el código: el SDK tomaría `OPENAI_BASE_URL` del entorno y la clave podría ir a otro host. La telemetría del SDK va apagada en los embeddings. Desde la fase 5 vive cifrada en la BD (`AIProviderConfig`, docs/03 §2) y se gestiona desde el admin.
7. **Qué sale hacia OpenAI:** el texto de los productos y, desde la fase 5, la búsqueda del cliente. Nunca el documento ni el correo (docs/03 §4).

## Alternativas consideradas
- **Un modelo local** (multilingüe pequeño, de 384 dimensiones, en el worker): sin clave, sin costo por uso y sin enviar textos afuera, pero con más RAM en el VPS y una imagen de Docker más pesada. El usuario prefirió OpenAI.
- **Google Gemini** (`gemini-embedding-001`): de tamaño ajustable y con la misma necesidad de clave. Descartado por la elección del usuario.
- **Una columna `embedding` en `Product`**: no deja saber con qué modelo ni con qué texto se calculó. Tampoco evita recalcular, y obliga a leer los vectores en cada consulta de productos.

## Consecuencias
- **Costo:** los 156 productos del seed suman unos 20.000 tokens: menos de USD 0,001 con el precio de referencia de USD 0,02 por millón (verificarlo en OpenAI al activar la clave). Cada búsqueda son unos 20 tokens. Desde la fase 5, cada llamada se registra en `UsageEvent` como las del chat.
- **No es agnóstico como el chat** (RF-A6 y RF-IA3, context/10): cambiar el modelo de embeddings exige migrar y recalcular. El usuario decidió usar una sola cuenta de OpenAI para el chat y los embeddings (context/12 C4, 2026-12-11), así que hoy no hay dos claves. Si algún día el chat pasa a otro proveedor, la búsqueda seguirá necesitando la clave de OpenAI.
- **Cambiar de modelo** exige una migración (otro `vector(n)`) y correr `embeddings productos`. Si las dimensiones no coinciden, el worker se niega a guardar.
- **Criterio de la 2.6:** con la clave real (2026-12-11), `embeddings aceptacion` devolvió 10 sillas DC-* en los 10 primeros puestos para "silla para cajero con apoyo de pies" (distancias 0,386 a 0,441). Repetir `embeddings productos` calculó 0: el recálculo por hash funciona. Las pruebas de CI usan un generador falso: prueban el SQL, los permisos y el recálculo, no la calidad. Las de integración corren solo con `PRUEBAS_BD=1` (turbo no pasa esa variable, así que `pnpm test` las salta): `PRUEBAS_BD=1 pnpm --filter @interoffice/worker exec vitest run src/embeddings`, con el seed cargado. En producción el comando es `node dist/embeddings/cli.js` dentro del contenedor del worker (docs/05 §7).
- **Pendientes por fase:**
  - **Fase 4:** encolar `embeddings productos` después de cada importación o edición de productos.
  - **Fase 5:**
    - La búsqueda del asesor combina estos resultados con los filtros SQL (`tipo`, `estado`, atributos) y los cruza con la lista de la sesión antes de mostrarlos.
    - La clave pasa a la BD y el uso se registra en `UsageEvent`.
    - Antes de embeber la búsqueda del cliente se quitan correos, documentos y teléfonos (el cliente puede escribirlos en el chat), con su prueba. OpenAI se declara como encargado en el aviso de privacidad y se activa la retención cero si la cuenta lo permite.
    - En la búsqueda interactiva, tiempo máximo de 5–10 s y 0–1 reintentos (el comando usa 30 s y 2).
    - Si se separan los roles de la API y del worker, la API solo lee `ProductEmbedding`.
  - **Fase 7:** el set dorado mide la calidad de la búsqueda.
