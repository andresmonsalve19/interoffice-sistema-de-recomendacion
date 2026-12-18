# ADR-043: Datos nuevos para el tablero del Inicio (etapa 8)

- **Estado:** Aceptada
- **Fecha:** 2026-12-17
- **Relacionado:** [ADR-039](039-rediseno-del-panel.md), [ADR-017](017-herramientas-del-asesor.md), [ADR-019](019-guardarrailes-del-asesor.md), [ADR-023](023-carrito-y-cotizacion.md), [ADR-034](034-monitoreo.md), [ADR-037](037-conversaciones-guardadas.md), [docs/03 §45](../03-seguridad.md), [docs/11](../11-plan-rediseno-panel.md) etapa 8, [context/12 B94](../../context/12-pendientes-y-preguntas.md) puntos (19) y (20)

## Contexto

El tablero del Inicio del diseño (etapa 9) muestra cifras que hoy no se guardan:

- cuántas personas entran a la web;
- qué hacen con el carrito;
- quién pide hablar con un asesor y con cuánto en el carrito;
- qué buscan sin encontrarlo;
- qué productos recomienda Offi;
- cuántos correos quedan del cupo del día en Brevo.

Esta etapa solo guarda los datos. El tablero que los muestra es la etapa 9.

Las decisiones del usuario (2026-12-17) están en B94 puntos (19) y (20). El punto (20) salió de la revisión de seguridad: la autorización de datos que acepta el cliente no cubre el seguimiento comercial.

## Decisión

### Quién es quién (Ley 1581)

1. La autorización que acepta el cliente cubre identificarlo, mostrarle sus precios y enviarle sus cotizaciones. **No cubre el análisis de su uso ni el seguimiento comercial.**
2. Por eso, los cambios del carrito y los clics en «Hablar con un asesor» **se guardan sin el cliente ni la conversación**. Se guardan como cifras, sin saber de quién son.
   - *Cambiado en parte por [ADR-044](044-tablero-del-inicio.md) punto 1:* con el riesgo legal que asumió el usuario, desde la 0.22 vuelven a guardarse con el cliente y la conversación.
   - Las búsquedas sin resultado y las recomendaciones siguen atadas a la conversación. Ese vínculo sirve solo para borrarlas con ella, con la retención y al suprimir al cliente, y el tablero las muestra agregadas.
   - Si eso también debe esperar la autorización nueva es una pregunta abierta para el usuario (B94 (20)).
3. **Cuando llegue el texto nuevo** de la autorización (lo escribe el usuario o su asesor legal; B94 (20)):
   - su versión se agrega a `VERSIONES_AUTORIZACION_CON_SEGUIMIENTO` (`@interoffice/shared`);
   - desde entonces, a quien la acepte se le guardan el cliente y la conversación (`vinculoDeSeguimiento`);
   - la web pedirá aceptarla otra vez al entrar.

   Esa parte de la web se hace cuando llegue el texto.

### Visitas a la entrada

4. **Una por pestaña abierta.** La web marca la pestaña en `sessionStorage` (`interoffice.visita`) y avisa `POST /api/cliente/visita` una sola vez.
   - Recargar no suma otra visita; abrir otra pestaña sí.
   - Sin `sessionStorage` (modo privado estricto) no se cuenta: mejor contar de menos que doble.
5. **Solo un contador por día de Colombia** (`DailyVisit {dia, visitas}`). No se guardan la IP, cookies ni nada de quien entra.
6. La ruta es pública, pero tiene tres frenos:
   - solo acepta el `Origin` exacto de la web y rechaza `Sec-Fetch-Site: cross-site`;
   - tiene un límite de **20 por IP cada 10 minutos**. Como es una visita por pestaña, alcanza para una oficina detrás de una sola IP;
   - el límite usa la huella con clave del `Limitador`, nunca la IP en claro. Es silencioso, porque pasarse no es un ataque a una cuenta.
7. No cuenta como uso de la sesión: no alarga la sesión del cliente.

### Cambios del carrito

8. Cada cambio guarda un `CartEvent` en la misma transacción del carrito, con la fila de la sesión tomada, así el antes y el después son los reales. El evento lleva:
   - el tipo (`AGREGAR`, `QUITAR` o `CANTIDAD`);
   - la cantidad antes y después;
   - el producto o el paquete;
   - el cliente y la conversación, solo según el punto 3.
9. **Quién lo hizo:** `CLIENTE` (la web, en «Mi cotización») u `ASESOR` (Offi con su herramienta, con la conversación de ese turno). Si la cantidad no cambia, no se guarda nada.
10. **Topes:**
    - 300 cambios guardados por sesión en 24 horas (regla silenciosa `evento-carrito-sesion` del `Limitador`). Así una sola cuenta no agota el tope de todos.
    - 20.000 en total en 24 horas. Así nadie llena el disco alternando cantidades desde muchas cuentas.

    Pasado un tope no se guardan más cambios, pero el carrito sigue funcionando. Los dos valores son provisionales (B94 (20)). **Riesgo aceptado:** quien use muchas cuentas a la vez puede llenar el tope total y dejar sin historial del carrito al tablero hasta 24 horas.
    - Las sesiones del set dorado, del optimizador y de «volver a medir» (`ipHash = 'evaluacion'`) no guardan cambios del carrito.

### «Hablar con un asesor»

11. Abrir la tarjeta de contacto en «Mi cotización» avisa `POST /api/cliente/contacto`.
    - La ruta pide la sesión del cliente y tiene un límite de 10 por sesión cada hora, silencioso.
    - Cerrar la tarjeta no cuenta.
    - La vista «Contacto» del menú tampoco cuenta: lo decidió el usuario el 2026-12-18 (B94 (20)).
12. El valor del carrito lo calcula la API con la lista de la sesión: **subtotal sin IVA, en pesos enteros**, y el número de líneas. La ruta ignora el cuerpo que mande la web, así que nadie puede inflarlo.

### Búsquedas sin resultado

13. **Sin resultado** quiere decir que ningún producto **activo del catálogo** tiene todas las palabras buscadas, ni el código exacto, ni un código dentro de lo buscado.
    - Se revisa contra todo el catálogo, no contra lo que dejaron los filtros de Offi: un producto agotado o una categoría mal elegida no es «no lo tenemos».
    - Cuenta aunque Offi muestre productos parecidos por significado.
14. El texto se guarda limpio:
    - pasa primero por el ocultador de ADR-019 (correos, teléfonos, documentos y números largos);
    - los espacios se juntan;
    - se corta a 200 caracteres.
15. Solo se guarda con una conversación (`SearchMiss`). Si guardarla falla, la respuesta al cliente sigue y queda una línea en el log.
    - El set dorado borra sus conversaciones y su cliente de prueba al terminar, y con ellos lo que guardó (cascada).
    - Suprimir a un cliente borra sus búsquedas junto con el resto de lo que escribió.
16. **Para la etapa 9:** el texto es libre. El ocultador no quita nombres ni direcciones cortas, y alguien podría escribirlo para engañar a quien lo lea. Por eso el tablero:
    - lo muestra agregado, sin enlace al cliente;
    - escapa `= + - @` al exportarlo a Excel;
    - no lo pasa a ningún modelo de IA sin tratarlo como texto no confiable.

### Recomendaciones

17. Los productos que la web pinta como tarjetas en cada respuesta se guardan en `Recommendation` con `motivo = 'tarjeta'`, una fila por respuesta.
    - Salen de la misma regla que usa la web (`idsDeRespuesta`).
    - Las respuestas interrumpidas no se guardan.
    - El panel muestra el motivo como «Se mostró en una tarjeta».

### Cupo de correos de Brevo

18. El worker lee el saldo cada 15 minutos con `GET https://api.brevo.com/v3/account`:
    - usa la clave de la API de Brevo del secreto de Docker `brevo_api_key`, que solo ve el worker;
    - no sigue redirecciones (`redirect: 'error'`) y tiene un tope de 10 s;
    - del cuerpo de un error solo usa el código.
19. Brevo permite claves con acceso restringido y «Read» por recurso (su ayuda «Create and manage your API keys», revisada el 2026-12-18). Al crearla, el usuario:
    - le da los permisos más acotados que Brevo permita (solo leer la cuenta, si existe la opción);
    - la limita a la IP del VPS en las IP autorizadas de Brevo, como la del SMTP (context/12 C3).

    Si la clave se crea con acceso completo, quien robe esta clave podría enviar correos como Interoffice y leer los contactos. Por eso la clave va solo en el worker y se cambia si cambia quien administra el VPS.
20. Toma el plan que cuenta envíos (`creditsType: 'sendLimit'`) y no es de SMS. Guarda `EmailQuota {dia, restantes, cupo, leidoAt}` del día de Colombia.
    - Esa fila es la caché: el panel la lee y nunca llama a Brevo.
    - Si Brevo no responde, queda la última lectura con su hora.
21. **Supuestos por confirmar (B94 (19)).** El cupo de 300 al día del plan gratuito lo confirmó el usuario el 2026-12-18. Faltan:
    - que en el plan gratuito `credits` son los correos que quedan hoy (la referencia de Brevo dice solo «créditos restantes»);
    - que el día de Brevo empieza a la misma hora que el de Colombia. Si empieza a medianoche UTC, la fila de un día de Colombia mezcla dos días de Brevo.
22. **Al pasar el 80 % del día:**
    - sale un solo correo a los admins activos, en copia oculta;
    - el tablero lo mostrará en el Inicio (etapa 9);
    - el aviso se marca antes de enviarlo, así dos workers no lo mandan dos veces, y se desmarca si el envío falla.
23. **Sin clave no se lee el cupo.**
    - `crear-secretos.sh` pide la clave como opcional y, si se omite, escribe la marca `ninguna` (con `SECRETOS_SIN_PREGUNTAR=si` la deja pendiente). `desplegar.sh` la escribe si falta el archivo.
    - Una clave mal formada se trata como «sin clave», con un aviso en el log: no detiene las cotizaciones.
    - Sin clave, el horario de la cola se quita.
24. **Al subir a la 0.21, antes del despliegue:** el compose monta el secreto siempre, y el `interoffice-desplegar` instalado en el VPS es el de antes (no viaja con la imagen). Hay que hacer las dos cosas (docs/05 §5):
    - copiar el `crear-secretos.sh` nuevo y correrlo;
    - reinstalar `desplegar.sh`.

    Si no, el despliegue falla y vuelve solo a la versión anterior.

### Retención

25. La retención de cada noche (ADR-037) borra `CartEvent`, `ContactClick` y `SearchMiss` de más de 90 días (decisión del usuario).
    - Va **después** de las conversaciones: si este borrado falla, lo de ADR-037 ya quedó hecho.
26. Borrar un cliente borra sus `CartEvent` y `ContactClick` en cascada.
    - Borrar una conversación borra sus `CartEvent` y `SearchMiss`.
    - Sus `ContactClick` quedan sin conversación (`SET NULL`) hasta los 90 días.
27. `DailyVisit` y `EmailQuota` se quedan: son contadores sin datos de nadie.
28. La BD revisa cantidades, valores y textos con CHECKs, listados en `verificar-permisos.sh`, y tiene índices en las claves foráneas.

## Consecuencias

- El tablero de la etapa 9 tiene datos desde que salga esta versión, no desde antes: las cifras viejas del embudo empiezan en cero.
- Mientras no llegue la autorización nueva, el tablero no puede decir **quién** agregó al carrito o pidió un asesor. Solo puede dar cifras.
- Las visitas son aproximadas:
  - quien bloquea `sessionStorage` no cuenta;
  - quien abre tres pestañas cuenta tres veces.
- El cupo de Brevo depende de los supuestos del punto 21. Si Brevo informa otra cosa, se corrige con el usuario.

## Alternativas descartadas

- **Contar visitas con una cookie o la IP:** el usuario eligió no usar ninguna de las dos.
- **Calcular el valor del carrito en la web:** se descartó porque se podría falsear.
- **Guardar desde ya los eventos con el cliente:** la autorización de hoy no cubre esa finalidad (punto 1).
- **Pegar la clave de Brevo en el panel:** la API tendría una clave más. El usuario prefirió el secreto del servidor.
- **Contar los envíos propios en vez de leer Brevo:** no ve los correos enviados por otros medios. El usuario eligió leer Brevo (B94 (4)).
