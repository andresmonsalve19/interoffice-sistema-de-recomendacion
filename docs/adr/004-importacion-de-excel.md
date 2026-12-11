# ADR-004: Importación de Excel: revisión estricta y análisis aislado
- **Estado:** Aceptada
- **Fecha:** 2026-12-11
- **Relacionado:** [ADR-001](001-stack-tecnologico.md), [ADR-003](003-modelo-de-datos-y-migraciones.md), [docs/02 §1](../02-arquitectura.md), [docs/03 §9](../03-seguridad.md), [context/12 A22](../../context/12-pendientes-y-preguntas.md)

## Contexto
El admin carga por Excel la lista de precios (lista 1 y lista 2), los clientes (con el correo al que llega el código de la lista 2) y el stock. Un error en esos archivos cambia un precio o la lista de un cliente, así que el archivo es una entrada **no confiable**, aunque la suba un admin: puede venir de un tercero, de un equipo comprometido o de una cuenta robada.

exceljs 4.4.0 (ADR-001) lee el formato actual de Interoffice y arma las plantillas, pero:
- **Sin topes:** descomprime todo en memoria con JSZip y crea un objeto por cada celda de un rango combinado. Un .xlsx de 6 KB tumbaba el proceso.
- **No valida la estructura:** lee los elementos y los atributos distinto que Excel. Seis rondas de auditoría (docs/03 §9) encontraron archivos que en Excel muestran un precio, un documento o un correo y se importan con otro valor, sin dar error.
- **Es síncrono:** el tiempo límite de pg-boss no detiene un análisis que no cede el control.

## Decisión

### 1. Revisión estricta antes de exceljs (`prepararXlsx`)
- El ZIP se valida y se descomprime con topes, y cada parte se revisa con **saxes 5.0.1**, el mismo parser de exceljs. Después se rearma un ZIP **solo con las partes revisadas**, y exceljs abre ese ZIP, nunca el original.
- **Lo que se acepta** es lo que escriben Excel y exceljs:
  - la estructura de ECMA-376 en el libro, las hojas, los textos compartidos y los estilos;
  - relaciones y tipos de contenido canónicos;
  - formatos de número conocidos.
- **Lo que no encaja se rechaza:** el archivo nunca se "repara".
- **Topes del libro entero:** hojas, filas, celdas, texto, rangos y elementos. Todas las cifras están en docs/03 §9.

### 2. Lo que se ve es lo que se importa
- Los formatos de número que pueden mostrar otro valor se rechazan.
- El precio va por **lista cerrada** de formatos (`celdas.ts`). Con una gramática, cada ronda de la auditoría encontró una excepción.
- El código y la referencia van solo en General o Texto.
- **Clientes (y stock, tarea 2.5) rechazan cualquier fórmula del libro.** Las listas las aceptan e importan el último valor guardado, porque los Excel reales de Interoffice las usan; está pendiente decidir si se exigen valores pegados (context/12 A22).
- Las fórmulas **nunca se evalúan**.
- La vista previa del admin (fase 4), con las diferencias frente a la BD, es la defensa contra lo que no se detecta: letra blanca, formato condicional, formas encima de una celda.

### 3. Análisis aislado (`leerClientesAislado`, `leerListaPreciosAislado` y los que vengan)
- **La API y el worker usan solo los lectores aislados**, nunca los lectores directos.
- Cada análisis corre en un `worker_thread`:
  - sin las variables de entorno del proceso;
  - con tope de memoria (512 MB, mínimo 128) y tiempo límite (60 s) que termina el hilo.
- **Concurrencia:** como mucho **2 análisis a la vez y 8 en espera**; el siguiente pedido recibe `AnalisisOcupadoError`.
- **Lo que vuelve del hilo:** solo el resultado o el nombre y el mensaje de un error propio, sin `cause` ni pila.

### 4. Proceso propio para las importaciones (fases 3 y 8)
- El tope del hilo no es absoluto: V8 a veces cierra el proceso entero. Por eso las importaciones corren en un **proceso o contenedor propio**, con límite de memoria, separado de la cola de correos y OTP. Un archivo hostil no debe impedir que llegue el código de la lista 2.

### 5. Mensajes sin datos personales
- Los errores dicen la fila y la columna, nunca el documento, el nombre ni el correo (Ley 1581). Tampoco dicen el nombre de una hoja, que lo escribe quien arma el archivo.

## Alternativas consideradas
- **Usar exceljs tal cual con topes de tamaño del archivo:** no protege contra la amplificación (6 KB → caída) ni contra los archivos que Excel y exceljs leen distinto.
- **Otra librería (SheetJS, lector por *streaming*):** SheetJS ya no publica sus versiones nuevas en npm, y con cualquier lector habría que repetir la revisión de estructura frente a Excel. Un lector propio con saxes queda como plan B si exceljs tiene una vulnerabilidad alta sin parche (docs/02 §1).
- **Evaluar las fórmulas:** exigiría un motor de cálculo y resolver vínculos a otros libros (`[1]DISTRIBUIDOR!E4`). Se rechazó: más superficie de ataque y resultados distintos de los de Excel.
- **Solo el tiempo límite de la cola:** no detiene código síncrono.
- **Un proceso hijo por archivo en lugar de hilos:** aísla mejor, pero arranca más lento. Se deja para el proceso de importaciones de la fase 3, que puede combinar las dos cosas.

## Consecuencias
- **Más rechazos:** algunos archivos válidos para Excel se rechazan, por ejemplo con controles de formulario o con un formato de precio poco común. El mensaje dice qué cambiar. Los Excel reales de `assets/` y las plantillas pasan.
- **Pocas pruebas con archivos de Excel real:** en CI todos los .xlsx los arma exceljs o se hacen a mano. Hacen falta plantillas llenadas y guardadas en Excel de escritorio para detectar regresiones (context/12).
- **Topes:** un cambio en las reglas o en los topes de `prepararXlsx` necesita prueba de regresión y revisión de `auditor-seguridad`.
- **Lector nuevo:** cada lector nuevo (stock, productos) necesita su versión aislada y su error propio en el mapa de `aislado.ts`.
