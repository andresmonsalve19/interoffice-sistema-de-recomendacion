-- Credenciales del gasto real pegadas en el panel, cifradas para worker-costos (ADR-047).
ALTER TABLE "LecturaCosto" ADD COLUMN "pedidoAt" TIMESTAMP(3);

CREATE TABLE "CredencialCosto" (
    "proveedor" "ProveedorIA" NOT NULL,
    "sobre" TEXT NOT NULL,
    "ultimos4" VARCHAR(4) NOT NULL,
    "tabla" VARCHAR(1200),
    "actualizadoAt" TIMESTAMP(3) NOT NULL,
    "actualizadoPorId" UUID,

    CONSTRAINT "CredencialCosto_pkey" PRIMARY KEY ("proveedor")
);

ALTER TABLE "CredencialCosto"
  ADD CONSTRAINT "CredencialCosto_tabla_solo_google" CHECK ("tabla" IS NULL OR "proveedor" = 'GOOGLE');

-- Rol propio de worker-costos (ADR-047): solo las tablas del gasto real. Se crea sin contraseña;
-- el despliegue se la pone desde un secreto (infra/scripts/desplegar.sh). Si ya existe (otra base
-- del mismo servidor de PostgreSQL), se reutiliza.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'interoffice_costos') THEN
    CREATE ROLE interoffice_costos LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO interoffice_costos', current_database());
END
$$;
GRANT USAGE ON SCHEMA public TO interoffice_costos;
GRANT SELECT ON "CredencialCosto" TO interoffice_costos;
GRANT SELECT, INSERT, UPDATE, DELETE ON "CostoProveedor", "LecturaCosto" TO interoffice_costos;
