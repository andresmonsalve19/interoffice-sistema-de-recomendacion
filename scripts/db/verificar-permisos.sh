#!/usr/bin/env bash
# Verifica, conectado como el ROL DE LA APLICACIÓN, que las migraciones dejaron:
#  - los permisos de docs/03 §5: sin superusuario ni dueño de tablas, sin DDL, AuditLog de
#    solo inserción (permisos + triggers) y sin acceso a _prisma_migrations;
#  - todas las reglas CHECK y triggers esperados (una migración que recrea una columna borra
#    sus CHECK en silencio: aquí se detecta);
#  - el comportamiento de las reglas más sensibles (precios, OTP, stock).
#
# Uso:  DATABASE_URL=postgresql://<rol_app>:...@host:5432/db bash scripts/db/verificar-permisos.sh
# Requiere psql. Corre en CI (job Integración) y en local tras `pnpm db:migrate`.
# Fase 8: correrlo también después de cada despliegue y de cada prueba de restauración.
set -euo pipefail
: "${DATABASE_URL:?Falta DATABASE_URL (rol de la aplicación)}"

# Reglas que deben existir. Al agregar o renombrar un CHECK o trigger en una migración,
# actualizar esta lista.
CHECKS_ESPERADOS='AIProviderConfig_last4
AdminUser_email_minusculas
AdminUser_intentos_no_negativos
AdminUser_totp_activo_con_secreto
AdminUser_totp_con_version
AdminUser_totp_paso_no_negativo
AgentConfig_max_tokens
AgentConfig_respaldo_completo
AgentConfig_temperatura
BudgetAlert_mes_formato
BudgetAlert_pct_rango
BudgetConfig_economico_completo
BudgetConfig_fila_unica
BudgetConfig_tope_no_negativo
CartEvent_cantidades
CartEvent_tipo_coherente
CartEvent_un_articulo
ContactClick_lineas_rango
ContactClick_valor_no_negativo
DailyVisit_visitas_no_negativas
EmailQuota_valores
EmailSent_destinatarios_rango
CartItem_cantidad_rango
CartItem_producto_o_paquete
ClientPasswordReset_hash
ClientPasswordReset_vence_despues
ClientSession_otp_con_cliente
Client_contrasena_con_fecha
Client_documento_solo_digitos
Client_dv_rango
Client_dv_solo_nit
Client_email_minusculas
Client_habeas_data_registro
Client_seguimiento_completo
ConversationEval_rubrica_0_a_5
CostoProveedor_moneda
CredencialCosto_tabla_solo_google
EvalRun_versionSet_positivo
ImportJob_lista_destino
ImportJob_sha256
ModelPricing_cache_no_negativa
ModelPricing_no_negativos
OtpCode_intentos
PrecioReferencia_no_negativos
PriceListItem_precio_positivo
PriceListItem_producto_o_paquete
PriceList_numero_positivo
PriceList_otp_si_no_es_default
ProductEmbedding_hash_sha256
ProductEmbedding_modelo_con_proveedor
ProductImage_ruta_relativa
Product_agotado_stock_cero
Product_disponible_con_stock
Product_no_aplica_sin_stock
Product_stock_no_negativo
PromptVersion_version_positiva
QuoteItem_cantidad_positiva
QuoteItem_precio_positivo
QuoteItem_producto_o_paquete
Quote_iva_porcentaje
Quote_montos_no_negativos
Quote_total_cuadra
Quote_venta_fecha
Quote_venta_motivo
Quote_venta_nota
Quote_venta_nota_largo
SalesConfig_fila_unica
SearchMiss_texto_no_vacio
SolicitudAsesor_productos_lista
SuccessCase_activo_con_vector
SuccessCase_largos
SuccessCase_retiro_con_fecha
UsageEvent_cache_valida
UsageEvent_no_negativos
AdminUser_correo_nuevo_codigo
AdminUser_correo_nuevo_completo
AdminUser_correo_nuevo_fallos
AdminUser_correo_nuevo_minusculas
AdminUser_totp_nuevo_completo
Ajuste_clave_conocida
Ajuste_valor_objeto
Ajuste_valor_tamano
TextoLegal_largo
TextoLegal_version'
TRIGGERS_ESPERADOS='AuditLog_sin_truncate
AuditLog_sin_update_delete'

fallos=0
consulta() { psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -qAt -c "$1"; }

# Ejecuta SQL que DEBE fallar con el error esperado, dentro de una transacción que se deshace.
debe_fallar() {
  local descripcion="$1" sql="$2" esperado="$3" salida
  if salida=$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -qAt -c "BEGIN; ${sql}; ROLLBACK;" 2>&1); then
    echo "✗ ${descripcion}: se permitió y no debía" >&2
    fallos=$((fallos + 1))
  elif grep -q -- "$esperado" <<<"$salida"; then
    echo "✓ ${descripcion}"
  else
    echo "✗ ${descripcion}: falló por otra razón: ${salida}" >&2
    fallos=$((fallos + 1))
  fi
}

debe_funcionar() {
  local descripcion="$1" sql="$2" salida
  if salida=$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -qAt -c "BEGIN; ${sql}; ROLLBACK;" 2>&1); then
    echo "✓ ${descripcion}"
  else
    echo "✗ ${descripcion}: ${salida}" >&2
    fallos=$((fallos + 1))
  fi
}

esperar_igual() {
  local descripcion="$1" obtenido="$2" esperado="$3"
  if [[ "$obtenido" == "$esperado" ]]; then
    echo "✓ ${descripcion}"
  else
    echo "✗ ${descripcion}" >&2
    diff <(echo "$esperado") <(echo "$obtenido") | sed 's/^/    /' >&2 || true
    fallos=$((fallos + 1))
  fi
}

echo "Identidad del rol de la aplicación:"
esperar_igual 'No es superusuario' "$(consulta 'SELECT rolsuper FROM pg_roles WHERE rolname = current_user')" 'f'
esperar_igual 'No es dueño de ninguna tabla de public' \
  "$(consulta "SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relowner = (SELECT oid FROM pg_roles WHERE rolname = current_user)")" '0'

echo "Permisos:"
debe_funcionar 'Puede insertar en AuditLog' \
  "INSERT INTO \"AuditLog\" (id, accion, entidad) VALUES (gen_random_uuid(), 'prueba', 'prueba')"
debe_fallar 'No puede modificar AuditLog' 'UPDATE "AuditLog" SET accion = accion' 'permission denied'
debe_fallar 'No puede borrar de AuditLog' 'DELETE FROM "AuditLog"' 'permission denied'
debe_fallar 'No puede vaciar AuditLog' 'TRUNCATE "AuditLog"' 'permission denied'
debe_funcionar 'Puede publicar un texto legal' \
  "INSERT INTO \"TextoLegal\" (id, tipo, version, texto) VALUES (gen_random_uuid(), 'POLITICA', '2000-01-01', 'prueba')"
debe_fallar 'No puede modificar un texto legal' 'UPDATE "TextoLegal" SET texto = texto' 'permission denied'
debe_fallar 'No puede borrar un texto legal' 'DELETE FROM "TextoLegal"' 'permission denied'
debe_fallar 'No puede leer _prisma_migrations' 'SELECT 1 FROM "_prisma_migrations"' 'permission denied'
debe_fallar 'No puede crear tablas en public' 'CREATE TABLE public.intruso (id int)' 'permission denied'
debe_fallar 'No puede alterar tablas' 'ALTER TABLE "Product" ADD COLUMN intruso int' 'must be owner'
debe_fallar 'No puede vaciar otras tablas' 'TRUNCATE "Product" CASCADE' 'permission denied'
debe_fallar 'No puede mover el consecutivo de cotizaciones' "SELECT setval('\"Quote_numero_seq\"', 1)" 'permission denied'

echo "Rol del gasto real (ADR-047):"
esperar_igual 'interoffice_costos no es superusuario' \
  "$(consulta "SELECT rolsuper FROM pg_roles WHERE rolname = 'interoffice_costos'")" 'f'
esperar_igual 'interoffice_costos solo ve las tablas del gasto real' \
  "$(consulta "SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND has_table_privilege('interoffice_costos', oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') ORDER BY relname COLLATE \"C\"")" \
  "$(printf 'CostoProveedor\nCredencialCosto\nLecturaCosto')"
esperar_igual 'interoffice_costos: hasta 3 conexiones' \
  "$(consulta "SELECT rolconnlimit FROM pg_roles WHERE rolname = 'interoffice_costos'")" '3'
esperar_igual 'interoffice_costos no usa los candados de asesoría ni crea objetos grandes' \
  "$(consulta "SELECT has_function_privilege('interoffice_costos', 'pg_advisory_lock(bigint)', 'EXECUTE') OR has_function_privilege('interoffice_costos', 'lo_create(oid)', 'EXECUTE')")" 'f'
esperar_igual 'La aplicación sí usa los candados de asesoría' \
  "$(consulta "SELECT has_function_privilege(current_user, 'pg_advisory_xact_lock(bigint)', 'EXECUTE')")" 't'
esperar_igual 'interoffice_costos no escribe las credenciales' \
  "$(consulta "SELECT has_table_privilege('interoffice_costos', 'public.\"CredencialCosto\"', 'INSERT,UPDATE,DELETE')")" 'f'

echo "Reglas presentes en el catálogo:"
esperar_igual 'Todos los CHECK esperados (y ninguno de más)' \
  "$(consulta "SELECT conname FROM pg_constraint WHERE contype = 'c' AND connamespace = 'public'::regnamespace ORDER BY conname COLLATE \"C\"")" \
  "$(sort <<<"$CHECKS_ESPERADOS" | LC_ALL=C sort)"
esperar_igual 'Triggers de AuditLog' \
  "$(consulta "SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.\"AuditLog\"'::regclass AND NOT tgisinternal AND tgenabled = 'O' ORDER BY tgname COLLATE \"C\"")" \
  "$TRIGGERS_ESPERADOS"

esperar_igual 'Triggers de TextoLegal' \
  "$(consulta "SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.\"TextoLegal\"'::regclass AND NOT tgisinternal AND tgenabled = 'O' ORDER BY tgname COLLATE \"C\"")" \
  "$(printf 'TextoLegal_sin_truncate\nTextoLegal_sin_update_delete')"

echo "Comportamiento de las reglas:"
LISTA="INSERT INTO \"PriceList\" (id, numero, nombre, \"esDefault\", \"requiereOtp\", \"updatedAt\")
       VALUES ('00000000-0000-7000-8000-000000000001', 99, 'p', false, true, now())"
debe_fallar 'Precio en cero' \
  "${LISTA};
   INSERT INTO \"ProductBundle\" (id, clave, nombre) VALUES ('00000000-0000-7000-8000-000000000003', 'PAQ-PRUEBA', 'p');
   INSERT INTO \"PriceListItem\" (id, \"priceListId\", \"bundleId\", precio, \"updatedAt\")
   VALUES (gen_random_uuid(), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000003', 0, now())" \
  'PriceListItem_precio_positivo'
debe_fallar 'Lista que no es la de defecto sin OTP' \
  "INSERT INTO \"PriceList\" (id, numero, nombre, \"esDefault\", \"requiereOtp\", \"updatedAt\")
   VALUES (gen_random_uuid(), 98, 'p', false, false, now())" \
  'PriceList_otp_si_no_es_default'
debe_fallar 'Lista nueva sin indicar OTP queda protegida (y no puede ser la de defecto con OTP)' \
  "INSERT INTO \"PriceList\" (id, numero, nombre, \"esDefault\", \"updatedAt\") VALUES (gen_random_uuid(), 97, 'p', true, now())" \
  'PriceList_otp_si_no_es_default'
debe_fallar 'Dos listas por defecto' \
  "INSERT INTO \"PriceList\" (id, numero, nombre, \"esDefault\", \"requiereOtp\", \"updatedAt\")
   VALUES (gen_random_uuid(), 96, 'a', true, false, now()), (gen_random_uuid(), 95, 'b', true, false, now())" \
  'PriceList_unica_por_defecto'
debe_fallar 'NIT sin DV' \
  "${LISTA};
   INSERT INTO \"Client\" (id, tipo, \"tipoDoc\", documento, nombre, email, \"priceListId\", origen, \"updatedAt\")
   VALUES (gen_random_uuid(), 'EMPRESA', 'NIT', '999000001', 'x', 'x@example.com', '00000000-0000-7000-8000-000000000001', 'ADMIN', now())" \
  'Client_dv_solo_nit'
debe_fallar 'Registro sin autorización de datos (Ley 1581)' \
  "${LISTA};
   INSERT INTO \"Client\" (id, tipo, \"tipoDoc\", documento, nombre, email, \"priceListId\", origen, \"updatedAt\")
   VALUES (gen_random_uuid(), 'PERSONA_NATURAL', 'CC', '123', 'x', 'x@example.com', '00000000-0000-7000-8000-000000000001', 'REGISTRO', now())" \
  'Client_habeas_data_registro'
CATEGORIA="INSERT INTO \"Category\" (id, slug, nombre, orden) VALUES ('00000000-0000-7000-8000-000000000004', 'prueba', 'p', 1)"
debe_fallar 'DISPONIBLE sin stock' \
  "${CATEGORIA};
   INSERT INTO \"Product\" (id, referencia, nombre, tipo, \"categoryId\", descripcion, estado, stock, \"updatedAt\")
   VALUES (gen_random_uuid(), 'X', 'x', 'SILLA', '00000000-0000-7000-8000-000000000004', 'x', 'DISPONIBLE', 0, now())" \
  'Product_disponible_con_stock'
for ruta in '../x.png' 'https://ejemplo.com/x.png' '/abs/x.png'; do
debe_fallar "Ruta de imagen inválida: ${ruta}" \
  "${CATEGORIA};
   INSERT INTO \"Product\" (id, referencia, nombre, tipo, \"categoryId\", descripcion, estado, stock, \"updatedAt\")
   VALUES ('00000000-0000-7000-8000-000000000005', 'X', 'x', 'SILLA', '00000000-0000-7000-8000-000000000004', 'x', 'DISPONIBLE', 1, now());
   INSERT INTO \"ProductImage\" (id, \"productId\", path, alt) VALUES (gen_random_uuid(), '00000000-0000-7000-8000-000000000005', '${ruta}', 'x')" \
  'ProductImage_ruta_relativa'
done
ADMIN="INSERT INTO \"AdminUser\" (id, email, nombre, \"passwordHash\", \"updatedAt\")
       VALUES ('00000000-0000-7000-8000-000000000006', 'prueba@ejemplo.co', 'p', 'x', now())"
debe_fallar 'TOTP activo sin secreto' \
  "${ADMIN}; UPDATE \"AdminUser\" SET \"totpActivadoAt\" = now() WHERE id = '00000000-0000-7000-8000-000000000006'" \
  'AdminUser_totp_activo_con_secreto'
debe_fallar 'Intentos fallidos negativos' \
  "${ADMIN}; UPDATE \"AdminUser\" SET \"failedAttempts\" = -1 WHERE id = '00000000-0000-7000-8000-000000000006'" \
  'AdminUser_intentos_no_negativos'
USO="INSERT INTO \"UsageEvent\" (id, agente, proveedor, modelo, \"tokensIn\", \"tokensOut\", \"costoUsd\")
     VALUES (gen_random_uuid(), 'ASESOR', 'OPENAI', 'm', 10, 1, 0"
debe_fallar 'Más tokens de caché que de entrada' \
  "${USO}); UPDATE \"UsageEvent\" SET \"tokensCacheLectura\" = 8, \"tokensCacheEscritura\" = 3 WHERE modelo = 'm'" \
  'UsageEvent_cache_valida'
debe_fallar 'Precio de caché negativo' \
  "INSERT INTO \"ModelPricing\" (id, proveedor, modelo, \"usdPorMTokIn\", \"usdPorMTokOut\", \"usdPorMTokCacheLectura\", \"vigenteDesde\")
   VALUES (gen_random_uuid(), 'OPENAI', 'm', 1, 1, -1, now())" \
  'ModelPricing_cache_no_negativa'
debe_fallar 'Proveedor económico sin modelo' \
  "INSERT INTO \"BudgetConfig\" (id, \"topeMensualUsd\", \"alertasPct\", \"accionAlTope\", \"proveedorEconomico\", \"updatedAt\")
   VALUES (1, 10, '{50}', 'DEGRADAR', 'OPENAI', now())
   ON CONFLICT (id) DO UPDATE SET \"proveedorEconomico\" = 'OPENAI', \"modeloEconomico\" = NULL" \
  'BudgetConfig_economico_completo'
debe_fallar 'Segunda fila de los ajustes de comercial' \
  "INSERT INTO \"SalesConfig\" (id, \"updatedAt\") VALUES (2, now())" \
  'SalesConfig_fila_unica'

if ((fallos > 0)); then
  echo "${fallos} verificación(es) fallaron." >&2
  exit 1
fi
echo 'Permisos e integridad: todo en orden.'
