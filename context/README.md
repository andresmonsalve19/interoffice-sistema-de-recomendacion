# context/: memoria del proyecto

Esta carpeta es la **memoria** del proyecto *Sistema de recomendación con IA para Comercializadora Interoffice S.A.S.*: un `.md` por tema, con todo lo que se sabe del negocio, el catálogo, los precios, los clientes y los requerimientos. Cualquier persona o agente que trabaje en el proyecto debe leerla antes de tomar decisiones.

> ⚠️ **Regla de oro: datos ficticios hasta la carga real.** Según el usuario, todos los archivos entregados (listas de precios, clientes, catálogo) tienen **datos falsos** que sirven para construir y probar el sistema. Los NIT, cédulas, correos y stock fueron **inventados** y están marcados `es_dato_prueba = SI`. Los datos reales se cargarán por Excel desde el admin.
>
> ⚠️ **No inventar.** Lo que no está en estas fuentes va a [12-pendientes-y-preguntas.md](12-pendientes-y-preguntas.md) y se valida con el usuario.

## Índice
| Archivo | Contenido |
|---|---|
| [01-empresa-interoffice.md](01-empresa-interoffice.md) | La empresa: qué hace, cómo vende, contactos, ubicación y horarios. |
| [02-reunion-levantamiento.md](02-reunion-levantamiento.md) | Resumen de la reunión de levantamiento: necesidades, acuerdos y ambigüedades. |
| [03-catalogo-productos.md](03-catalogo-productos.md) | Los 87 productos del catálogo PDF con características e imagen. |
| [04-condiciones-comerciales.md](04-condiciones-comerciales.md) | Condiciones comerciales (texto fiel, pág. 2). |
| [05-garantia.md](05-garantia.md) | Garantía (texto fiel, pág. 3). |
| [06-advertencias-de-uso.md](06-advertencias-de-uso.md) | Advertencias de uso (texto fiel, pág. 4). |
| [07-listas-de-precios.md](07-listas-de-precios.md) | Listas 1 y 2: reglas, paquetes, anomalías y tabla completa. |
| [08-clientes-y-asignacion.md](08-clientes-y-asignacion.md) | 65 clientes ficticios, su lista y las reglas de identificación con contraseña. |
| [09-inventario-ficticio.md](09-inventario-ficticio.md) | Stock y estado ficticios por producto. |
| [10-requerimientos-sistema.md](10-requerimientos-sistema.md) | Requerimientos funcionales y no funcionales, y decisiones confirmadas. |
| [11-glosario.md](11-glosario.md) | Términos técnicos (mecanismos, columnas, brazos, materiales…). |
| [12-pendientes-y-preguntas.md](12-pendientes-y-preguntas.md) | Dudas abiertas, a quién preguntar y qué se hace mientras tanto. |
| [13-mapeo-catalogo-lista.md](13-mapeo-catalogo-lista.md) | Correspondencia catálogo ↔ códigos de la lista de precios y compatibilidades. |

## Datos y recursos
| Ruta | Contenido |
|---|---|
| `data/listas-precios.csv` | 156 ítems normalizados: código, referencia, descripción, lista 1, lista 2 y paquete. |
| `data/clientes-ficticios.csv` | 65 clientes con tipo, documento ficticio, DV, correo `@example.com` y lista. |
| `data/stock-ficticio.csv` | Stock y estado ficticios por código. |
| `data/catalogo.csv` | Los 87 productos del catálogo con sus filas en la lista, características, mecanismos, brazos e imagen. Se genera desde [03](03-catalogo-productos.md) + [13](13-mapeo-catalogo-lista.md) con `scripts/datos/generar-catalogo.mjs`; no se edita a mano. |
| `catalogo/imagenes/<categoria>/<producto>.png` | 87 imágenes de producto recortadas del PDF. |
| `catalogo/paginas/pagina-NN.png` | Render de las 25 páginas del catálogo. |

## Fuentes originales (`assets/`, solo lectura)
- `Reunión Levantamiento _ COMERCIALIZADORA INTEROFFICE S.A.S..docx`: transcripción de la reunión.
- `CATALOGO DE PRODUCTOS.pdf`: catálogo (25 páginas).
- `LISTA DE PRECIOS EN EXCEL 1.xlsx` / `…2.xlsx` / `LISTA DE PRECIOS.pdf`: listas de precios.
- `CLIENTES LISTA DE PRECIO.xlsx`: clientes y lista asignada.
- `PROGRAMACION PRODUCCION Y VENTAS 2025 NOVIEMBRE.xlsx`: pedidos (para una fase futura).

## Cómo mantener esta memoria
- Un tema por archivo. Si algo cambia, se actualiza el archivo del tema, no se duplica.
- Cuando Interoffice responda un pendiente, se mueve la respuesta al archivo del tema y se marca como resuelto en [12](12-pendientes-y-preguntas.md).
- Los textos de políticas (04, 05, 06) son **literales**: no se reescriben.
