# 08 · Clientes y asignación de lista

> **Fuente:** `assets/CLIENTES LISTA DE PRECIO.xlsx`, que trae solo **nombre y lista** (sin NIT, cédula ni correo).
> **Datos generados:** [`data/clientes-ficticios.csv`](data/clientes-ficticios.csv). El usuario confirmó que **todos los datos son falsos** y pidió que yo inventara NIT y cédula. Todo está marcado `es_dato_prueba = SI`.

## Resumen
| | Cantidad |
|---|---|
| Clientes | **65** |
| Lista 1 | 42 |
| Lista 2 | 23 |
| Empresas (NIT) | 61 |
| Personas naturales (CC) | 4 |

## Cómo se generaron los datos ficticios
| Campo | Regla |
|---|---|
| Tipo | Clasificado por el nombre. Son persona natural los que parecen nombre y apellido: ANDRÉS MORALES, CARLOS ANDRADE, DANIEL CASTRO, JULIÁN RIVERA. El resto son empresas. |
| NIT | Rango **999000001 – 999000061**, en orden de aparición, con **dígito de verificación (DV)** calculado con el algoritmo de la DIAN. Se eligió un rango alto y fácil de reconocer como prueba (no se verificó contra el RUT); el admin debe borrar estos registros antes de cargar los reales. |
| Cédula | Rango **9990000001 – 9990000004** (sin DV). |
| Correo | `<nombre-normalizado>@example.com` (dominio reservado para pruebas: nunca entrega correos reales). |
| Lista | La del Excel fuente, sin cambios. |

### Algoritmo DV (DIAN)
Pesos aplicados desde el dígito más a la derecha: `3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71`. `r = Σ(dígito × peso) mod 11`; **DV = r** si r ∈ {0, 1}, si no **DV = 11 − r**. Ejemplo: 999000001 → DV 2.

## Reglas de identificación (decididas con el usuario)
- El cliente elige **persona natural** o **empresa** y escribe su **cédula** o **NIT** (el NIT se valida con el DV).
- **Desde la 0.12 (B88)**, todo cliente registrado, de la lista 1 o de la 2, entra con su documento y su **contraseña**. No hay código al correo ni visitantes. Antes, la lista 1 entraba directo y la lista 2 con un código de 6 dígitos al correo registrado.
- **Registrado sin contraseña** (lo cargó el admin o se registró antes de la 0.12) → crea su contraseña la primera vez que entra (mínimo 8 caracteres) y le llega un aviso al correo registrado, que se muestra enmascarado.
- **No registrado** → formulario de registro: tipo, nombre o razón social, documento, **correo**, **contraseña** y autorización de tratamiento de datos (Habeas Data, Ley 1581 de 2012). Queda en **lista 1** hasta que el admin lo reasigne.
- **Si olvida la contraseña** → llama o escribe a comercial y el admin la borra en la ficha del cliente; el cliente crea otra al entrar.
- El admin puede **cargar clientes masivamente por Excel** (vista previa, validación por fila, simulación, upsert o reemplazo) y reasignar listas. La carga usa la **plantilla de clientes** (tipo, tipo y número de documento, DV, nombre o razón social, correo y lista), porque el Excel actual solo trae nombre y lista ([12](12-pendientes-y-preguntas.md) B10).

## Cómo probar el aviso de contraseña con datos ficticios
Los correos `@example.com` no reciben mensajes. Para ver el aviso que llega al crear la contraseña:
- **En desarrollo:** Mailpit captura todos los correos localmente.
- **En staging o piloto:** el admin edita un cliente de prueba de lista 2 y le pone **su propio correo**.

## Tabla de clientes ficticios
| # | Tipo | Doc. | Número | DV | Nombre / razón social | Correo | Lista |
|---|---|---|---|---|---|---|---|
| 1 | EMPRESA | NIT | 999000001 | 2 | ALMACÉN PROFESIONAL | almacen.profesional@example.com | 2 |
| 2 | PERSONA_NATURAL | CC | 9990000001 | — | ANDRÉS MORALES | andres.morales@example.com | 1 |
| 3 | PERSONA_NATURAL | CC | 9990000002 | — | CARLOS ANDRADE | carlos.andrade@example.com | 1 |
| 4 | EMPRESA | NIT | 999000002 | 1 | COMERCIAL DEL CARIBE | comercial.del.caribe@example.com | 1 |
| 5 | EMPRESA | NIT | 999000003 | 7 | COMERCIAL DEL NORTE | comercial.del.norte@example.com | 1 |
| 6 | EMPRESA | NIT | 999000004 | 4 | COMERCIALIZADORA ANDINA | comercializadora.andina@example.com | 2 |
| 7 | EMPRESA | NIT | 999000005 | 1 | COMERCIALIZADORA FÉNIX | comercializadora.fenix@example.com | 1 |
| 8 | EMPRESA | NIT | 999000006 | 9 | COMERCIALIZADORA PRISMA | comercializadora.prisma@example.com | 2 |
| 9 | EMPRESA | NIT | 999000007 | 6 | COMERCIALIZADORA SOL | comercializadora.sol@example.com | 1 |
| 10 | PERSONA_NATURAL | CC | 9990000003 | — | DANIEL CASTRO | daniel.castro@example.com | 1 |
| 11 | EMPRESA | NIT | 999000008 | 3 | DISEÑO CORPORATIVO | diseno.corporativo@example.com | 2 |
| 12 | EMPRESA | NIT | 999000009 | 0 | DISTRIBUCIONES ARCO | distribuciones.arco@example.com | 1 |
| 13 | EMPRESA | NIT | 999000010 | 9 | DISTRIBUCIONES ÉXITO | distribuciones.exito@example.com | 2 |
| 14 | EMPRESA | NIT | 999000011 | 6 | DISTRIBUCIONES NOVA | distribuciones.nova@example.com | 1 |
| 15 | EMPRESA | NIT | 999000012 | 3 | DISTRIBUCIONES SIGMA | distribuciones.sigma@example.com | 1 |
| 16 | EMPRESA | NIT | 999000013 | 0 | DISTRIBUIDORA CENTRAL | distribuidora.central@example.com | 1 |
| 17 | EMPRESA | NIT | 999000014 | 8 | DISTRIBUIDORA PACÍFICO | distribuidora.pacifico@example.com | 2 |
| 18 | EMPRESA | NIT | 999000015 | 5 | EQUIPAMIENTO TOTAL | equipamiento.total@example.com | 2 |
| 19 | EMPRESA | NIT | 999000016 | 2 | EQUIPOS DEL NORTE | equipos.del.norte@example.com | 1 |
| 20 | EMPRESA | NIT | 999000017 | 1 | EQUIPOS Y MOBILIARIO | equipos.y.mobiliario@example.com | 2 |
| 21 | EMPRESA | NIT | 999000018 | 7 | EQUIPOS Y PROYECTOS | equipos.y.proyectos@example.com | 1 |
| 22 | EMPRESA | NIT | 999000019 | 4 | GRUPO ASESOR | grupo.asesor@example.com | 2 |
| 23 | EMPRESA | NIT | 999000020 | 2 | GRUPO ATLAS | grupo.atlas@example.com | 1 |
| 24 | EMPRESA | NIT | 999000021 | 1 | GRUPO EMPRESARIAL UNO | grupo.empresarial.uno@example.com | 1 |
| 25 | EMPRESA | NIT | 999000022 | 7 | GRUPO EQUIPAR | grupo.equipar@example.com | 1 |
| 26 | EMPRESA | NIT | 999000023 | 4 | GRUPO INNOVA | grupo.innova@example.com | 2 |
| 27 | EMPRESA | NIT | 999000024 | 1 | GRUPO VÉRTICE | grupo.vertice@example.com | 1 |
| 28 | EMPRESA | NIT | 999000025 | 9 | INVERSIONES BOREAL | inversiones.boreal@example.com | 2 |
| 29 | EMPRESA | NIT | 999000026 | 6 | INVERSIONES DELTA | inversiones.delta@example.com | 1 |
| 30 | EMPRESA | NIT | 999000027 | 3 | INVERSIONES HORIZONTE | inversiones.horizonte@example.com | 1 |
| 31 | EMPRESA | NIT | 999000028 | 0 | INVERSIONES ROBLE | inversiones.roble@example.com | 2 |
| 32 | PERSONA_NATURAL | CC | 9990000004 | — | JULIÁN RIVERA | julian.rivera@example.com | 1 |
| 33 | EMPRESA | NIT | 999000029 | 8 | MOBILIARIA DEL SUR | mobiliaria.del.sur@example.com | 1 |
| 34 | EMPRESA | NIT | 999000030 | 6 | MOBILIARIO EXPRESS | mobiliario.express@example.com | 1 |
| 35 | EMPRESA | NIT | 999000031 | 3 | MOBILIARIO SELECTO | mobiliario.selecto@example.com | 1 |
| 36 | EMPRESA | NIT | 999000032 | 0 | MOBILIARIO URBANO | mobiliario.urbano@example.com | 2 |
| 37 | EMPRESA | NIT | 999000033 | 8 | MOBILIARIO Y DISEÑO | mobiliario.y.diseno@example.com | 2 |
| 38 | EMPRESA | NIT | 999000034 | 5 | MUEBLES CONTEMPORÁNEOS | muebles.contemporaneos@example.com | 1 |
| 39 | EMPRESA | NIT | 999000035 | 2 | MUEBLES DEL PACÍFICO | muebles.del.pacifico@example.com | 2 |
| 40 | EMPRESA | NIT | 999000036 | 1 | MUEBLES INTEGRALES | muebles.integrales@example.com | 1 |
| 41 | EMPRESA | NIT | 999000037 | 7 | MUEBLES Y ESPACIOS | muebles.y.espacios@example.com | 1 |
| 42 | EMPRESA | NIT | 999000038 | 4 | MUEBLES Y OFICINAS | muebles.y.oficinas@example.com | 1 |
| 43 | EMPRESA | NIT | 999000039 | 1 | MUNDO ERGONÓMICO | mundo.ergonomico@example.com | 1 |
| 44 | EMPRESA | NIT | 999000040 | 1 | OFI CENTER | ofi.center@example.com | 1 |
| 45 | EMPRESA | NIT | 999000041 | 7 | OFI MARKET | ofi.market@example.com | 1 |
| 46 | EMPRESA | NIT | 999000042 | 4 | OFI MUNDO | ofi.mundo@example.com | 1 |
| 47 | EMPRESA | NIT | 999000043 | 1 | OFI SOLUCIONES | ofi.soluciones@example.com | 1 |
| 48 | EMPRESA | NIT | 999000044 | 9 | OFICENTRO CARIBE | oficentro.caribe@example.com | 2 |
| 49 | EMPRESA | NIT | 999000045 | 6 | OFICENTRO PLUS | oficentro.plus@example.com | 1 |
| 50 | EMPRESA | NIT | 999000046 | 3 | OFICINA Y CONFORT | oficina.y.confort@example.com | 2 |
| 51 | EMPRESA | NIT | 999000047 | 0 | OFICINAS MODERNAS | oficinas.modernas@example.com | 1 |
| 52 | EMPRESA | NIT | 999000048 | 8 | OFIRED COMERCIAL | ofired.comercial@example.com | 1 |
| 53 | EMPRESA | NIT | 999000049 | 5 | PROVEEDORA INDUSTRIAL | proveedora.industrial@example.com | 1 |
| 54 | EMPRESA | NIT | 999000050 | 3 | PROYECTOS Y SUMINISTROS | proyectos.y.suministros@example.com | 2 |
| 55 | EMPRESA | NIT | 999000051 | 0 | SERVICIOS DEL CARIBE | servicios.del.caribe@example.com | 1 |
| 56 | EMPRESA | NIT | 999000052 | 8 | SERVICIOS INTEGRALES DEL VALLE | servicios.integrales.del.valle@example.com | 2 |
| 57 | EMPRESA | NIT | 999000053 | 5 | SOLUCIONES DEL NORTE | soluciones.del.norte@example.com | 1 |
| 58 | EMPRESA | NIT | 999000054 | 2 | SOLUCIONES EMPRESARIALES | soluciones.empresariales@example.com | 1 |
| 59 | EMPRESA | NIT | 999000055 | 1 | SOLUCIONES ORIÓN | soluciones.orion@example.com | 2 |
| 60 | EMPRESA | NIT | 999000056 | 7 | SUMINISTROS ALFA | suministros.alfa@example.com | 2 |
| 61 | EMPRESA | NIT | 999000057 | 4 | SUMINISTROS BETA | suministros.beta@example.com | 1 |
| 62 | EMPRESA | NIT | 999000058 | 1 | SUMINISTROS DEL LITORAL | suministros.del.litoral@example.com | 2 |
| 63 | EMPRESA | NIT | 999000059 | 9 | SUMINISTROS GAMMA | suministros.gamma@example.com | 2 |
| 64 | EMPRESA | NIT | 999000060 | 7 | SUMINISTROS METRO | suministros.metro@example.com | 1 |
| 65 | EMPRESA | NIT | 999000061 | 4 | TECNOLOGÍA Y OFICINA | tecnologia.y.oficina@example.com | 1 |
