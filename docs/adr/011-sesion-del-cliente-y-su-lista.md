# ADR-011: Sesión del cliente revisada en cada uso y precios con la lista de la sesión

- **Estado:** Aceptada
- **Fecha:** 2026-12-11
- **Relacionado:** [ADR-010](010-identificacion-del-cliente.md), [docs/03 §16](../03-seguridad.md), [docs/04 §4](../04-agentes-ia.md), [context/12 B35](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 3.7 pide una sesión del cliente "firmada y atada a la lista en el servidor". El criterio de aceptación es que cambiar la cookie o el cuerpo de una solicitud no cambie la lista. La 3.6 ya dejó la lista en `ClientSession`, con una cookie `__Host-` que lleva un token al azar de 256 bits y solo su SHA-256 en la BD (ADR-010).

Faltaba decidir tres cosas:

- cómo toman la lista las rutas que la usan (los precios ahora; el asesor y la cotización después);
- qué pasa si la sesión deja de cuadrar con los datos del cliente;
- si hace falta firmar la cookie.

## Decisión

1. **Una sola puerta.** Las rutas que usan la lista declaran `@UseGuards(GuardiaCliente)` y reciben la sesión con `@SesionDelCliente()`. La guardia rechaza las solicitudes de otro sitio y, en los cambios, un `Origin` distinto de la web. Sin sesión responde 401 `sin_sesion`. La sesión validada da la lista y `clienteVerificadoId`: el cliente solo si verificó el código en esa sesión. En la lista sin código basta el documento, que no prueba quién es, así que esa sesión no expone el cliente y ninguna ruta puede mostrar sus datos sin el código (ADR-010).
2. **La sesión se revisa en cada uso** (`SesionClienteService.sesionValidada`), con una consulta que trae la sesión, su lista y su cliente:
   - sin cliente (visitante o a la espera del código), la lista tiene que ser la de defecto;
   - con cliente, el cliente tiene que seguir activo y en la lista de la sesión; si la lista exige código, la sesión tiene que haberlo verificado.

   Si algo no cuadra, la sesión se cierra y se trata como si no existiera. El CRUD y la importación ya cierran las sesiones al cambiar esos datos (3.6); esta revisión cubre un cambio por otro camino (la BD a mano, una ruta futura que olvide cerrarlas).
3. **Los servicios no reciben una lista.** `PreciosClienteService.paraSesion(sesion, ids)` toma la lista de la sesión validada. Ningún esquema de la web tiene un campo para la lista, y como son estrictos, un campo de más es 400.
4. **Sin firma.** La cookie no se firma: es un token al azar de 256 bits que la BD busca por su hash. Cambiarlo no lleva a otra sesión, igual que con una firma, y además se puede revocar en el servidor. Una firma sumaría una clave más sin cerrar ningún ataque.
5. **`POST /api/cliente/precios`** (la herramienta `precio_para_cliente` de docs/04 §4): recibe hasta 50 ids y devuelve, en el orden pedido y sin repetir, `{ id, tipo, precioSinIva }`. Incluye los productos activos y los paquetes cuyos productos siguen todos activos (B35); un paquete sin productos tampoco aparece. `precioSinIva` es `null` si la lista no tiene precio. No dice qué lista es. Los ids vuelven en minúsculas. Tiene límites por sesión y por conexión, y cada consulta deja en el log el id de la sesión y cuántos ids pidió, para ver un raspado (B35).

## Alternativas consideradas

- **Cookie firmada con la lista adentro (sin BD):** descartada. No se puede revocar cuando el admin cambia la lista del cliente, y la lista viajaría en el navegador, aunque firmada.
- **Revisar solo al identificarse:** descartada. Si un cambio no cierra las sesiones, la lista vieja duraría hasta 12 h.
- **Guardia global para `/api/cliente`:** descartada por ahora. La identificación tiene sus propias reglas (rutas sin sesión, sesión pendiente); las rutas que usan la lista la declaran. Una prueba recorre los controladores registrados bajo `/api/cliente` y falla si alguno, salvo el de la identificación, no tiene la guardia.

## Consecuencias

- Cada solicitud con la lista hace una consulta más (sesión, lista y cliente juntos, por índice único). Con el tráfico previsto es despreciable.
- Las rutas del asesor (fase 5) y de la cotización (fase 6) usan la guardia y `SesionValidada`; sin `clienteVerificadoId` no se muestran datos del cliente (ADR-010).
- Una ruta nueva bajo `/api/cliente` sin la guardia hace fallar la prueba de las rutas; una que pida `@SesionDelCliente()` sin ella falla con 500. Ninguna de las dos muestra otra lista.
- **Validar y leer son dos consultas.** Si el admin cambia la lista del cliente justo entre la validación y la lectura de precios, esa respuesta sale con la lista anterior, a la que el cliente tenía derecho un instante antes. Se acepta para mostrar precios. La cotización (fase 6), que guarda el precio, revalida la sesión dentro de su transacción, con el bloqueo `FOR SHARE` del cliente que ya usa ADR-010.
- **Riesgos aceptados:**
  - Si el correo del cliente se cambia por fuera del CRUD (la BD a mano), su sesión sigue hasta que venza. El CRUD sí la cierra. Cubrirlo exigiría una marca de sesiones en `Client` (`sesionesDesde`), que se puede agregar si aparece otro camino de cambio.
  - La sesión no vence por inactividad (context/12 B32, punto 10). Desde la 3.7 eso deja la lista 2 consultable en bloque en un equipo compartido hasta 12 h.
