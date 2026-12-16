# ADR-039: Rediseño del panel admin con el diseño «Luz del Caribe»

- **Estado:** Aceptada
- **Fecha:** 2026-12-16
- **Relacionado:** [docs/11](../11-plan-rediseno-panel.md), [context/12 B94](../../context/12-pendientes-y-preguntas.md), [ADR-012](012-frontend-del-panel-admin.md), [ADR-021](021-web-del-cliente.md)

## Contexto

El usuario pidió que el panel quede igual al diseño «Luz del Caribe» del artefacto (copia en `docs/diseno/panel/`). Ese diseño ya lo usa la web del cliente: índigo y verde de la marca sobre un fondo de arena, con Poppins y Figtree.

El panel venía con grises de Tailwind y una barra de secciones arriba. Además, el diseño muestra funciones que el panel no tiene. Esas funciones se hacen por etapas (docs/11).

## Decisión

1. **Los mismos tokens de la web.** Están en `@theme` de `apps/admin/src/app/globals.css`, más los pocos que el panel necesita:
   - colores: arena media, filete claro, lila suave y error claro;
   - radios: campo, tabla y diálogo;
   - sombras: actual, diálogo y menú.

   Ninguna página usa grises de Tailwind. Las fuentes se sirven desde el panel con `next/font/local`, y la CSP sigue con `font-src 'self'`.
2. **Componentes base con las medidas del diseño.** Están en `componentes/ui.tsx`, `tabla.tsx`, `pagina.tsx`, `regreso.tsx` y `codigo-seis.tsx`.
   - Campo de 46 px con borde de 1,5 px; botón de 44 px y de 36 px el chico.
   - Fichas en píldora; tabla con encabezado en arena clara y celdas de 11 × 14 px.
   - Sección `.sec-c`, encabezado de página y píldora «Volver a».
   - El código de la app va en 6 casillas, con pegado y `one-time-code`.

   Las pantallas se arman con estos componentes, sin estilos sueltos.
3. **Menú lateral** de 248 px, plegable a 76 px y recordado en el equipo con la misma clave del diseño (`panel-menu-plegado`).
   - Lleva íconos, el grupo «Inteligencia artificial» y los totales de cada sección.
   - Abajo está la cuenta, con iniciales, nombre y correo, y su menú.
   - En celular y tableta vertical (menos de 1024 px) se ve una cabecera índigo y el mismo menú va en un cajón (`<dialog>`). El usuario pidió el panel también en celular (B94).
   - Los totales salen de `GET /admin-api/panel/conteos`: solo cuenta filas, sin filtros, igual que los listados. Las propuestas cuentan solo las pendientes.
   - El correo del menú sale de `GET /admin-api/auth/sesion`, que ahora lo devuelve: es el de la misma persona que tiene la sesión.
4. **Dónde no se sigue el diseño al pie de la letra, por accesibilidad:**
   - El borde de los campos va en `#8A826E` (3,8:1) en lugar de `#B9B19D` (2,1:1). WCAG 1.4.11 pide 3:1.
   - El anillo de foco va en verde oscuro `#006B33` en lugar de `#00A551`, que sobre blanco no llega a 3:1. Sobre el índigo del menú va en blanco, como en el diseño.
   - Las etiquetas del menú plegado y el menú de la cuenta se ubican fijos en la pantalla. Así el menú se puede desplazar en pantallas bajas sin recortarlos.
5. **Auditoría de diseño en cada etapa.** El agente de diseño compara cada pantalla con su `.dc.html`. Las capturas se toman con Playwright a 1440 × 980 y a 390 × 844 contra el panel local.

## Consecuencias

- Cada etapa de docs/11 cambia el aspecto de sus pantallas sin tocar su lógica. Lo nuevo de la API va con su propio ADR (ADR-040 en adelante).
- El correo del admin queda en la respuesta de la sesión. No es un dato nuevo para quien ya tiene la sesión, y nunca va a la auditoría ni a los registros.
