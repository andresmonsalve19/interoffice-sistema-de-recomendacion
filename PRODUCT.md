# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Clientes de Interoffice** (`apps/web`, el asesor): distribuidores de todo el país, que son la mayoría, y personas naturales. Llegan sin saber exactamente qué silla o qué repuesto necesitan. Hoy esa consulta se hace por WhatsApp o llamada, unas 20 a 30 por día. Usan el celular y el computador por igual (decisión del usuario, 2026-12-15). Su trabajo es describir la necesidad, recibir opciones con el precio de su lista y salir con una cotización en el correo.
- **Quien administra** (`apps/admin`, el panel): personal de Interoffice con un solo rol de administrador y acceso completo. Mantiene el catálogo, los precios, los clientes y el stock (casi siempre cargando Excel), configura la IA, vigila su gasto, revisa conversaciones y aprueba las mejoras que proponen los agentes.
- **Monitoreo:** el tablero de gasto de la IA en vivo, dentro del panel, y Uptime Kuma, que lo usa quien opera el sistema.

## Product Purpose

Un asesor con IA que atiende las 24 horas, también los fines de semana. Pregunta, entiende la necesidad y recomienda todos los ítems correctos del catálogo (sillas, partes, kits y tapizados), con el precio de la lista del cliente (1 o 2, según su NIT o cédula), más IVA 19 %. También envía la cotización en PDF por correo.

El éxito es que el cliente quede satisfecho con la recomendación «más allá de precios», y que el área comercial reciba menos consultas repetidas por WhatsApp.

## Positioning

Es el catálogo de Interoffice con un asesor que conoce los mecanismos, las bases, las columnas y los repuestos de cada silla. El precio que muestra sale siempre de la base de datos y de la lista atada a la sesión del cliente, nunca del texto de la IA. Un chat genérico no puede dar el precio correcto por cliente ni la compatibilidad de partes.

## Operating Context

- **Proceso actual:** el cliente escribe por WhatsApp, el área comercial le manda fotos del catálogo PDF hasta dar con la silla, y la orden de compra llega por WhatsApp o correo.
- **Lo que reemplaza el asesor:** la búsqueda guiada y la cotización, no el pedido.
- **Panel:** se usa en escritorio, en jornada laboral. La carga masiva por Excel con vista previa es el flujo principal para poner los datos reales.
- **Gasto de la IA:** se mira en vivo, con un tope mensual.

## Capabilities and Constraints

- **Asesor (cliente):**
  - Identificación sin login: tipo de persona y documento, con Turnstile.
  - Registro con autorización de Habeas Data (Ley 1581 de 2012). La lista 2 exige un código que llega al correo registrado.
  - Chat con la respuesta en vivo, tarjetas de producto con foto, características, precio de su lista más IVA y disponibilidad.
  - Comparación y «ver otra opción».
  - Carrito, cotización en PDF por correo, 👍/👎 por respuesta y «Hablar con un asesor».
- **Panel:**
  - Ingreso con contraseña y TOTP, detrás de Cloudflare Access.
  - Tablas de productos, listas y clientes con filtros y edición en línea, e importación de Excel.
  - Claves de IA, modelo por agente, prompts versionados, gasto en vivo, propuestas de mejora, memoria de casos, conversaciones, cotizaciones, retroalimentación, auditoría y Mi cuenta.
- **Restricciones técnicas:**
  - Next.js y Tailwind en las dos apps.
  - CSP estricta con nonce: sin estilos ni scripts de terceros en línea.
  - Las políticas (condiciones, garantía y advertencias) se citan literalmente.
  - Precios en COP más IVA 19 %.
- **Idioma:** español de Colombia en toda la interfaz.
- **Abierto:** el dominio definitivo (hoy `asesor.noevia.tech`, después interoffice.com.co) y los datos reales (hoy todo es ficticio y va marcado como prueba).

## Brand Commitments

- **Nombre:** Comercializadora Interoffice S.A.S.; en el logo, «Interoffice S.A.S.».
- **Marca tomada del catálogo PDF** (decisión del usuario, 2026-12-15: «Usa los del catálogo PDF»):
  - **El logo:** un «I» verde en forma de reloj de arena sobre un globo de líneas azules, con «Interoffice S.A.S.» en azul índigo.
  - **Colores medidos en el catálogo:**
    - verde del logo `#00A551`
    - índigo del logo `#2D318C`
    - índigo de los títulos `#070886`
    - azul marino de los marcos de la portada `#00357A`
    - azul de las líneas del globo `#3F4DA2`
- **Nombre del asesor:** **Offi** (decisión del usuario, 2026-12-15). El cliente lo ve como «Offi · su asesor»; en el panel, el agente se muestra como «Asesor (Offi)».
- **Voz:** cercana y clara, de asesor comercial colombiano que trata de «usted». Amable, profesional, proactivo y muy respetuoso; pocos emojis y con sentido. Sin promesas que no estén en las políticas. La guía completa está en la skill `.claude/skills/offi`.

## Evidence on Hand

- **Logo:** `assets/CATALOGO DE PRODUCTOS.pdf` (solo lectura). Solo existe en mapa de bits: la versión del pie de página mide 386 × 112 px. **Falta un logo vectorial (SVG) o en alta resolución**, que debe pedirse a Interoffice (context/12 B80).
- **Fotos de producto:** 87, con fondo blanco, en `context/catalogo/imagenes/<categoria>/`, más las 25 páginas en `context/catalogo/paginas/`.
- **Datos de contacto:** los del catálogo (context/01): teléfonos, sitio web y dirección.
- **Tipografías del catálogo:** Poppins Bold en los títulos y Questrial en el texto. Son evidencia, no un compromiso.
- **Lo que no hay y no se inventa:** testimonios, cifras de clientes, reseñas y garantías distintas de las del catálogo. Los precios, NIT, cédulas, correos y stock de hoy son ficticios.

## Product Principles

1. **El precio es un dato, no una frase:** siempre de la base de datos, con la lista de la sesión, más IVA.
2. **Resolver la necesidad antes que vender:** guiar hasta todos los ítems correctos, con cantidades y compatibilidad.
3. **No inventar:** lo que no está en el catálogo o en las políticas no se afirma.
4. **El panel protege datos confidenciales:** cada acción sensible se confirma y queda auditada.
5. **Celular y escritorio valen lo mismo:** ninguna función del asesor queda escondida en un tamaño.

## Accessibility & Inclusion

WCAG 2.2 AA en las dos apps, sin violaciones de axe (fase 6.5). El composer del chat es fijo abajo y lo enfocado nunca queda tapado (2.4.11). En Slow 4G las métricas medidas son LCP ≤ 1,6 s, CLS 0 e INP de 152 ms, y no deben empeorar.
