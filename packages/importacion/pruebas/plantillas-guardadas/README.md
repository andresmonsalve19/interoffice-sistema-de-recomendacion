# Plantillas guardadas en Excel de escritorio

Prueba de regresión de la importación (context/12 B17, tarea 2.7). La importación es muy estricta con el formato del archivo ([ADR-004](../../../../docs/adr/004-importacion-de-excel.md)), y en CI todos los demás `.xlsx` los arma el propio código. Estos son los únicos que escribe Excel.

Los datos son **ficticios** (`src/plantillas/llenas.prueba.ts`). La prueba `src/plantillas/guardadas.test.ts` exige que cada archivo de esta carpeta se lea igual que el que arma el código con los mismos datos. Si un archivo falta, su prueba se omite.

## Cómo se guardan

1. Generar las plantillas llenas (no sobrescribe archivos que ya existan):

   ```bash
   pnpm --filter @interoffice/importacion plantillas:llenas pruebas/plantillas-para-guardar
   ```

   Quedan en `packages/importacion/pruebas/plantillas-para-guardar/`, que no se versiona.

2. Abrir cada archivo en Excel de escritorio **sin cambiar nada**.
3. Quitar los datos personales: **Archivo › Información › Comprobar si hay problemas › Inspeccionar documento**, y en "Propiedades del documento e información personal" pulsar **Quitar todo**. Excel guarda quién creó o modificó el archivo, la empresa y la ruta donde está (con el usuario de Windows). La prueba falla si el archivo trae alguno de estos datos: autor o "modificado por" con un nombre, empresa o administrador, la ruta del archivo (`absPath`), propiedades personalizadas (p. ej. etiquetas de confidencialidad), personas o comentarios. Si falla por eso, no se versiona: se vuelve a inspeccionar y guardar.
4. **Archivo › Guardar como**, en esta carpeta (`pruebas/plantillas-guardadas/`), con el **mismo nombre** y el tipo **Libro de Excel (\*.xlsx)**.
5. Correr `pnpm --filter @interoffice/importacion test` y versionar los tres archivos.

| Archivo                    | Plantilla        | Qué prueba                                                                       |
| -------------------------- | ---------------- | -------------------------------------------------------------------------------- |
| `clientes-llena.xlsx`      | clientes         | NIT con DV, cédulas, tildes y Ñ, listas 1 y 2                                    |
| `lista-precios-llena.xlsx` | lista de precios | secciones, precio con miles, paquete con celdas combinadas, adicional sin código |
| `stock-lleno.xlsx`         | stock            | los cuatro estados, fecha de PROXIMAMENTE, nota                                  |

Si Excel cambia algo que el lector rechaza o lee distinto, la prueba falla: se revisa si es un caso que la importación debe aceptar (y se ajusta con su auditoría) o si el archivo se guardó mal.
