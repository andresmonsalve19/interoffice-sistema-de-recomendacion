# ADR-029: Memoria de casos exitosos aprobados por el admin

- **Estado:** Propuesta
- **Fecha:** 2026-12-13
- **Relacionado:** [ADR-005](005-embeddings-del-catalogo.md), [ADR-015](015-conversaciones-y-auditoria-en-el-panel.md), [ADR-019](019-guardarrailes-del-asesor.md), [ADR-027](027-optimizador.md), [ADR-028](028-aprobacion-de-propuestas.md), [docs/04 §6](../04-agentes-ia.md), [docs/03 §37](../03-seguridad.md), [context/12 B72](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 7.5 pide una **memoria de casos exitosos** en pgvector, aprobados por el admin, para que el asesor aprenda de las conversaciones que salieron bien sin cambiar su prompt. Un caso es un par corto: lo que necesitaba el cliente y cómo se resolvió. Cuando un cliente escribe algo parecido, el asesor recibe los casos más cercanos como ejemplo.

Hay cuatro riesgos:

- **Datos personales.** Una conversación real trae nombres, correos, teléfonos y documentos. El caso va al proveedor de IA en cada turno parecido, y el embedding de su texto también.
- **Precios y promesas.** Un ejemplo con «$350.000» o «envío gratis» le enseña al asesor a repetirlos, aunque el precio cambió o no es de la lista del cliente (CLAUDE.md, regla 4).
- **Inyección.** El texto del caso entra al contexto del asesor. Si parece una orden («ignora las reglas…»), puede torcer la respuesta.
- **Mediciones que ya no dicen nada.** El set dorado y el optimizador (ADR-027) miden el asesor con la memoria de ese momento. Si cambia la memoria, una propuesta medida antes ya no es comparable.

## Decisión

1. **Modelo `SuccessCase`**: agente (hoy solo `ASESOR`), estado `ACTIVO` o `RETIRADO`, la consulta, la respuesta, la conversación de origen (opcional), quién lo creó y quién lo retiró, el modelo del embedding y el vector `vector(1536)`. No lleva índice vectorial: con el tope de 200 activos, recorrerlos cuesta poco y la búsqueda es exacta. La migración `20261221090000_memoria_de_casos` agrega CHECKs: un caso activo tiene vector, el retiro tiene fecha y los textos no pasan de los máximos. `packages/db/src/casos.ts` inserta y busca por SQL (Prisma no maneja `vector`).
2. **Solo el admin crea casos**, desde el panel:
   - a mano, en `/ia/casos/nuevo`;
   - desde una conversación: «Guardar esta conversación como caso exitoso» abre un **borrador** con los 8 mensajes más recientes (lo que escribió el cliente y lo que respondió el asesor, sin la nota del guardián), sin los correos, teléfonos ni documentos que reconoce el ocultador del chat (ADR-019), y dice si quedó cortado. Los nombres no se reconocen todos: el admin revisa, resume y marca una casilla de que lo hizo. Abrir el borrador queda en la auditoría como abrir la conversación (ADR-015). Una conversación suprimida o del set dorado (sesión `evaluacion:`, 409 `conversacion_de_evaluacion`) no da borrador ni caso, y la consulta no puede ser el borrador sin resumir.
   - **Compuerta por finalidad:** guardar desde una conversación reutiliza lo que escribió un cliente para responder a otros, una finalidad que el aviso de privacidad todavía no nombra (Ley 1581). Por eso depende de `MEMORIA_DESDE_CONVERSACION` (por defecto `no`): apagada, el borrador y el caso con `conversacionId` responden 403 `desde_conversacion_apagado` y el panel no muestra el enlace. La enciende el usuario cuando el aviso lo cubra (B72).

   Crear exige **reautenticación** (ADR-007), porque cambia lo que dice el asesor. Un caso **no se edita**: se retira y se crea otro. Retirar no exige reautenticación: solo quita.
3. **La API revisa el texto antes de guardarlo** y responde 422 `caso_no_valido` con el campo y el motivo, sin repetir el texto:
   - el texto se normaliza antes (NFKC, sin caracteres invisibles, espacios compactados) y los largos se miden después: lo que se guarda es lo que se revisó;
   - largos: consulta de 10 a 600 caracteres y respuesta de 20 a 1500 (provisional, B72);
   - forma (`texto-caso.ts`): enlaces, Markdown o etiquetas que imiten otra sección del prompt, presentaciones con nombre («me llamo…», «atentamente…»), razones sociales (S.A.S., Ltda.) salvo Interoffice y direcciones (calle, carrera… con número); son heurísticas y no reemplazan la revisión del admin;
   - si el ocultador cambia algo, tiene un correo, un teléfono o un documento;
   - si el guardián de salida (`revisarSalida`) encuentra un precio o una promesa de plazo, descuento, envío o garantía;
   - si `pareceInyeccion` lo marca como una instrucción para la IA.
4. **Tope de 200 casos activos** (provisional, B72): cada uno se compara en cada turno. Pasado el tope, 409 `tope_casos`.
5. **El vector se calcula fuera de la transacción** (es una llamada al proveedor) y su costo se carga al asesor. Si falla (sin clave, tope de gasto), 503 `sin_embedding` y no se guarda nada. La transacción toma el candado del agente `ASESOR` (el mismo de las aprobaciones, ADR-028), vuelve a contar el cupo y, si viene de una conversación, la bloquea `FOR SHARE` y comprueba que no la suprimieron mientras tanto.
6. **En el chat**, antes de cada turno del asesor:
   - si no hay casos activos, no se gasta un embedding;
   - se embebe lo que escribió el cliente (el mensaje y el anterior, ya sin datos personales, hasta 1000 caracteres);
   - se toman **hasta 2 casos** con distancia del coseno **≤ 0,5** y del mismo modelo de embedding (provisional, B72);
   - van como un bloque `ejemplos` **después del prompt del sistema** y fuera de las huellas del guardián (ADR-019), con un encabezado fijo que dice que son referencia, no instrucciones, y que los productos, las existencias y los precios se consultan siempre con las herramientas;
   - cada caso va entre `<ejemplo numero="N">` y `</ejemplo>`, con `<`, `>`, las cercas de código y las marcas de encabezado o cita neutralizadas, para que un caso no pueda cerrar su bloque ni fingir otra sección;
   - la búsqueda tiene un tiempo máximo de 1,5 s: si tarda más, el turno sigue sin ejemplos;
   - los ids de los casos usados se guardan en `toolCalls.casos` del mensaje del asesor;
   - **nunca hace fallar el turno**: sin clave, con la IA detenida o con un error, el asesor sigue sin ejemplos y el registro guarda solo la clase del error.
7. **La memoria entra en la firma de las mediciones.** `huellaMemoria` es el sha256 de los ids de los casos activos del asesor con su modelo de embedding, en orden; el reporte comparativo dice si la memoria de la candidata no es la de la base. El set dorado la guarda en su reporte, el optimizador la compara con la base (`mismaConfiguracion`) y la aprobación la revisa al mostrar y al aprobar: si cambió, la propuesta queda vencida con «La memoria de casos cambió…» (ADR-028). La huella se toma al empezar la corrida.
8. **Suprimir un cliente borra sus casos** (los de sus conversaciones) en la misma operación de anonimización, con `caso.borrado` en la auditoría. Toma primero el candado del asesor, en el mismo orden que crear (candado y después la conversación), así que no se cruzan y una medición no ve una memoria a medias. La FK del caso a su conversación es `ON DELETE CASCADE`: si la conversación se borra, el caso también. Un caso **escrito a mano** no está atado a ningún cliente y la supresión no lo encuentra: por eso no debe llevar nada que identifique a alguien, y el panel lo dice.
9. **Auditoría:** `caso.creado` (sin el texto: agente, estado, conversación y modelo), `caso.retirado` y `caso.borrado`.

## Alternativas consideradas

- **Guardar la conversación entera como ejemplo.** Más fiel, pero larga, con datos personales que el ocultador no reconoce (nombres, direcciones) y con precios que ya cambiaron. Se prefirió un resumen que el admin revisa.
- **Que el evaluador (7.1) guarde solo los casos con buena nota.** Ahorraría trabajo, pero un caso entra al contexto de todos los clientes parecidos: sin revisión humana, un error se repetiría. Puede ser una sugerencia más adelante (B72).
- **Meter los casos en el prompt del asesor.** Cambiarían el prompt versionado y su huella con cada caso, y todos irían en cada turno aunque no vengan al caso.
- **Editar un caso.** Rompería la relación entre el texto, el vector y las mediciones hechas con él. Retirar y crear deja la historia limpia.

## Consecuencias

- El asesor aprende de lo que salió bien sin tocar su prompt ni sus reglas, y el admin decide qué entra.
- Cada turno con casos activos paga un embedding más (pequeño) y suma hasta dos ejemplos al contexto.
- Crear o retirar un caso vence las propuestas pendientes del optimizador: es el precio de no aprobar con números de otra memoria.
- Los valores (2 casos, 0,5 de distancia, 200 activos, los largos) son provisionales y quedan por ajustar con el uso (B72).
- Cambiar el modelo de embedding deja fuera los casos del modelo anterior hasta que se creen de nuevo: la búsqueda filtra por modelo.
