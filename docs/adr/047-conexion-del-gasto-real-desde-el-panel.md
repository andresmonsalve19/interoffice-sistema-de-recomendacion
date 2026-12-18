# ADR-047: Conexión del gasto real desde el panel y lector aislado

- **Estado:** Aceptada
- **Fecha:** 2026-12-17
- **Reemplaza en parte:** [ADR-046](046-gasto-real-de-los-proveedores.md) (punto 1, la cola y el horario; punto 3, las claves como secretos de Docker; y reduce el riesgo que quedaba)
- **Relacionado:** [ADR-013](013-configuracion-de-ia.md), [ADR-031](031-despliegue-a-produccion.md), [docs/03 §48](../03-seguridad.md), [docs/05 §5](../05-guia-despliegue-hostinger.md), [context/12 B96](../../context/12-pendientes-y-preguntas.md)

## Contexto

En el ADR-046, las claves de administrador con que se lee el gasto real eran secretos de Docker. Para ponerlas había que entrar al servidor. Quedaba además un riesgo sin resolver: `worker-costos` usaba la conexión de la BD de la aplicación y podía salir a cualquier sitio de internet.

El 2026-12-17 el usuario pidió dos cosas:
- quitar ese riesgo antes de la 0.23;
- que quien administra pueda conectar un proveedor desde el panel, con una guía paso a paso, pegando la clave.

## Decisión

1. **La credencial se pega en el panel y se cifra para el lector, no para la API.**
   - `desplegar.sh` crea un par de llaves RSA de 3072 bits la primera vez: `costos_llave_privada` y `costos_llave_publica`.
   - La API solo monta la pública (`COSTOS_LLAVE_PUBLICA_FILE`). Con ella cifra lo que pega el admin: una llave AES-256-GCM al azar cifra el texto y RSA-OAEP con SHA-256 cifra esa llave. El proveedor va como dato autenticado (`packages/shared/src/sobre-costos.ts`).
   - El «sobre» se guarda en `CredencialCosto`, con los últimos 4 y, en Google, la tabla de la exportación (no es secreta).
   - Solo `worker-costos` monta la privada. Ni la API ni el panel pueden volver a leer una clave pegada (a diferencia de las claves de IA, que la API descifra con la `MASTER_KEY`).
   - Conectar, cambiar y desconectar exigen confirmar la identidad (como las claves de IA, ADR-013) y quedan en la auditoría solo con los últimos 4 y la tabla.
   - Antes de cifrar, la API rechaza la clave normal de la API: OpenAI exige `sk-admin-` y Anthropic `sk-ant-admin`. Google exige el JSON de una cuenta de servicio y una tabla que cumpla `proyecto.conjunto.gcp_billing_export_v1_…`.
2. **`worker-costos` entra con su propio rol de PostgreSQL, por su propia red.**
   - La red `costos-bd` es interna y solo la comparten PostgreSQL y `worker-costos`: desde ahí no llega a la API ni a los demás contenedores.
   - La migración `credencial_costo` crea `interoffice_costos` sin contraseña, con estos permisos:
     - DML sobre `CostoProveedor` y `LecturaCosto`;
     - solo SELECT sobre `CredencialCosto`;
     - nada más.
   - `desplegar.sh` genera `costos_db_clave` y `database_url_costos` y, después de las migraciones, le pone la contraseña al rol: `ALTER ROLE` por la entrada estándar de `psql` en el contenedor de PostgreSQL, con `log_statement = 'none'`.
   - Tras la revisión de seguridad (migración `costos_endurecer`):
     - el rol tiene hasta 3 conexiones;
     - los candados de asesoría (`pg_advisory_*`) y la creación de objetos grandes se quitan a PUBLIC; los candados vuelven a los roles de la aplicación, porque el rol de costos podría tomar los de la API y frenarla. El lector usa un candado de fila en `LecturaCosto`.
   - `desplegar.sh` repite todo eso en cada despliegue (crea el rol si falta, la contraseña, los permisos y el cierre de las funciones), así sirve también tras restaurar un respaldo, que trae la migración ya aplicada. La sentencia no se registra ni aunque falle (`log_min_error_statement = 'panic'`) y la salida de error de `psql` se descarta.
   - `verificar-permisos.sh` comprueba que el rol solo ve esas tres tablas, no escribe las credenciales, tiene hasta 3 conexiones y no usa los candados ni los objetos grandes, y que la aplicación sí usa los candados.
3. **`worker-costos` no tiene internet; sale por `salida-costos`.**
   - Su red (`costos`) es interna.
   - `salida-costos` es un proxy pequeño en Node (`apps/worker/src/costos/filtro-salida.ts`) que solo acepta `CONNECT` al puerto 443 de:
     - `api.openai.com`;
     - `api.anthropic.com`;
     - `oauth2.googleapis.com`;
     - `bigquery.googleapis.com`;
     - el host de Sentry, si hay `SENTRY_DSN`.
   - El TLS va de punta a punta: el filtro no ve el contenido.
   - Tras resolver el nombre solo conecta a IP públicas, abre hasta 16 túneles a la vez y responde 502 si no llega al proveedor.
   - `worker-costos` usa el proxy con `HTTPS_PROXY` y `NODE_USE_ENV_PROXY=1` (fetch de Node 24).
4. **«Leer ahora».**
   - `worker-costos` revisa cada minuto. Lee cada proveedor conectado cuando su última lectura tiene 6 horas o más, o cuando el panel lo pidió (`LecturaCosto.pedidoAt`).
   - Conectar pide una lectura enseguida.
   - «Leer ahora» se acepta como mucho una vez cada 2 minutos por proveedor; la condición va en una sola sentencia. No va a la auditoría: solo pide una lectura y no cambia nada.
   - Un pedido sin atender en 5 minutos sale como atrasado (`pedidoAtrasado`): el panel dice que el lector no respondió y deja pedir otra vez. Si a `worker-costos` le falta la llave privada, avisa a Sentry.
   - Si el admin cambia o quita la clave mientras se lee, lo leído y el error de la clave vieja se descartan (se compara `CredencialCosto.actualizadoAt` dentro de la transacción).
   - En Google se puede cambiar solo la tabla, sin volver a pegar la cuenta de servicio.
   - Ya no usa la cola de pg-boss: el rol de costos no ve su esquema.
5. **El panel** («Gasto de la IA» → «Conectar los proveedores») tiene una tarjeta por proveedor:
   - el estado: sin conectar, leyendo, conectado o el error en palabras;
   - los últimos 4 y las fechas;
   - los botones «Conectar» o «Cambiar clave», «Leer ahora» y «Desconectar».
   - «Conectar» abre la guía del proveedor (`apps/admin/src/lib/conexion-costos.ts`): los pasos, los enlaces a su consola, una nota de seguridad y el campo para pegar.
   - Un proveedor nuevo agrega su guía en ese archivo, su lector en `lectores.ts`, su dominio en el filtro y su valor en el enum `ProveedorIA`.
6. Se quitan los secretos `openai_costos_key`, `anthropic_costos_key` y `google_costos_cuenta` y la variable `GOOGLE_COSTOS_TABLA`. No llegaron a producción: la 0.23 sale ya con esto.

## Consecuencias

- El riesgo que quedaba en el ADR-046 **se reduce, no desaparece**:
  - Con código ejecutándose en `worker-costos`, alguien ya no puede leer ni escribir otras tablas, frenar la aplicación con los candados, llegar a la API ni salir a cualquier sitio. Pero sí puede abrir las claves y usarlas en los dominios permitidos: administrar la organización con la clave de administrador o mandar datos a una cuenta propia en esos mismos dominios. El filtro decide solo por el nombre del destino y no ve dentro del TLS. Lo que limita eso es la poca superficie de `worker-costos`, la rotación de las claves cada 90 días, las alertas de la auditoría de cada organización y, si la consola lo permite, limitar la clave a la IP del VPS.
  - Con código ejecutándose en la API, alguien no puede abrir las credenciales guardadas, pero sí ve en claro una clave que se pegue mientras tanto (la API sirve la página donde se pega). Al reconectar, siempre se crea una clave nueva y se revoca la anterior.
  - Se evaluó y se dejó para después un proxy que termine el TLS y solo deje pasar las rutas de costos: es mucho más código para el riesgo que queda.
- Las claves de administrador siguen pudiendo más que leer costos: se rotan cada 90 días y se vigilan con la auditoría de cada organización (docs/05 §5).
- Si se pierde la llave privada (se borra el secreto o se restaura en un VPS nuevo, porque `secretos/` no va en el respaldo), `desplegar.sh` crea otra. Las credenciales guardadas dejan de abrirse: el panel pide crear una clave nueva y pegarla (`CredencialIlegible`).
- La API necesita la llave pública: sin ella, el panel avisa que aún no se puede conectar y la API responde 503 (`conexion_no_lista`).
- Lo «Calculado» sigue en vivo con cada mensaje si el modelo tiene su precio. Lo cobrado llega con horas de retraso, porque así lo reporta cada proveedor: el panel lo dice.
- Los tiempos (vuelta cada minuto, «Leer ahora» cada 2 minutos, atrasado a los 5 y el refresco del panel cada 20 segundos por 10 minutos) son provisionales (context/12 B96).
