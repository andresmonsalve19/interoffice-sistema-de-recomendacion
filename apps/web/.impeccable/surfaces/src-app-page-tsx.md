---
version: 1
slug: "src-app-page-tsx"
primary_target: "src/app/page.tsx"
related_targets: ["src/app/asesor"]
---

# Rediseño completo: asesor, panel y monitor

- **Alcance:** apps/web (identificación, chat, tarjetas, comparación, cotización, contacto), apps/admin (ingreso, todas las secciones del panel, gasto en vivo) y la página de estado de Uptime Kuma (lo que se puede tematizar).
- **Modo:** Operate. El mundo presta paleta, tipografía, densidad y un gesto propio; la navegación y los controles son los de siempre.
- **Público:** distribuidores y personas naturales (celular y computador por igual), quien administra el panel y quien vigila el servicio.
- **Trabajo:** encontrar la silla o la parte correcta, ver su precio de lista y enviar la cotización; en el panel, mantener catálogo, precios, IA y gasto sin errores.
- **Prueba:** WCAG 2.2 AA, axe sin violaciones, LCP ≤ 1,6 s, CLS 0 e INP ≤ 200 ms en Slow 4G (las cifras de la 6.5 no pueden empeorar).
- **Restricciones:** los colores del logo (PRODUCT.md); el precio siempre de la BD; las políticas se citan literal; CSP con nonce en el admin (sin estilos ni scripts en línea nuevos que la rompan).
- **Decisiones abiertas:** logo en vector (context/12 B80).

## Direction contract

**THESIS:** Barranquilla al mediodía: luz plena, suelo claro y sombras cortas y duras del mismo ángulo. Las sillas se ven como objetos reales parados en el piso. Rechaza el chat gris con burbujas azules y el tablero SaaS de tarjetas flotantes con sombra difusa.

**OWN-WORLD:** El fondo es blanco de sol. El piso arena (#EFE6D2) va solo bajo los productos. El riel o la cabecera va en índigo del logo (#2D318C) y el texto fuerte en marino (#00357A). El verde (#00A551) solo marca acciones: agregar, enviar, aprobar. Las sombras son cortas, duras y del mismo ángulo, teñidas de marino (6–8 px, sin desenfoque). Cada silla lleva su sombra elíptica inclinada en el piso. Los títulos van en Poppins y el texto en Figtree, con cifras tabulares. Raises:
- (App amable) el verde solo donde se actúa;
- (Señales de aeropuerto) en el celular, una sola decisión a la vez;
- (Tablero de estación) las filas de stock y gasto cambian en su sitio, sin mover columnas;
- (Manual con pestañas) el menú del panel muestra cuántos registros hay;
- (Atlas) un índice fijo de categorías;
- (Carátula numerada) el código siempre visible.

**STORY:** El cliente entra con su documento y ve su lista. Le cuenta al asesor lo que necesita y ve las sillas recomendadas paradas en el piso, con el precio de su lista. Las agrega y ve crecer su cotización a la derecha (en el celular, abajo). Al final la envía a su correo. El admin ve lo mismo en orden: menú con conteos, tablas que no saltan y gasto que avanza contra su tope.

**FIRST VIEWPORT:** En computador, a la izquierda va el riel índigo de 88 px con el logo y tres destinos. En el centro van el chat y las tarjetas de producto en fila de tres, sobre piso arena con sombra. A la derecha, un panel blanco de 400 px con «Mi cotización», el total y «Enviar cotización al correo» en verde. En el celular, la barra de menú va abajo y la cotización es una franja fija con el total.

**FORM:** Luz del Caribe, posición 7 de la lista propia (ronda 2). seed:7174706c438222bb

**FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
