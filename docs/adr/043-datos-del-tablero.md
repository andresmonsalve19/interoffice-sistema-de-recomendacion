# ADR-043: Datos nuevos para el tablero del Inicio (etapa 8)

- **Estado:** Aceptada
- **Fecha:** 2026-12-17
- **Relacionado:** [ADR-039](039-rediseno-del-panel.md), [ADR-017](017-herramientas-del-asesor.md), [ADR-019](019-guardarrailes-del-asesor.md), [ADR-023](023-carrito-y-cotizacion.md), [ADR-034](034-monitoreo.md), [ADR-037](037-conversaciones-guardadas.md), [docs/03 §45](../03-seguridad.md), [docs/11](../11-plan-rediseno-panel.md) etapa 8, [context/12 B94](../../context/12-pendientes-y-preguntas.md) punto (19)

## Contexto

El tablero del Inicio del diseño (etapa 9) muestra cifras que hoy no se guardan:

- cuántas personas entran a la web;
- qué hacen con el carrito;
- quién pide hablar con un asesor y con cuánto en el carrito;
- qué buscan sin encontrarlo;
- qué productos recomienda Offi;
- cuántos correos quedan del cupo del día en Brevo.

Esta etapa solo guarda los datos. El tablero que los muestra es la etapa 9. Las decisiones del usuario (2026-12-17) están en B94 punto (19).

## Decisión

### Visitas a la entrada

1. **Una por pestaña abierta.** La web marca la pestaña en `sessionStorage` (`interoffice.visita`) y avisa `POST /api/cliente/visita` una sola vez. Recargar no suma otra visita; abrir otra pestaña sí.
   - Sin `sessionStorage` (modo privado estricto) no se cuenta: mejor contar de menos que doble.
2. **Solo un contador por día de Colombia** (`DailyVisit {dia, visitas}`). No se guardan la IP, cookies ni nada de quien entra.
3. La ruta es pública, pero solo acepta el `Origin` exacto de la web y tiene un límite de 60 por IP cada 10 minutos. El límite usa la huella con clave del `Limitador`, nunca la IP en claro.
4. No cuenta como uso de la sesión: no alarga la sesión del cliente.

### Cambios del carrito

5. Cada cambio guarda un `CartEvent` en la misma transacción del carrito, con:
   - el tipo (`AGREGAR`, `QUITAR` o `CANTIDAD`);
   - la cantidad antes y después;
   - el producto o el paquete;
   - el cliente;
   - la conversación más reciente de la sesión.
6. **Quién lo hizo:** `CLIENTE` (la web, en «Mi cotización») u `ASESOR` (Offi con su herramienta). Si la cantidad no cambia, no se guarda nada.

### «Hablar con un asesor»

7. Abrir la tarjeta de contacto en «Mi cotización» avisa `POST /api/cliente/contacto`. La ruta pide la sesión del cliente y tiene un límite de 10 por sesión cada hora. Cerrar la tarjeta no cuenta.
8. El valor del carrito lo calcula la API con la lista de la sesión: **subtotal sin IVA** y número de líneas. La ruta ignora el cuerpo que mande la web, así que nadie puede inflarlo.
9. Se guarda con la conversación más reciente de la sesión (`ContactClick`).
10. La vista «Contacto» del menú no cuenta, porque es solo consulta.

### Búsquedas sin resultado

11. **Sin resultado** quiere decir que ningún producto tiene todas las palabras buscadas, ni el código exacto, ni un código dentro de lo buscado. Cuenta aunque Offi muestre productos parecidos por significado.
12. El texto se guarda limpio:
    - pasa primero por el ocultador de ADR-019 (correos, teléfonos, documentos y números largos);
    - los espacios se juntan;
    - se corta a 200 caracteres.
13. Solo se guarda con una conversación (`SearchMiss`). El set dorado borra sus conversaciones y su cliente de prueba al terminar, y con ellos lo que guardó (cascada). Si guardar la búsqueda falla, la respuesta al cliente sigue y queda una línea en el log.

### Recomendaciones

14. Los productos que la web pinta como tarjetas en cada respuesta se guardan en `Recommendation` con `motivo = 'tarjeta'`. Salen de la misma regla que usa la web (`idsDeRespuesta`). Las respuestas interrumpidas no se guardan.

### Cupo de correos de Brevo

15. El worker lee el saldo cada 15 minutos con `GET https://api.brevo.com/v3/account`:
    - usa una **clave de la API de solo lectura**, el secreto de Docker `brevo_api_key`, que solo ve el worker;
    - no sigue redirecciones (`redirect: 'error'`) y tiene un tope de 10 s;
    - del cuerpo de un error solo usa el código.
16. Toma el plan que cuenta envíos (`creditsType: 'sendLimit'`) y no es de SMS. Guarda `EmailQuota {dia, restantes, cupo, leidoAt}` del día de Colombia.
    - Esa fila es la caché: el panel la lee y nunca llama a Brevo.
    - Si Brevo no responde, queda la última lectura con su hora.
17. **Supuesto por confirmar:** en el plan gratuito, `credits` son los correos que quedan hoy. El cupo de 300 al día viene del diseño y es provisional (B94 (19)).
18. **Al pasar el 80 % del día:**
    - sale un solo correo a los admins activos, en copia oculta;
    - el tablero lo mostrará en el Inicio (etapa 9);
    - el aviso se marca antes de enviarlo, así dos workers no lo mandan dos veces, y se desmarca si el envío falla.
19. **Sin clave no se lee el cupo.** `crear-secretos.sh` pide la clave como opcional. Si falta, `desplegar.sh` escribe la marca `ninguna`, para que el worker arranque igual.

### Retención

20. La retención de cada noche (ADR-037) borra `CartEvent`, `ContactClick` y `SearchMiss` de más de 90 días.
    - Borrar una conversación o un cliente también los borra (cascada).
    - Suprimir a un cliente borra además sus búsquedas sin resultado, junto con el resto de lo que escribió.
21. `DailyVisit` y `EmailQuota` se quedan: son contadores sin datos de nadie.
22. La BD revisa cantidades, valores y textos con CHECKs, listados en `verificar-permisos.sh`.

## Consecuencias

- El tablero de la etapa 9 tiene datos desde que salga esta versión, no desde antes: las cifras viejas del embudo empiezan en cero.
- Las visitas son aproximadas:
  - quien bloquea `sessionStorage` no cuenta;
  - quien abre tres pestañas cuenta tres veces.
- El cupo de Brevo depende del supuesto del punto 17. Si Brevo informa otra cosa, se corrige leyendo su documentación con el usuario.

## Alternativas descartadas

- **Contar visitas con una cookie o la IP:** el usuario eligió no usar ninguna de las dos.
- **Calcular el valor del carrito en la web:** se descartó porque se podría falsear.
- **Llamar a Brevo desde la API en cada vista del panel:** expondría la clave a más contenedores y llamaría a Brevo de más.
