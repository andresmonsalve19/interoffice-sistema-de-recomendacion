# 02 · Reunión de levantamiento (21-oct-2026)

> Fuente: `assets/Reunión Levantamiento _ COMERCIALIZADORA INTEROFFICE S.A.S..docx` (transcripción automática de 32 min 7 s; tiene errores de reconocimiento de voz).
> Participantes: **Jaime Monsalve** (implementador) y **Natali Abello** (comercial, Interoffice).

## Necesidad planteada por Interoffice
- **Caso elegido:** atención a clientes por WhatsApp. Hay clientes que dicen "necesito comprar una silla" pero no saben cuál. Quieren una **respuesta rápida** que **filtre el requerimiento del cliente contra el catálogo** y lo **oriente al modelo** que necesita.
- Debe **funcionar 24 horas**, incluso fines de semana.
- El enfoque es **sobre todo para clientes nuevos**. Para un cliente existente que ya envía su orden de compra "es un trato diferente".

## Acuerdos y decisiones de la reunión
| Tema | Acuerdo |
|---|---|
| Bot de WhatsApp | **Descartado por ahora.** Requiere cuenta Business, cuenta de desarrollador de Meta y un número nuevo; Meta tarda en aprobar y el proyecto tiene un **SLA de 20 días máximo**. Además WhatsApp cobra por mensaje, lo que se sumaría al costo de la IA. |
| Alternativa | **Sitio web con IA** que funcione "como un cerebro" detrás: pregunta al cliente, razona y le sugiere sillas. El cliente puede pedir "esa me gusta, recomiéndame otra". |
| Ubicación | Puede ser un sitio distinto a la web actual o agregarse a ella; para eso se pidió acceso al administrador del WordPress. |
| Precios | La IA **puede dar precios**. Interoffice maneja **2 listas de precio**; el precio depende **del NIT o del nombre del cliente**. |
| Cliente no registrado | Natali propuso indicar "contacte a tal persona a tal número"; quedó **pendiente** si se le da precio o no. Se habló de un **botón que redirija a WhatsApp** para hablar con un asesor humano. **Decisión posterior del usuario:** el no registrado ve la **lista 1** (ver [10-requerimientos-sistema.md](10-requerimientos-sistema.md)). |
| Cotización | Idea de Natali: el cliente pide "tal referencia, tantas unidades, mándame cotización". El sistema toma el precio de su lista y **la envía al correo** que el cliente indique. Jaime: "es algo sencillo". **Incluida en el alcance.** |
| Costos de IA | Dependen del volumen (20–30 clientes/día). Se acordó **medir el consumo por cliente en pruebas** para estimar el total mensual. La empresa no tiene un presupuesto definido. |
| Comunicación | Por **WhatsApp** y correo. Sin cronograma con fechas exactas; se avanza por etapas consultando a Interoffice. |
| Implementación | Jaime acompaña toda la implementación, incluida la creación y el pago de las cuentas, "hasta entregarles algo ya funcional". |

## Ideas mencionadas para el futuro (fuera del alcance actual)
- **Consultar el estado del pedido:** que el cliente pregunte por su número de pedido y vea la etapa (tapicería, ensamble, listo, despachado), conectando el Excel de pedidos en Google Drive, quizá con Apps Script.
- **Botón a WhatsApp** hacia un asesor humano.
- **Bot de WhatsApp** propiamente dicho.

## Insumos que Interoffice debía entregar
- Listas de precios y a qué clientes aplica cada una (**entregado; datos ficticios**).
- Catálogo completo (**entregado**).
- Listado de clientes (**entregado; datos ficticios**).
- Acceso al administrador del WordPress y al dominio (**pendiente**).
- Una cuenta de correo o Google para automatizaciones: se habló del correo "comercial" (**pendiente**).

## Puntos ambiguos de la transcripción (NO tomarlos como datos)
- **Presupuesto:** aparecen "500000 por día", la corrección de Jaime "no, al mes" y luego un "250000" al final de la llamada. **No hay un presupuesto confirmado.**
- El dominio aparece como "interoffice.com.com". El correcto, según el catálogo, es **interoffice.com.co**.
- Hay fragmentos ininteligibles del reconocimiento de voz que no se usaron.
