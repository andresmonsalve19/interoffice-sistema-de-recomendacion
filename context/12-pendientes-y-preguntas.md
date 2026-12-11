# 12 · Pendientes y preguntas abiertas

> Aquí van las dudas que **no se resolvieron inventando**. Cada una indica a quién preguntar y qué hace el sistema mientras tanto.
> **Responsable:** U = usuario (Jaime) · I = Interoffice (Natali / comercial).
> **Prioridad:** 🔴 bloquea el MVP o la salida a producción · 🟡 afecta la calidad de la recomendación · ⚪ menor.

## A. Datos de catálogo y lista de precios
| # | Pendiente | Resp. | Prio. | Mientras tanto |
|---|---|---|---|---|
| A1 | **Código duplicado `600-0104-000020`** (NOVAISO y NOVAISO PP IMPORTADO). | I | 🔴 | En BD el código no será clave única: se usa un id interno y el importador avisa los duplicados. |
| A2 | **Código duplicado `600-0110-000010`** (TAP-E-AMARI y TAP-A-5). | I | 🔴 | Igual que A1. |
| A3 | **PRANNA, MURANO y SILVERTEX sin código**; SILVERTEX dice "MURANO" en la descripción. | I | 🟡 | Se cargan como "adicional de tapicería" **sin código** (no se inventa uno); se identifican por la referencia, que es única entre los productos sin código ([ADR-003](../docs/adr/003-modelo-de-datos-y-migraciones.md)). |
| A4 | EVO/TREK **EJ-261.MS BR006PP / EJ-281.MS BR006PP** dicen "BRAZO FIJO", pero BR006PP es ajustable. | I | ⚪ | La IA usa la característica del brazo (catálogo y lista de partes): ajustable. |
| A5 | Línea **KAN**: "MEC BASCULANTE" (lista) vs "mecanismo un bloqueo" (catálogo). ¿Son lo mismo? | I | 🟡 | La IA muestra el texto del catálogo. |
| A6 | **Peso máximo** soportado por silla: la garantía lo menciona, pero no está documentado. | I | 🟡 | La IA dice que comercial lo confirma; no inventa cifras. |
| A7 | **Medidas, dimensiones y colores** por modelo no están en el catálogo. | I | 🟡 | Igual que A6. |
| A8 | **VANA** "disponible a partir de agosto" (2026, ya pasó). ¿Ya está disponible? | I | ⚪ | Stock ficticio: DISPONIBLE con nota. |
| A9 | **TANDEM**: 9 ítems en la lista sin imagen ni ficha en el catálogo. | I | 🟡 | Se muestran sin foto, con la descripción de la lista. Pedir fotos. |
| A10 | **EXT-A-6**: el catálogo dice solo TREK; la lista dice TREK y AMARI. | I | ⚪ | Se toma la lista (más reciente y específica) y se marca para validar. |
| A11 | **EST-ISO (N) CAL 16** del catálogo vs "EST-NOVA (N) CAL.16 (PROD)" de la lista. ¿Es la misma pieza? Y ¿qué significan (INST) y (PROD)? | I | ⚪ | Mapeo marcado como probable ([13](13-mapeo-catalogo-lista.md)). |
| A12 | **A-NOVA**: el catálogo repite la descripción de E-NOVA ("Espalda…"). En la lista es asiento. | I | ⚪ | Se usa la lista. |
| A13 | **E-NOVA + A-NOVA**: el catálogo los muestra por separado y la lista tiene un precio combinado. ¿Se venden sueltos? | I | 🟡 | Se cotizan como paquete. |
| A14 | **Kits para tapizar**: el catálogo muestra opciones de brazos, pero la lista no tiene esas variantes. ¿Los brazos se cotizan aparte? | I | 🟡 | La IA sugiere agregar los brazos como parte aparte (sección BRAZOS), indicando que comercial confirma. |
| A15 | **Tornillos** TR-100/200/210/GOLOSO: ¿a qué pieza o silla corresponde cada uno? | I | ⚪ | La IA no lo infiere; remite a comercial. |
| A16 | Definiciones 🛈 del [glosario](11-glosario.md) (MS, MB2, MB3, syncro, nylon vs goma…). ¿Son correctas? | I | 🟡 | Se usan como explicación general, no como especificación. |
| A17 | **Compatibilidades** entre partes y sillas, más allá de las explícitas en [13](13-mapeo-catalogo-lista.md). Es clave para el experto en repuestos. | I | 🟡 | Solo se usan las explícitas. En el seed, las que nombran un tipo de silla (CN-50: "columna secretarial" o "cajero") se resuelven por ese texto literal del catálogo, y las que nombran una "línea" se resuelven a sus modelos; todas esas quedan **sin verificar**. |
| A18 | **Imágenes en alta resolución** de los productos (las actuales salen del PDF). | I | ⚪ | Se usan los recortes del PDF. |
| A19 | La lista está fechada en **abril 2026**. ¿Sigue vigente? | I | ⚪ | Los datos son ficticios; el admin cargará la lista real. |

## B. Negocio y reglas
| # | Pendiente | Resp. | Prio. | Mientras tanto |
|---|---|---|---|---|
| B1 | **Presupuesto mensual de IA**: la transcripción menciona "500000 por día / al mes" y "250000", sin confirmar. | U/I | 🟡 | El admin configura un tope mensual; se mide el consumo real en el piloto. |
| B2 | **¿Hay pedido mínimo, descuentos por volumen o condiciones especiales para distribuidores?** No aparece en las fuentes. | I | 🟡 | La IA no ofrece descuentos. |
| B3 | **Validez de la cotización** (días) y texto legal del PDF. | I | 🔴 | Propuesta: "Precios sujetos a cambio sin previo aviso; disponibilidad sujeta a confirmación". Validar antes de producción. |
| B4 | ¿A qué correos llega la copia de cada cotización? (comercial@, natali_abello@…) | I | 🔴 | Configurable en el admin. |
| B5 | Texto de **autorización de tratamiento de datos** (Habeas Data) y política de privacidad de Interoffice. | I | 🔴 | Se usa un borrador que debe revisar Interoffice o su asesor legal. |
| B6 | ¿Cómo se clasifican los clientes en lista 2 ("repetitivo")? ¿Lo decide solo comercial? | I | ⚪ | Lo asigna el admin manualmente o por Excel. |
| B7 | El **SLA de 20 días** de la reunión frente al alcance pedido (admin completo, IA multiagente, aprendizaje). | U | 🔴 | Propuesta: MVP = fases 1–6; fases 7–9 después (ver `docs/01-plan-maestro.md`). |
| B8 | **Tiempos de entrega y fletes**: "sujeto a programación de despacho". | I | ⚪ | La IA cita la condición; no promete fechas. |
| B9 | ¿El asesor debe ofrecer **contacto humano** (teléfono o WhatsApp) en algún punto? | U/I | ⚪ | Se muestran los teléfonos y correos de [01](01-empresa-interoffice.md) como salida. |

## C. Infraestructura y cuentas
| # | Pendiente | Resp. | Prio. | Mientras tanto |
|---|---|---|---|---|
| C1 | **Dominio provisional**: cuál comprar y a nombre de quién. | U | 🔴 | — |
| C2 | Acceso al **DNS de interoffice.com.co** y al WordPress para la migración final. | I | ⚪ | Fase 9. |
| C3 | **Proveedor de correo transaccional** (Resend o Brevo) y remitente (p. ej. `cotizaciones@<dominio>`). | U | 🔴 | En desarrollo se usa Mailpit. |
| C4 | **Proveedor y clave de IA inicial** (OpenAI, Anthropic o Gemini) y quién paga. | U/I | 🔴 | Sistema agnóstico: se cambia desde el admin. |
| C5 | Cuenta de **GitHub** (organización o personal) y quién es dueño del repo. | U | 🔴 | — |
| C6 | Usuarios del **admin** (nombres, correos, roles). | U/I | 🔴 | Se crea un superadmin inicial. |
| C7 | **Datos del piloto** (tarea 8.7): ¿el piloto en el VPS usa los datos ficticios o ya la lista y los clientes reales? | U | 🟡 | El seed ficticio (`pnpm db:semilla`) solo corre en local y en CI (lo impiden sus guardas). Los datos del piloto se cargarían por Excel desde el admin. |

## D. Futuro (fuera del alcance actual, confirmado)
- Botón de WhatsApp y bot de WhatsApp.
- Estado de pedidos (existe `assets/PROGRAMACION PRODUCCION Y VENTAS 2025 NOVIEMBRE.xlsx`, unos 660 pedidos con estados por color).
- Aprendizaje con el historial de pedidos.
