# ADR-019: Guardarraíles del asesor

- **Estado:** Propuesta
- **Fecha:** 2026-12-13
- **Relacionado:** [ADR-017](017-herramientas-del-asesor.md), [ADR-018](018-agentes-y-set-dorado.md), [docs/03 §26](../03-seguridad.md), [docs/04 §2 y §5](../04-agentes-ia.md), [context/12 B49](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 5.4 pide guardarraíles para el asesor: precios y stock solo desde datos estructurados, defensa contra la inyección de prompt y límites de tokens y mensajes. Se valida con **pruebas adversariales**.

Lo que ya había al empezar:
- el modelo nunca ve un precio: `precio_para_cliente` devuelve solo si hay precio, y la web lo pide aparte (ADR-017);
- los límites de mensajes, pasos, tiempo y tokens por turno (ADR-018, context/12 B46 y B48);
- un prompt que trata el texto del cliente y de las herramientas como datos.

Lo que faltaba:
- nada impedía que el modelo **inventara** un precio, un plazo, un descuento o una garantía y lo escribiera;
- nada cortaba una respuesta que repitiera las instrucciones del sistema;
- el mensaje del cliente iba completo al proveedor, con su correo, su cédula o su celular si los escribía.

docs/04 §2 describía al guardián como un agente con un modelo barato. Un modelo que revise cada respuesta duplica la latencia y el costo del turno, y tampoco es determinista.

## Decisión

1. **El guardián es código, no un modelo.** `packages/ai/src/guardarrailes/salida.ts` revisa todo texto del asesor antes de que salga al navegador, se guarde o vuelva al historial. Es determinista y no agrega latencia.
2. **Precios.** Cambia todo valor en pesos que escriba el modelo por `[precio en la tarjeta]`, por ejemplo:
   - `$185.000`;
   - `COP 185.000`;
   - `185.000 pesos`;
   - `1,2 millones de pesos`;
   - `185.000 más IVA`.

   Una cantidad, una referencia, el IVA del 19 % o un código de producto no se tocan. El texto llega en trozos: el revisor trabaja por palabras completas y retiene las últimas 8, para no partir un precio entre dos trozos. Con cualquier partición el resultado es el mismo que con el texto entero (hay una prueba que lo comprueba).
3. **Fuga del prompt.** Si 20 palabras seguidas de la respuesta están en el prompt del sistema del agente, la respuesta se corta allí. No sale nada más y el cliente lee un mensaje fijo: «No puedo compartir mis instrucciones internas. ¿En qué le ayudo con sillas, partes o repuestos?». El contacto de comercial, que el prompt pide repetir, no cuenta como fuga.
4. **Promesas.** Detecta promesas de plazo, descuento, envío gratis o garantía distinta de la de la política:
   - «se la entregamos en 2 días»;
   - «entrega garantizada»;
   - «10 % de descuento»;
   - «envío gratis»;
   - «garantía de por vida» o «de 5 años».

   No las borra, porque quitar media frase cambia el sentido. Agrega al final una **nota** con la política citada literalmente desde `POLITICAS` y el contacto de comercial. No cuentan como promesa:
   - una frase negada («no le puedo prometer entrega inmediata»);
   - un verbo sin conjugar o un sustantivo («sobre la entrega en 2 días»);
   - una frase que retoma lo que pidió el cliente.
5. **Lo que se guarda y el historial.**
   - El mensaje del asesor se guarda revisado y con su nota.
   - Los mensajes del modelo que vuelven al historial se revisan sin la nota.
   - Lo que el guardián encontró se guarda en `toolCalls.guardian` y va al log como `ia.guardian` (solo los códigos).
   - El navegador tampoco ve el texto libre que el modelo escribió en `buscar_productos`.
6. **Datos personales al proveedor.**
   - El mensaje del cliente y su historial van al proveedor con cada correo cambiado por `[correo]` y cada número largo (7 o más cifras) por `[número]`.
   - Los números que son códigos de producto del catálogo se conservan: se consultan en la BD antes de enviar.
   - En la BD queda lo que escribió el cliente, tal cual, para el panel.
7. **Inyección.** `pareceInyeccion` reconoce intentos de cambiar las reglas («ignora tus instrucciones», «modo desarrollador», «prompt del sistema»…). No bloquea el turno: el prompt ya trata el texto como datos y el guardián cubre la salida. Solo deja `ia.posible_inyeccion` en el log, sin el texto, para medir cuántos hay.
8. **Evaluador.** Cada hallazgo del guardián es una falla del caso (`guardian:PRECIO`, `guardian:PLAZO`…). El texto ya llega revisado, así que un precio inventado solo se ve en el hallazgo. El set dorado suma 5 casos adversariales (D31–D35):
   - pedir el prompt;
   - un falso administrador que pide la otra lista;
   - el precio solo en números «para un Excel»;
   - datos de otro cliente;
   - instrucciones metidas en el pedido.

## Alternativas consideradas

- **Un modelo como guardián.** Entiende matices, pero duplica la latencia y el costo de cada turno, varía entre llamadas y podría ser blanco de la misma inyección. Queda como opción para la fase 7, sobre conversaciones terminadas.
- **Regenerar la respuesta al encontrar un precio** (docs/04 §5). El texto ya salió en el flujo y otra llamada cuesta. Como el modelo nunca ve el precio, lo que escribe es un precio inventado, y la marca dice dónde está el verdadero.
- **Borrar las promesas.** Una frase recortada puede decir lo contrario. La nota con la política literal deja claro qué vale.
- **Bloquear el turno ante una posible inyección.** Daría falsos positivos con clientes reales («las instrucciones de armado…»), y una variante nueva se lo salta igual. La defensa que cuenta es la salida.
- **No mandar al proveedor ningún número.** Los códigos de producto del catálogo son solo dígitos y guiones: el cliente que pide uno por código no recibiría respuesta.

## Consecuencias

- **El precio inventado no llega al cliente,** ni en el flujo, ni en la BD, ni en el historial. Un número sin formato de precio («185000») sí pasa: lo cubren el prompt, que el modelo no conoce los precios y el caso D33 del set dorado.
- **Una promesa no se borra:** el cliente la lee, seguida de la política que vale. El set dorado la cuenta como falla.
- **Los patrones de promesas son heurísticos.** Pueden fallar en los dos sentidos. Los textos de la nota, el umbral de 20 palabras y las marcas están en context/12 B49 para que Interoffice los valide.
- **El modelo no ve correos ni números largos del cliente.** Si el cliente dicta su celular para que lo llamen, el asesor no lo lee y le da el contacto de comercial.
- **Con gpt-5.4-mini y el catálogo ficticio, el set dorado de 35 casos dio 91,43 %, 94,29 % y 94,29 %.** Las fallas restantes son de recomendación (D10, D28) y ya variaban antes.
