# ADR-044: Tablero del negocio en el Inicio del panel (etapa 9)

- **Estado:** Aceptada
- **Fecha:** 2026-12-17
- **Relacionado:** [ADR-043](043-datos-del-tablero.md), [ADR-014](014-tablero-de-gasto-en-vivo.md), [ADR-015](015-conversaciones-y-auditoria-en-el-panel.md), [ADR-041](041-venta-de-la-cotizacion.md), [ADR-039](039-rediseno-del-panel.md), [docs/03 §45](../03-seguridad.md), [docs/11](../11-plan-rediseno-panel.md) etapa 9, [context/12 B94](../../context/12-pendientes-y-preguntas.md) punto (21)

## Contexto

El diseño del Inicio («Tablero del negocio») muestra cómo llegan, qué piden y cuánto cotizan los clientes del asesor. Tiene un periodo con comparación, filtros de lista y tipo de cliente, seis cifras y siete secciones:

1. embudo;
2. clientes potenciales;
3. mejores clientes;
4. demanda;
5. costos de la IA;
6. correo;
7. calidad y horarios.

La etapa 8 ([ADR-043](043-datos-del-tablero.md)) empezó a guardar los datos que faltaban. Esta etapa los muestra.

Las decisiones del usuario (2026-12-17) están en B94 punto (21).

## Decisión

### Quién es quién

1. *Cambiado por [ADR-045](045-autorizacion-de-datos-y-seguimiento.md):* desde la autorización del 2026-12-18, solo sale con nombre quien aceptó la casilla aparte del seguimiento comercial, y el riesgo asumido terminó.

   **Listas con nombres desde la 0.22, con el riesgo legal asumido por el usuario.** «Clientes potenciales» y «Mejores clientes» muestran nombres, aunque la autorización de datos de hoy no cubre el seguimiento comercial (ADR-043 punto 1).
   - Por eso los cambios del carrito y los clics en «Hablar con un asesor» vuelven a guardarse con el cliente y la conversación. Lo controla `SEGUIMIENTO_RIESGO_ASUMIDO = true` en `@interoffice/shared`.
   - **Cuando llegue el texto nuevo** de la autorización (B94 (20a)), se pone en `false`. Desde ahí solo se vinculan los clientes que aceptaron una versión de `VERSIONES_AUTORIZACION_CON_SEGUIMIENTO`.
   - Con `false`, las listas también dejan de mostrar a los demás (`conSeguimiento` en cada consulta con nombres); en «Pidieron un asesor», su clic se cuenta como «Sin identificar» y sin la conversación.
   - **Al pasarlo a `false` también se limpian los datos viejos:** se ponen en nulo `clientId` y `conversationId` de los `CartEvent` y `ContactClick` de quienes no aceptaron la versión nueva (context/12 B94).
2. **Las listas con nombres van en su propia ruta y quedan en la auditoría.** `GET admin-api/tablero` da solo cifras, sin nombres.
   - `GET admin-api/tablero/clientes` da las listas. El panel la pide solo al abrir «Clientes potenciales» o «Mejores clientes» y quedarse 400 ms: pasar por la pestaña con las flechas no la pide.
   - Tiene un límite de 120 lecturas por hora por admin.
   - Cada lectura queda en la auditoría como `tablero.clientes_consultados`, igual que abrir una conversación (ADR-015).
   - La auditoría guarda solo el periodo y los filtros (entidad `Tablero`: `desde`, `hasta`, `lista`, `tipo` y `dias` de «No vuelven»), sin nombres ni cifras.
   - La cuenta «para llamar hoy» de la pestaña viene en el resumen, sin nombres.
3. **«Descargar en Excel»** (`GET admin-api/tablero/excel`) da una hoja por tabla, con nombres, y queda en la auditoría como `tablero.descargado`.
   - Es la lectura más grande de datos personales del panel: pide confirmar la identidad (reautenticación, ADR-007) y tiene un límite de 10 descargas por hora por admin.
   - Los clientes ficticios llevan «(dato de prueba)» junto al nombre; en el panel, la etiqueta «Prueba».
   - Se arma con `crearLibroReporte` de `@interoffice/importacion`.
   - Un texto que empieza por `= + - @`, tabulador o retorno lleva un apóstrofo delante (`textoSeguro`), para que Excel no lo tome como fórmula. Las búsquedas sin resultado las escribió un cliente.
   - La respuesta lleva `Cache-Control: no-store`.

### Qué cuenta

4. **El tablero no quita los clientes de prueba (`esPrueba`).** El piloto entero usa datos ficticios (context/12 C7): si los quitara, saldría vacío. Solo quita las sesiones de las evaluaciones automáticas (`ipHash = 'evaluacion'`: set dorado y optimizador). Cuando se carguen los datos reales y se borren los ficticios, las cifras quedan limpias solas.
5. **Periodo en días de Colombia, con las mismas reglas de Gasto de la IA (ADR-014):**
   - el periodo va del primer día a las 00:00 de Bogotá al día siguiente del último;
   - tiene como máximo 400 días y nada futuro;
   - sin periodo, se muestra este mes frente al mismo tramo del mes anterior;
   - el día de hoy lo da la API (`hoy`), no el reloj del equipo.
6. **Filtros de lista y tipo de cliente.**
   - En las cotizaciones y conversaciones, la lista es la que quedó guardada en ellas (`priceListNumero`).
   - En las listas de clientes, la lista es la de hoy del cliente, salvo las que salen de una cotización o una conversación («Para llamar hoy», «Pidieron un asesor», productos quitados del carrito), que usan la de ella.
   - **No se filtran:** las visitas a la entrada (aún no se sabe quién entra; el embudo lo dice cuando hay un filtro) y el gasto de la IA (es de todo el asesor).
7. **Embudo** (personas por sesión del periodo):
   - **Entran:** las visitas.
   - **Se identifican:** las sesiones.
   - **Conversan:** escribieron al menos un mensaje, o llegaron más lejos (carrito o cotización). Así el embudo nunca sube: una conversación reabierta pasa a la sesión nueva (ADR-037), pero el carrito y la cotización se quedan en la vieja.
   - **Agregan al carrito:** `ClientSession.carritoAt`, que se marca la primera vez que el carrito pasa de vacío a tener algo. Las sesiones de antes de la 0.22 cuentan si el carrito quedó con algo o cotizaron.
   - **Cotizan** y **reciben el correo** (envío `ENVIADA`).
   - «Aquí se pierden más» es el paso con el menor porcentaje frente al anterior.
   - Los mensajes y el tiempo hasta cotizar se miden hasta la primera cotización de cada conversación, de todas las que tuvo; cuenta si esa primera cae en el periodo.
   - Los productos quitados del carrito se agrupan por producto o paquete.
8. **Grupos de «Mejores clientes»** (confirmados por el usuario el 2026-12-18, B94 (21b); `apps/api/src/tablero/grupos.ts`):
   - **Activos de alto valor:** 2 o más cotizaciones en los últimos 30 días, por un valor entre el 25 % más alto de quienes cotizaron en esos 30 días.
   - **En riesgo:** lo cumplían en el total y llevan más de 45 días sin cotizar.
   - **Nuevos:** primera cotización en los últimos 30 días.
   - **Ocasionales:** los demás.

   Los grupos miran todas las cotizaciones del cliente, no solo las del periodo.
9. **Tasa de cierre:** ganadas entre ganadas más perdidas, de las cotizaciones del periodo (la venta se marca en Cotizaciones, ADR-041). Las que siguen en seguimiento o sin marcar no cuentan.
10. **Listas de clientes potenciales:**
    - **Para llamar hoy:** cotizaron en los últimos 7 días; una fila por cliente, con su cotización más alta.
    - **Registrados nuevos:** se registraron desde la web en el periodo.
    - **Empezaron y no cotizaron:** sesiones del periodo con productos en el carrito y sin cotización. El valor es el del carrito con la lista de la sesión. Las líneas que el cliente ya no ve (producto inactivo, paquete vacío o con un producto inactivo) no cuentan.
    - **No vuelven:** clientes activos que usaron el asesor y no vuelven hace más de 30, 60 o 90 días.
    - **Pidieron un asesor:** los clics del periodo, con el carrito de ese momento y si cotizaron después.

    Cada lista muestra hasta 100 filas; «Mejores clientes», hasta 200 de cada grupo. La cuenta de cada grupo es de todos.
11. **Demanda:**
    - lo más cotizado, por unidades y por valor (los dos órdenes se calculan en la BD sobre todos los productos);
    - el valor por categoría (los paquetes van aparte);
    - la demanda no atendida: líneas por confirmar, con el estado de hoy del producto;
    - las búsquedas sin resultado, agrupadas sin mayúsculas y sin enlace a nadie;
    - lo recomendado en tarjetas frente a lo cotizado.
12. **Correo.** Cada correo que sale queda en `EmailSent` con su tipo (`COTIZACION`, `CONTRASENA_CLIENTE`, `RECUPERACION`, `CUENTA_ADMIN`, `AVISO_ADMIN`), cuántos destinatarios cuenta en el cupo y si salió. No guarda direcciones.
    - Lo anotan la API (`enviarYAnotar`) y el worker (`conRegistro`). Si anotar falla, el correo sigue.
    - El total de hoy es la lectura de Brevo (ADR-043) si la hay; si no, la cuenta propia.
    - El detalle por tipo siempre es la cuenta propia.
    - `EmailSent` no tiene datos personales y crece hasta unos 300 por día: no entra en la retención de 90 días.
13. **Calidad y horarios.**
    - El evaluador guarda de 0 a 100; el tablero lo muestra de 0 a 5.
    - El mapa va de lunes a domingo, en la hora de Bogotá, de 7:00 a 18:59 como mínimo. Si hubo conversaciones antes o después, se alarga hasta la primera y la última hora con alguna: esconder la noche engañaría sobre cuándo llegan los clientes.
    - El tono de cada celda va por cuartos del máximo del periodo.

### Cómo se muestra

14. **Consultas:** SQL con parámetros (`Prisma.sql`), sin pegar nada de la consulta al texto. Las cifras se cuentan en la BD, no en memoria.
    - Cada tablero lanza unas 25 consultas a la vez. Solo se calculan 2 tableros juntos y 4 esperan; los demás reciben 503 «intente en unos segundos», para no quitarle conexiones de la BD al chat.
    - La migración `tablero_indices` agrega índices por fecha a `ClientSession` (`createdAt`, `ultimoUsoAt` y `clientId` con `ultimoUsoAt`) y a `Recommendation` (`createdAt`).
15. **Gráficos** (skill `dataviz`): barras horizontales de un solo tono, de mayor a menor, con el nombre y la cifra escritos.
    - El mapa usa una escala de un tono, de claro a oscuro.
    - Ningún gráfico compara series de colores distintos, así que no hace falta paleta de categorías.
    - Lo que dice el color también va en texto.
    - El mapa es una tabla: tiene una sola parada del tabulador y se recorre con las flechas. Cada celda dice al lector su día, hora y cifra. La celda señalada con el ratón o el foco se escribe en una línea fija sobre el mapa, no en un aviso flotante (que tapaba y se recortaba, WCAG 1.4.13).
16. **Navegación.**
    - Las siete secciones son pestañas (flechas, Inicio y Fin), con «Sección N de 7», la anterior y la siguiente.
    - La sección, el periodo y los filtros quedan en la dirección.
    - Las sub-listas, el grupo y la medida de «Más cotizados» no quedan en la dirección.

## Consecuencias

- **Riesgo asumido (Ley 1581):** mientras `SEGUIMIENTO_RIESGO_ASUMIDO` sea `true`, el seguimiento comercial usa datos de clientes cuya autorización no lo cubre. Lo decidió el usuario. Cerrarlo depende del texto nuevo de B94 (20a).
- Un admin puede pedir consultas de hasta 400 días. Son de solo lectura, el panel tiene pocos usuarios, hay índices por fecha y como máximo 2 tableros se calculan a la vez. Si aun así pesan, se agrega una vista resumida.
- Las cifras del piloto incluyen los datos ficticios; se aclara en el manual (docs/10).
- Los umbrales (15 mensajes; 7, 30, 45 y 30/60/90 días; 80 %) y los grupos los confirmó el usuario el 2026-12-18 y están en un solo lugar (`UMBRALES_TABLERO`, `REGLAS_GRUPOS`).
