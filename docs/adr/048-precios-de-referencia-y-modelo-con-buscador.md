# ADR-048: Precios de referencia de los modelos y modelo con buscador

- **Estado:** Aceptada
- **Fecha:** 2026-12-18
- **Cambia en parte:** [ADR-020](020-costos-y-tope-de-gasto.md) (los precios ya no se copian solo a mano: el panel los sugiere, y el admin los sigue registrando)
- **Relacionado:** [ADR-013](013-configuracion-de-ia.md), [ADR-046](046-gasto-real-de-los-proveedores.md), [docs/03 §49](../03-seguridad.md), [context/12 B50 y B97](../../context/12-pendientes-y-preguntas.md)

## Contexto

El 2026-12-18, con OpenAI ya conectado, el panel mostraba US$ 0 en todo lo calculado, aunque OpenAI había cobrado US$ 4,09. Los dos modelos en uso (`gpt-5.4-mini` y `text-embedding-3-small`) no tenían precio en la pestaña Precios, así que cada llamada se guardaba con costo 0 (ADR-020).

El usuario pidió tres cosas:
- que el campo del modelo, en todo formulario con proveedor y modelo, sea un desplegable con los modelos del proveedor, para elegir o buscar;
- que se consulten los precios oficiales y se agreguen;
- que algo los mantenga al día, con los modelos nuevos y los que ya están.

Lo que se confirmó:
- Ni OpenAI, ni Anthropic, ni Google tienen una API oficial con los precios de sus modelos: los publican en su página.
- La lista de modelos sí sale de la API de cada proveedor, con la clave guardada (context/12 B79).
- La única fuente que se puede leer sola es una lista pública de terceros. Se eligió la de LiteLLM (proyecto de código abierto, `model_prices_and_context_window.json`), que copia las páginas oficiales.
- Se revisó la lista el 2026-12-18: pesa unos 5,8 MB. Los nombres de OpenAI y Anthropic son los mismos que usa el gateway; los de Google llevan `gemini/` adelante. Sus precios de `gpt-5.4-mini` (0,75 / 0,075 / 4,50), `text-embedding-3-small` (0,02), `claude-sonnet-4-6` (3 / 15) y `claude-haiku-4-5` (1 / 5) coinciden con los oficiales.

**Decisión del usuario (2026-12-18):**
- los precios se sugieren y el admin los aprueba;
- el campo del modelo conserva «Otro» para escribir uno que no esté;
- descartar la idea del saldo de OpenAI: no hay API para leerlo.

## Decisión

1. **El worker lee la lista pública una vez al día.**
   - La cola `ia.precios-referencia` corre a las 5:00 de Colombia. Al arrancar, si la última lectura tiene más de 20 horas, lee una vez (así el panel tiene referencias tras desplegar).
   - Guarda en `PrecioReferencia` los modelos de conversación (`chat`, `responses`) y de embeddings (`embedding`) de `openai`, `anthropic` y `gemini`: los cuatro precios por millón de tokens (entrada, salida, caché leída, caché escrita), con 6 decimales.
   - Se ignoran los precios por tramos (más de 272 mil tokens), por lote, prioridad o región: solo el precio base, que es el que cobra el gateway.
2. **La lista se lee con desconfianza.**
   - Sin redirecciones, 30 segundos y 12 MB como tope (el worker tiene 512 MB y también envía las cotizaciones).
   - Cada entrada se valida: el nombre como lo acepta el gateway y de hasta 100 caracteres; los precios finitos, sin negativos y de hasta US$ 1.000 por millón; un modelo de conversación sin precio de salida se salta. Más de 2.000 modelos de un proveedor detiene la lectura.
   - Si llegan menos de la mitad de los modelos vigentes que había, se actualizan los que llegaron, no se borra nada y Sentry recibe el aviso `ReferenciaSospechosa`: un cambio de formato no deja al panel sin referencias.
   - Una referencia vale 7 días (`DIAS_VIGENCIA_REFERENCIA`). Lo que la lista dejó de traer hace más no se sugiere ni sale en el buscador, y deja de contar como vigente: cuando la lista vuelve a llegar completa frente a lo vigente, se reemplaza todo y se borra lo viejo.
   - Sale por la red `salida` del worker, la que ya usa para el correo.
3. **La referencia solo sugiere.**
   - El gasto sigue midiéndose solo con `ModelPricing`, que el admin registra con reautenticación (ADR-020). Ningún precio se registra solo.
   - «Precios de los modelos» muestra «Precios sugeridos»: para cada modelo en uso o con precio, el de la referencia si no tiene precio que rija o si es distinto del que rige. No se sugiere el que ya está programado con esos valores.
   - «Revisar y registrar» abre la ventana de siempre con las cifras llenas y el enlace a la página oficial del proveedor.
   - «Descartar» lo oculta mientras la referencia traiga los mismos valores (`PrecioDescartado`, con la huella de los valores). No cambia el gasto, así que no pide reautenticación; queda en la auditoría. Si la referencia cambió desde que se vio, la API responde 409.
4. **El modelo se elige con buscador.**
   - En todo formulario con proveedor y modelo (precio, modelo de cada agente, respaldo y modelo económico del tope), el campo es un combobox con lista (patrón de la WAI-ARIA): se escribe parte del nombre para buscar o se abre con la flecha abajo.
   - Los agentes ven los modelos que su clave puede usar. Precios suma los de la referencia, así que muestra los de un proveedor aunque no tenga clave.
   - La última opción, «Otro: usar «…»», deja el nombre escrito. Sin lista, el campo sirve para escribir.
   - En Precios, elegir un modelo de la referencia llena las cifras vacías y avisa de dónde salen.
5. **Lo cobrado y los modelos sin precio, a la vista.**
   - «Gasto de la IA» y la sección de costos del Inicio avisan qué modelos en uso no tienen precio.
   - Los dos muestran «Cobrado por los proveedores», lo leído de cada cuenta (ADR-046), junto a lo calculado.
   - Las llamadas que ya se guardaron con costo 0 se dejan así (decisión del usuario): lo de antes se ve en lo cobrado.

## Consecuencias

- Mantener los precios es revisar y aprobar, sin copiar cifras. El riesgo de un error en la lista de terceros queda en un precio sugerido que el admin compara con la página oficial antes de registrarlo.
- Si LiteLLM cambia el formato, el nombre del archivo o deja de publicarlo, el worker lo registra como error, Sentry lo recibe y el panel sigue con la última referencia guardada. Para cambiar de fuente basta con otro lector en `apps/worker/src/precios/referencia.ts`.
- Un modelo nuevo de un proveedor aparece en el buscador de Precios al día siguiente de llegar a la lista. En los agentes aparece cuando la clave del proveedor lo lista.
- Los precios por tramos (contextos muy largos) no se sugieren: si un agente los usa, el calculado queda por debajo de lo cobrado, y lo cobrado lo muestra.
- Las páginas oficiales enlazadas salen de la documentación de cada proveedor (2026-12-18); si una cambia, se actualiza `PAGINA_PRECIOS` en `apps/admin/src/lib/precios.ts`.
