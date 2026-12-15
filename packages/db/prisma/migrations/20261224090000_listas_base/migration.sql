-- Listas 1 y 2 de base (context/07 y context/08). La identificación y el registro del cliente
-- necesitan la lista por defecto, y el panel no puede crearla (ADR-008): sin esta migración, una
-- BD nueva de producción respondía 500 al registrar. Son estructura, no datos de prueba
-- (esPrueba = false). Si ya existen (por número, o ya hay otra lista por defecto), no se crean;
-- en una BD de desarrollo con el seed viejo solo se les quita la marca de prueba, para que todos
-- los entornos queden iguales y borrar lo de prueba (tarea 9.2) nunca se lleve las listas.
INSERT INTO "PriceList" ("id", "numero", "nombre", "descripcion", "esDefault", "requiereOtp", "esPrueba", "updatedAt")
SELECT gen_random_uuid(), 1, 'CLIENTE FINAL',
       'Lista por defecto: clientes no registrados o recién registrados.',
       true, false, false, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "PriceList" WHERE "numero" = 1 OR "esDefault");

INSERT INTO "PriceList" ("id", "numero", "nombre", "descripcion", "esDefault", "requiereOtp", "esPrueba", "updatedAt")
SELECT gen_random_uuid(), 2, 'CLIENTE FINAL REPETITIVO',
       'Clientes repetitivos asignados por Interoffice. Exige OTP al correo registrado.',
       false, true, false, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "PriceList" WHERE "numero" = 2);

UPDATE "PriceList" SET "esPrueba" = false, "updatedAt" = CURRENT_TIMESTAMP
WHERE "numero" IN (1, 2) AND "esPrueba";
