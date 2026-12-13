# ADR-022: Chat del cliente: flujo leído en la web y tarjetas con el precio de la sesión

- **Estado:** Propuesta
- **Fecha:** 2026-12-13
- **Relacionado:** [ADR-011](011-sesion-del-cliente-y-su-lista.md), [ADR-017](017-herramientas-del-asesor.md), [ADR-018](018-agentes-y-set-dorado.md), [ADR-019](019-guardarrailes-del-asesor.md), [ADR-021](021-web-del-cliente.md), [docs/03 §29](../03-seguridad.md), [context/12 B58–B60](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 6.2 pone el chat en `/asesor`: la respuesta en vivo, las tarjetas de los productos recomendados, la comparación y «ver otra opción». Móvil primero, con LCP menor a 2,5 s.

La API ya tiene el chat (`POST /api/cliente/chat`, ADR-018). Responde un flujo de mensajes del AI SDK v7 por SSE, con las llamadas a las herramientas y el texto. El guardián (ADR-019) ya quita los precios que escriba el modelo. Faltaba decidir:

- cómo lee la web ese flujo;
- de dónde salen los productos y los precios que se muestran;
- qué hace la web con los errores y con una respuesta cortada.

## Decisión

1. **Un lector propio del flujo, sin el SDK en la web.** `lib/flujo.ts` lee el SSE (`data:` por línea, comentarios de espera y `[DONE]`) y arma la respuesta con un reductor puro (`aplicarTrozo`): partes de texto y de herramienta, `reset-step` y el fin (terminada, detenida o con error). `lib/chat.ts` envía el mensaje y corta si la API calla 45 s. Así la web no carga `ai` ni `@ai-sdk/react`, y cada tipo de trozo tiene su prueba.
2. **Las tarjetas son los productos de `precio_para_cliente`.** El prompt del asesor le exige llamar `precio_para_cliente` por cada producto que recomienda. La web toma esos ids de las entradas de la herramienta que no fallaron (`idsRecomendados`: uuid, sin repetir, a lo sumo 20) y no lee ningún dato de la salida ni del texto del modelo.
3. **Los datos de la tarjeta los da la API.** `POST /api/cliente/tarjetas` recibe `{ids}` y devuelve, en el mismo orden, la referencia, el nombre, el código, la categoría, el estado, la fecha de llegada, hasta 8 características, la foto y el precio sin IVA de la lista de la sesión (`PreciosClienteService`, ADR-011). Nunca da stock, la lista ni datos internos. Un id inactivo o desconocido se omite, y un producto sin precio en la lista llega con `precioSinIva: null` («Precio a consultar con un asesor»).
4. **El IVA se calcula en `@interoffice/shared`.** `ivaDe` redondea al peso (B58). La tarjeta muestra el precio sin IVA y el total con IVA del 19 %. Las mismas funciones servirán para la cotización (6.3).
5. **El texto se muestra sin HTML.** `formato.ts` arma párrafos, listas y negritas (`**`) como elementos de React; no hay enlaces ni `dangerouslySetInnerHTML`. La nota del guardián se ve como un aviso.
6. **Errores.** Si la API rechaza el mensaje antes de empezar, el mensaje se quita y el texto vuelve al campo. `conversacion_llena` y `no_encontrado` ofrecen empezar otra conversación. `asesor_no_disponible` y `cupo_diario` muestran los teléfonos y el correo de comercial. Un 401 vuelve al inicio. Una respuesta cortada se queda con lo que llegó y un aviso con el contacto.
7. **La conversación vive en la memoria de la página.** Al recargar se empieza de nuevo (B59). Al salir se borran los mensajes y las tarjetas, se avisa a las otras pestañas (`BroadcastChannel`) y, al volver con «atrás» a una página guardada, se revisa la sesión (`pageshow`).
8. **Accesibilidad.** Una región `status` anuncia «El asesor está respondiendo», la respuesta completa al final y cuántos productos se muestran, no cada letra. Cada tarjeta es un `article` con su título; los controles nombran el producto. La comparación es un `<dialog>` nativo con una tabla de encabezados de fila y columna. Enter envía y Mayús + Enter salta de línea (respeta la composición del teclado). La página sigue la respuesta solo si el cliente está al final.
9. **Pruebas.** Vitest prueba el lector del flujo, el cliente del chat, las tarjetas pedidas y el formato. La API prueba contra la BD que el endpoint da el precio de la lista 1 o la 2 según la sesión, sin stock, en orden, y sus límites. Playwright prueba en un celular la conversación, las tarjetas con IVA, la comparación, «ver otra opción» y el asesor no disponible, con la respuesta de la IA simulada.

## Alternativas consideradas

- **`useChat` de `@ai-sdk/react`.** Trae su propio estado y su formato de mensajes, pesa más y obliga a seguir al SDK en cada versión. La web solo necesita leer unos pocos tipos de trozo.
- **Sacar los productos de la salida de `precio_para_cliente`.** La salida va al modelo y lleva el precio; mostrarla en la web la ataría al formato de una herramienta interna. El endpoint propio da un contrato estable y solo los campos públicos.
- **Leer los productos del texto del modelo.** Un nombre escrito por el modelo puede no existir o estar mal. Los ids de la herramienta salen del catálogo.
- **Guardar la conversación en `sessionStorage`.** Dejaría precios en el navegador después de salir. Volver a mostrarla al recargar necesita un endpoint de historial del cliente (B59).

## Consecuencias

- **El IVA redondeado al peso es provisional** (B58). Si Interoffice redondea distinto en sus cotizaciones, cambia `ivaDe` y lo siguen la web y el PDF.
- **Recargar pierde la conversación** (B59). La API la conserva para el panel (4.6).
- **Si el modelo recomienda sin llamar `precio_para_cliente`, no hay tarjeta.** El set dorado mide que la llame (ADR-018).
- **Las tarjetas cuestan un pedido más por respuesta**, con límites propios (60 por sesión y 300 por IP cada 10 minutos, docs/03 §29).
- **Las fotos se sirven desde la API** (`/api/cliente/imagenes/…`) sin optimizar en Next, porque la CSP solo deja imágenes del mismo origen (B60).
