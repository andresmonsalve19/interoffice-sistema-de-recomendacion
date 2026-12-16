# 10 · Requerimientos del sistema

> Fuentes: el pedido del usuario (Jaime) en Claude Code, sus respuestas a las preguntas de aclaración (dic. 2026) y la reunión de levantamiento ([02](02-reunion-levantamiento.md)). El plan técnico está en `docs/`.

## 1. Objetivo
Un sitio web con IA que atienda 24/7 a los clientes de Interoffice (distribuidores y personas naturales). La IA hace preguntas, **entiende lo que el cliente necesita** y lo ayuda a elegir **todos los ítems correctos** (sillas, partes, kits y tapizados), con cantidades y qué hacer. Muestra el precio de **su lista** y genera una **cotización por correo**.

> Aclaración del usuario: "que la IA le recomiende lo mejor para el usuario, lo que él desea buscar… que quede satisfecho con la búsqueda y recomendación **más allá de precios**, que lo ayudes a seleccionar los ítems o productos que necesita". Es decir, no se optimiza el precio sino que la necesidad quede resuelta.

## 2. Requerimientos funcionales

### 2.1 Cliente (ruta pública)
| ID | Requerimiento | Origen |
|---|---|---|
| RF-C1 | Acceso **sin login**: elige persona natural o empresa e ingresa su cédula o NIT. | Usuario |
| RF-C2 | Si el documento está registrado se usa su lista. **No registrado → lista 1.** | Usuario |
| RF-C3 | Registro con: **tipo** (natural o jurídica), **nombre o razón social**, **documento** y **correo**, más autorización de Habeas Data. | Usuario |
| RF-C4 | **Todo cliente entra con documento y contraseña** (lista 1 y lista 2), sin código al correo; antes era OTP al correo para la lista 2. | Usuario (opción 1; cambiado en B88) |
| RF-C5 | Chat con el asesor IA: preguntas guiadas, recomendación con justificación, alternativas, complementos y comparación. | Usuario + reunión |
| RF-C6 | Tarjetas de producto con foto, características, precio de su lista (más IVA) y disponibilidad. | Usuario |
| RF-C7 | Carrito y **cotización en PDF enviada por correo** (al cliente, con copia a comercial). | Usuario |
| RF-C8 | Mostrar las condiciones comerciales, la garantía y las advertencias cuando apliquen. | Catálogo |
| RF-C9 | El asesor se llama **Offi**. El cliente lo ve como «Offi · su asesor» en el chat, en cada respuesta y en el menú («Volver con Offi»). En el panel, el agente técnico sigue siendo `asesor` y se muestra como «Asesor (Offi)». Su avatar es un robotcito de Interoffice. Saluda una vez por el nombre de la persona o la empresa («¡Hola, {nombre}! 👋 Soy Offi…»), trata de «usted», es amable, profesional, cercano, proactivo y muy respetuoso, y usa pocos emojis con sentido (máx. 2 por respuesta, nunca en precios ni políticas). Detalle en la skill `.claude/skills/offi`. | Usuario (2026-12-15) |

### 2.2 Administrador (ruta protegida)
| ID | Requerimiento | Origen |
|---|---|---|
| RF-A1 | CRUD de **productos**: foto(s), descripción, características, categoría, estado y stock. | Usuario |
| RF-A2 | CRUD de **listas de precios** y de sus **ítems** (crear, editar y eliminar listas). | Usuario |
| RF-A3 | Asignar o reasignar la **lista de cada cliente**; CRUD de clientes. | Usuario |
| RF-A4 | **Carga masiva por Excel** de clientes, listas de precios, productos y stock, para reemplazar los datos ficticios por los reales "solo cargando exceles". Con vista previa y validación. | Usuario |
| RF-A5 | **Inventario:** estado por producto (disponible, agotado, próximamente con fecha) más **stock numérico** editable y cargable. | Usuario |
| RF-A6 | Gestión de **claves de IA** (Gemini, OpenAI, Anthropic): cambiar de proveedor solo con cambiar la clave o la selección. | Usuario |
| RF-A7 | **Gasto de IA en tiempo real**: hoy, mes, por agente y por conversación, con tope y alertas. | Usuario |
| RF-A8 | **Propuestas de mejora** de los agentes: el admin las revisa y aprueba; se pueden revertir. | Usuario (opción "proponen y tú apruebas") |
| RF-A9 | Ver conversaciones, cotizaciones y retroalimentación. | Plan |
| RF-A10 | Auditoría de todos los cambios. | Plan (seguridad) |

### 2.3 Agentes de IA
| ID | Requerimiento | Origen |
|---|---|---|
| RF-IA1 | Agentes especializados: asesor, experto en repuestos, cotizador y guardián de políticas. | Usuario |
| RF-IA2 | Agentes que **se automejoran**: evaluador y optimizador, que **proponen** cambios; el admin aprueba. | Usuario |
| RF-IA3 | Agnóstico de proveedor (Gemini, OpenAI, Anthropic). | Usuario |
| RF-IA4 | La IA **no inventa** precios, stock, plazos, descuentos, pesos ni medidas. | Usuario ("no inventes nada") + políticas |

## 3. Requerimientos no funcionales
| ID | Requerimiento |
|---|---|
| RNF-1 | **Seguridad alta**: "es información muy confidencial". El admin está muy protegido: Cloudflare Access, 2FA, reautenticación en acciones sensibles y auditoría. Un solo rol de admin, con acceso completo (decisión del usuario, 2026-12-11). |
| RNF-2 | Frontend y backend **separados**; dos rutas: cliente pública y admin protegida. |
| RNF-3 | Base de datos relacional (PostgreSQL). |
| RNF-4 | Despliegue en **Hostinger VPS KVM 2** desde **GitHub**, con guía paso a paso. También se documentan alternativas baratas. |
| RNF-5 | **Dominio propio provisional**; después se migra a interoffice.com.co. |
| RNF-6 | Español de Colombia; precios en COP más IVA 19%. |
| RNF-7 | Cumplimiento de la Ley 1581 de 2012 (Habeas Data). |
| RNF-8 | Costos de IA medibles por cliente o conversación (acuerdo de la reunión). |
| RNF-9 | Accesibilidad WCAG 2.2 AA y uso móvil (los distribuidores consultan desde el celular). |

## 4. Decisiones confirmadas por el usuario
| Tema | Decisión |
|---|---|
| Datos | Todos los datos entregados son **ficticios**. NIT, cédulas, correos y stock **inventados** y marcados como prueba. |
| Lista 2 | Documento y contraseña, como la lista 1 (B88); el registro pide correo y contraseña. |
| Hosting | Hostinger **VPS KVM 2**. |
| Alcance adicional | **Cotización por correo: sí.** WhatsApp, estado de pedidos e historial: **futuro**. |
| Inventario | Estado por producto + stock numérico desde el admin (ficticio por ahora). |
| Automejora | Los agentes proponen y el admin aprueba. |
| Dominio | Propio provisional. |
| Memoria | "Memoria" = carpeta `context/` con un `.md` por tema. |
| Forma de trabajo | **"No inventes nada, valida conmigo antes."** Las dudas van a [12](12-pendientes-y-preguntas.md). |

## 5. Fuera de alcance (por ahora)
- Botón y bot de WhatsApp.
- Estado de pedidos.
- Aprendizaje con el historial de pedidos.
- Pagos en línea.
- Login con contraseña para clientes.
