-- Textos legales que publica el panel (ADR-051). Solo agrega: la versión anterior sigue
-- funcionando con esto y revertir el despliegue no exige deshacerla (ADR-031).

CREATE TYPE "TipoTextoLegal" AS ENUM ('AUTORIZACION', 'SEGUIMIENTO', 'POLITICA');

CREATE TABLE "TextoLegal" (
    "id" UUID NOT NULL,
    "tipo" "TipoTextoLegal" NOT NULL,
    "version" VARCHAR(64) NOT NULL,
    "texto" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "creadoPorId" UUID,

    CONSTRAINT "TextoLegal_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TextoLegal_tipo_version_key" ON "TextoLegal"("tipo", "version");
CREATE INDEX "TextoLegal_tipo_createdAt_idx" ON "TextoLegal"("tipo", "createdAt");
CREATE INDEX "TextoLegal_creadoPorId_idx" ON "TextoLegal"("creadoPorId");

ALTER TABLE "TextoLegal" ADD CONSTRAINT "TextoLegal_creadoPorId_fkey" FOREIGN KEY ("creadoPorId") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "TextoLegal"
  ADD CONSTRAINT "TextoLegal_version" CHECK ("version" ~ '^\d{4}-\d{2}-\d{2}(\.\d+)?$'),
  ADD CONSTRAINT "TextoLegal_largo" CHECK (char_length("texto") BETWEEN 1 AND 40000);

-- Son la prueba de lo que aceptó cada cliente: como la auditoría, solo se insertan. El trigger
-- no depende de los permisos y vale para cualquier rol.
CREATE FUNCTION "textolegal_solo_insercion"() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'TextoLegal es de solo inserción: % no está permitido', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$;

CREATE TRIGGER "TextoLegal_sin_update_delete"
  BEFORE UPDATE OR DELETE ON "TextoLegal"
  FOR EACH ROW EXECUTE FUNCTION "textolegal_solo_insercion"();

CREATE TRIGGER "TextoLegal_sin_truncate"
  BEFORE TRUNCATE ON "TextoLegal"
  FOR EACH STATEMENT EXECUTE FUNCTION "textolegal_solo_insercion"();

-- El rol de la aplicación conserva SELECT e INSERT (los da por defecto infra/postgres/init).
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT a.grantee, a.privilege_type
    FROM pg_class c
    CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE c.relnamespace = 'public'::regnamespace
      AND c.relname = 'TextoLegal'
      AND a.grantee <> c.relowner
      AND a.privilege_type IN ('UPDATE', 'DELETE', 'TRUNCATE')
  LOOP
    EXECUTE format(
      'REVOKE %s ON public."TextoLegal" FROM %s',
      r.privilege_type,
      CASE WHEN r.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(r.grantee)) END
    );
  END LOOP;
END
$$;
