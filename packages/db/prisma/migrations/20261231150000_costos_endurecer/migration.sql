-- Revisión de seguridad del ADR-047: lo que PUBLIC ejecuta por defecto no debe dejar que el rol
-- del gasto real (interoffice_costos) frene la aplicación ni llene el disco.
--  - Pocas conexiones y los atributos de nuevo, aunque el rol ya existiera.
--  - Los candados de asesoría (los usan la API, el worker y pg-boss): se quitan a PUBLIC y se dan
--    de vuelta a los roles de la aplicación, los que pueden leer "Product" (privilegios por
--    defecto del dueño, infra/postgres/init/02-roles.sh). El dueño, superusuario, no los necesita.
--  - Los objetos grandes, que nadie usa: se quitan a PUBLIC.
ALTER ROLE interoffice_costos NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
  CONNECTION LIMIT 3;

DO $$
DECLARE
  funcion regprocedure;
  rol text;
BEGIN
  FOR funcion IN
    SELECT p.oid::regprocedure FROM pg_proc p
    WHERE p.pronamespace = 'pg_catalog'::regnamespace
      AND (p.proname LIKE 'pg\_advisory\_%' OR p.proname LIKE 'pg\_try\_advisory\_%')
      AND p.proname NOT LIKE '%unlock%'
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', funcion);
    FOR rol IN
      SELECT DISTINCT a.grantee::regrole::text
      FROM pg_class c, aclexplode(c.relacl) a
      WHERE c.oid = 'public."Product"'::regclass
        AND a.privilege_type = 'SELECT'
        AND a.grantee <> 0
        AND a.grantee <> c.relowner
        AND a.grantee <> 'interoffice_costos'::regrole
    LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %s', funcion, rol);
    END LOOP;
  END LOOP;

  FOR funcion IN
    SELECT p.oid::regprocedure FROM pg_proc p
    WHERE p.pronamespace = 'pg_catalog'::regnamespace
      AND p.proname IN ('lo_create', 'lo_creat', 'lo_from_bytea', 'lowrite', 'lo_put')
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', funcion);
  END LOOP;
END
$$;
