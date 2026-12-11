-- Un solo rol en el admin (decisión del usuario, 3.3, context/12 C6): toda cuenta tiene acceso
-- completo, así que la columna y el tipo sobran. Los clientes nunca entran al admin.

-- AlterTable
ALTER TABLE "AdminUser" DROP COLUMN "rol";

-- DropEnum
DROP TYPE "RolAdmin";
