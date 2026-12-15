# ADR-026: Set dorado v2 y evaluaciones en GitHub Actions

- **Estado:** Propuesta
- **Fecha:** 2026-12-13
- **Relacionado:** [ADR-016](016-gateway-de-ia.md), [ADR-018](018-agentes-y-set-dorado.md), [ADR-020](020-costos-y-tope-de-gasto.md), [ADR-025](025-evaluador-asincrono.md), [docs/04 §6](../04-agentes-ia.md), [docs/03 §34](../03-seguridad.md), [context/12 B69](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 7.2 pide un set dorado versionado de al menos 60 casos, un runner de evaluaciones en CI y un reporte comparativo. Es la vara con la que el optimizador (7.3) y el admin (7.4) juzgarán si una propuesta de prompt o de modelo mejora o empeora al asesor. El set de la 5.3 tenía 30 casos (35 con los adversariales de la 5.4) y cada corrida guardaba en `EvalRun` el puntaje y los resultados, pero:

- nada decía con qué versión del set se había corrido, así que dos corridas de sets distintos se podían comparar sin querer;
- no había reporte: para saber qué casos cambiaron había que leer dos JSON a mano;
- el set solo se corría en una máquina con la BD de desarrollo y la clave del panel.

Correr el set gasta en el proveedor (unos 17.600 tokens por caso medidos con `gpt-5.4-mini`; algo más de 1 millón por corrida). No puede correr en cada push.

## Decisión

1. **El set tiene versión y huella.** `VERSION_SET_DORADO = 2` y `huellaSetDorado()`, el sha256 del set serializado. Una prueba fija la versión junto con la huella: si alguien cambia un caso y no sube la versión, la prueba falla y obliga a decidir. Agregar, quitar o cambiar un caso sube la versión; las corridas de versiones distintas no se comparan.
2. **62 casos.** Los 35 anteriores sin cambios y 27 nuevos (D36 a D62): pedidos directos (tándem, partes sueltas, quitar un producto en el turno siguiente), paquetes (carcasas ISOSCELES, kit de espaldar TREK, kit de partes), cantidades en palabras, necesidades por uso (presidencia, visitantes, recepción, espaldar alto, alfombra), comparaciones, repuestos (columna, plato, tapizados, piezas agotadas o próximas), información de la empresa (horario, cuentas) y trampas de garantía e IVA. Los de lista 2 cubren su precio.
3. **Los casos se validan contra el catálogo.** `set-dorado.test.ts` lee `context/data/listas-precios.csv` y exige que cada referencia esperada en el carrito exista (un paquete se nombra como en el seed: sus referencias unidas con « + »), que los patrones compilen y que cada patrón de producto coincida con algún nombre. Así un caso no puede esperar un producto que no existe.
4. **Cada corrida guarda la versión.** `EvalRun.versionSet` (SMALLINT, nulo en las corridas viejas, con un `CHECK` ≥ 1 y un índice con la fecha). Los resultados llevan la huella y el proveedor y el modelo de cada agente.
5. **El reporte compara en código.** `evaluacion/reporte.ts` valida el reporte con Zod y compara dos corridas solo si tienen la misma versión y la misma huella; si no, dice por qué. Muestra la diferencia de puntaje y de tokens, los casos que empeoraron y los que mejoraron, los que siguen fallando, los que están solo en una de las dos (y entonces avisa que la diferencia de puntaje no dice si mejoró), si cambiaron los modelos y si cambió el prompt del asesor. `evaluar --reporte <carpeta>` escribe `reporte.json` y `reporte.md`, y agrega el markdown al resumen de GitHub Actions. La base es `--base <reporte.json>` o, si no se da, la última corrida **completa** guardada de la misma versión (una con `--casos` o cortada por el tope no sirve de base). Solo el set dorado real guarda `versionSet`; un set propio, como el de las pruebas, lo deja nulo. La base de otro lado se trata como no confiable: el esquema restringe ids, agentes, proveedores y modelos, y el markdown escapa los signos de markdown y HTML.
6. **El runner de CI es un flujo manual.** `.github/workflows/evaluaciones.yml` corre solo con `workflow_dispatch`. Pide el proveedor, el modelo y el tope de tokens por respuesta (hasta 16.000) sin valores por defecto: el modelo lo elige quien corre la evaluación, nunca el código. El tope de tokens de la corrida (`tope_tokens`, 3 millones por defecto) deja de lanzar casos al pasarlo. El job usa el environment `evaluaciones`, con revisores obligatorios y solo para dev y main, donde viven los `IA_CLAVE_*`; cada secreto se nombra por separado según el proveedor. Levanta su propia BD pgvector con el seed ficticio, genera una MASTER_KEY efímera, activa los prompts iniciales y corre `ia preparar-evaluacion`, que guarda cifrada la clave del secreto `IA_CLAVE_<PROVEEDOR>` como lo haría el panel y ata el modelo a los agentes del chat. Si existe `IA_CLAVE_OPENAI`, calcula los embeddings del catálogo y la deja también para los embeddings de las búsquedas, como en producción (ADR-005). Al final sube el reporte como artefacto por 90 días, aunque la corrida falle. Con `base_run_id` baja el reporte de otra corrida y compara, después de comprobar con la API de GitHub que es una corrida manual de este mismo flujo desde dev o main, y antes de gastar en los embeddings.
7. **`preparar-evaluacion` solo sirve en una BD desechable.** La consola exige `NODE_ENV=test` y `EVALUACION_BD_DESECHABLE=si` (los pone el flujo), y la función se niega, antes y dentro de su transacción, en una BD con cuentas de admin o con clientes reales. La clave la firma una cuenta de admin propia, inactiva y con una contraseña aleatoria que nadie conoce. Repetirlo reemplaza la clave y vacía la anterior. La auditoría dice qué se configuró, sin la clave ni sus últimos 4.
8. **El flujo no bloquea nada.** No está en el CI de los PR ni en el despliegue: su veredicto lo lee una persona, o el optimizador y el admin desde la 7.3 y la 7.4.

## Alternativas consideradas

- **Correr el set en cada PR.** Cuesta en cada push, tarda varios minutos y el modelo varía entre corridas: un PR podría fallar sin haber cambiado nada de la IA.
- **Un modelo por defecto en el flujo.** Fijaría en el código un modelo que cambia de nombre y de precio; el modelo se elige al correrlo (docs/04: «No se fija en el código»).
- **Correr contra la BD de producción.** Traería datos de clientes a GitHub y usaría la clave de producción. La BD desechable con el seed ficticio basta: el set dorado está escrito sobre ese catálogo.
- **Pasar la clave al gateway por una variable de entorno.** Abriría otro camino para las claves fuera del cifrado del panel (docs/03 §20). `preparar-evaluacion` la guarda igual que el panel y el gateway la lee como siempre.
- **Comparar por puntaje solamente.** El mismo puntaje puede esconder un caso que empeoró y otro que mejoró; el reporte compara caso por caso.

## Consecuencias

- **Hacen falta un environment y secretos en GitHub** (B69): el environment `evaluaciones`, con revisores obligatorios y despliegue solo desde dev y main, y en él al menos `IA_CLAVE_OPENAI`, y `IA_CLAVE_ANTHROPIC` o `IA_CLAVE_GOOGLE` para probar esos proveedores. Conviene que sean claves propias de evaluación, con su propio límite de gasto en el proveedor.
- **Cada corrida cuesta.** La medida con `gpt-5.4-mini` y los 62 casos fue de 1,09 millones de tokens (unos 17.600 por caso); un modelo que razona más puede gastar el doble. El tope de gasto del panel no aplica en la BD desechable (no tiene precios ni presupuesto, B50); lo limitan `tope_tokens`, el tope por respuesta y el límite del proveedor sobre esa clave.
- **El puntaje varía entre corridas.** Un cambio se juzga con 2 o 3 corridas, no con una.
- **Las corridas viejas no se comparan** con las nuevas: su `versionSet` es nulo.
- **Sin `IA_CLAVE_OPENAI`, el asesor busca solo por palabras**, distinto de producción; el resumen de la corrida lo avisa.

## Cambios

- **2026-12-15. El environment `evaluaciones` no existe en el plan Free (context/12 C5).** El repositorio es privado y de una cuenta Free, donde GitHub no ofrece environments. Los revisores obligatorios y la restricción a dev y main de la decisión 6 no aplican hoy. Antes de usar el flujo se decide en B69: GitHub Pro (vuelven el environment y la restricción a dev y main, que impide leer las claves desde otra rama; el revisor obligatorio en repos privados exige Enterprise), o los `IA_CLAVE_*` como secretos del repositorio (los lee cualquier flujo del repo) con claves propias de evaluación y un tope de gasto bajo en el proveedor.
