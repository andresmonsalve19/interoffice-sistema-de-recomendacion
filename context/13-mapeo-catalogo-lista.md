# 13 · Mapeo catálogo PDF ↔ lista de precios

> Relaciona cada producto del catálogo ([03](03-catalogo-productos.md)) con el **código** y la **referencia** de la lista de precios ([07](07-listas-de-precios.md)). "Fila" es la fila del Excel original.
> **Confianza:** ✅ coincide sin dudas · ⚠️ probable, validar con Interoffice · ❌ no existe en la otra fuente.
> En la base de datos este mapeo se guardará como `Product.codigo` + alias de búsqueda (los nombres del catálogo), para que la IA encuentre el producto por cualquiera de los dos nombres.

## Sillas

### Presidente
| Catálogo | Fila | Código | Referencia en lista | Conf. |
|---|---|---|---|---|
| BANU | 11 | 001-0103-000155 | BANÙ | ✅ |
| KAN PR ELITE | 12 | 001-0103-000161 | KAN PR ELITE | ✅ |
| MILO PR | 13 | 001-0103-000177 | MILO PR | ✅ |

### Gerente
| Catálogo | Fila | Código | Referencia en lista | Conf. |
|---|---|---|---|---|
| KAN GR | 4 | 001-0102-000273 | KAN (GR) | ✅ |
| KAN GR ELITE | 5 | 001-0102-000274 | KAN(GR) ELITE | ✅ |
| MILO GR | 6 | 001-0102-000300 | MILO GR | ✅ |
| BRUNA BR006PP | 7 | 600-0105-000010 | BRUNA BR006PP | ✅ |
| BRUNA BR-T | 8 | 600-0105-000011 | BRUNA BR-T | ✅ |
| BRUNA S/B | 9 | 600-0105-000012 | BRUNA S/B | ✅ |

### Interlocutoras
| Catálogo | Fila | Código | Referencia en lista | Conf. |
|---|---|---|---|---|
| CERIA | 15 | 001-0104-000136 | CERIA | ✅ |
| KAN FIJA | 16 | 001-0104-000140 | KAN FIJA | ✅ |
| VANA | 17 | 001-0104-000157 | VANA | ✅ |
| ISOSCELES CONFORT | 18 | 600-0104-000001 | ISOSCELES CONFORT | ✅ |
| ZIBRA ISO | 19 | 600-0104-000015 | ZIBRAISO | ✅ |
| NOVAISO | 20 | 600-0104-000020 | NOVAISO | ⚠️ código duplicado |
| NOVAISO PP IMPORTADO | 21 | 600-0104-000020 | NOVAISO (PP IMPORTADO) | ⚠️ código duplicado |
| ZIBRA NOVAISO | 22 | 600-0104-000026 | ZIBRA NOVAISO | ✅ |
| ISOMALLA | 23 | 600-0104-000036 | ISOMALLA | ✅ |
| ISOSCELES UNIVERSITARIA | 24 | 600-0104-000005 | ISOSCELES UNIVERSITARIA | ✅ |
| NOVAISO UNIVERSITARIA | 25 | 600-0104-000021 | NOVAISO UNIVERSITARIA | ✅ |

### Piel integral (lista: "SILLA POLIURETANO PIEL INTEGRAL")
| Catálogo | Fila | Código | Referencia en lista | Conf. |
|---|---|---|---|---|
| DC-SKIN.B2 | 27 | 600-0101-000040 | DC-SKIN.B2 | ✅ |
| EJ-SKIN.B2 | 28 | 600-0103-000341 | EJ-SKIN.B2 | ✅ |
| DC-SEAT SKIN | 29 | 600-0101-000048 | SEAT-SKIN | ✅ (lista: "MEC PLATO REDONDO"; catálogo: "Mecanismo fijo") |

### Ejecutivas (36 variantes)
| Catálogo | Filas | Variantes en la lista | Conf. |
|---|---|---|---|
| EVO EJ-260 | 31–45 | 15 = {MS, B2, B3} × {SIN BRAZO, BR-T, BR001PP, BR002PP, BR006PP}. **EJ-260** = sin brazo, **EJ-261** = con brazo. Ej.: fila 31 `600-0103-000051` EVO EJ-260.MS SIN BRAZO … fila 45 `600-0103-000152` EVO EJ-261.B3 BR006PP | ✅ |
| TREK EJ-280 | 46–60 | 15, misma combinatoria. **EJ-280** = sin brazo, **EJ-281** = con brazo. Fila 46 `600-0103-000081` … fila 60 `600-0103-000153` | ✅ |
| AMARI | 61–66 | 6 = {B2, B3} × {SIN BRAZO, BR002PP, BR006PP}, referencia "EJ-AMARI". Fila 61 `600-0103-000103` … fila 66 `600-0103-000154` | ✅ |

> Equivalencias: catálogo **MS** = lista **.MS**; **MB2** = **.B2**; **MB3** = **.B3**. El catálogo dice "BR001/BR002/BR006"; la lista, "BR001PP/BR002PP/BR006PP".

### Cajero
| Catálogo | Fila | Código | Referencia en lista | Conf. |
|---|---|---|---|---|
| DC-660 (MS) | 68 | 600-0101-000013 | DC-660.N1 SIN BRAZO | ✅ (N1 = mecanismo sencillo) |
| DC-660 (MB2) | 69 | 600-0101-000017 | DC-660.B2 SIN BRAZO | ✅ |
| DC-680 (MS) | 70 | 600-0101-000036 | DC-680.N1 SIN BRAZO | ✅ |
| DC-680 (MB2) | 71 | 600-0101-000033 | DC-680.B2 SIN BRAZO | ✅ |
| DC-AMARI (MB2) | 72 | 600-0101-000041 | DC-AMARI.B2 SIN BRAZO | ✅ |
| DC-NOVAISO GIRATORIA | 73 | 600-0101-000023 | DC- NOVAISO GIRATORIA | ✅ |
| DC-ZIBRA NOVAISO GIRATORIA | 74 | 600-0101-000027 | DC- ZIBRA NOVAISO GIRATORIA | ✅ |
| DC-ZIBRA ISO GIRATORIA | 75 | 600-0101-000028 | DC-ZIBRA ISO GIRATORIA | ✅ |
| DC-ISOSCELES GIRATORIA | 76 | 600-0101-000038 | DC- ISOSCELES GIRATORIA | ✅ |

### ISO giratoria secretarial
| Catálogo | Fila | Código | Conf. |
|---|---|---|---|
| NOVAISO GIRATORIA SECRETARIAL | 78 | 600-0103-000110 | ✅ |
| ISOSCELES GIRATORIA SECRETARIAL | 79 | 600-0103-000111 | ✅ |
| ZIBRA NOVAISO GIRATORIA SECRETARIAL | 80 | 600-0103-000114 | ✅ |
| ISOMALLA GIRATORIA SECRETARIAL | 81 | 600-0103-000115 | ✅ |
| ZIBRA ISO GIRATORIA SECRETARIAL | 82 | 600-0103-000116 | ✅ |

### TANDEM: solo en la lista ❌ (no está en el catálogo, sin imagen)
| Fila | Código | Referencia |
|---|---|---|
| 84 | 600-0104-000033 | TANDEM NOVAISO 2 PUESTOS |
| 85 | 600-0104-000031 | TANDEM NOVAISO 3 PUESTOS |
| 86 | 600-0104-000029 | TANDEM NOVAISO 4 PUESTOS |
| 87 | 600-0104-000051 | TANDEM ISOSCELES 2 PUESTOS |
| 88 | 600-0104-000040 | TANDEM ISOSCELES 3 PUESTOS |
| 89 | 600-0104-000044 | TANDEM ISOSCELES 4 PUESTOS |
| 90 | 600-0104-000047 | TANDEM ISOMALLA 2 PUESTOS |
| 91 | 600-0104-000042 | TANDEM ISOMALLA 3 PUESTOS |
| 92 | 600-0104-000053 | TANDEM ISOMALLA 4 PUESTOS |

## Partes
| Catálogo | Fila(s) | Código(s) | Referencia en lista | Conf. |
|---|---|---|---|---|
| R-50 NYLON | 94 | 008-0100-000001 | R-50NY | ✅ |
| DES-100 | 95 | 008-0100-000005 | DES-100 | ✅ |
| R-50 GOMA | 96 | 008-0100-000021 | R-50GOMA(CH) | ✅ |
| BAD-300 | 98 | 008-0101-000051 | BAD300B | ✅ |
| BAD-320 | 99 | 008-0101-000075 | BAD320B | ✅ |
| CN-50(120) | 101 | 008-0102-000003 | CN-50(120) | ✅ |
| CN-50(260) | 102 | 008-0102-000004 | CN-50(260) | ✅ |
| MS | 104 | 008-0103-000001 | MS | ✅ |
| MB2 | 105 | 008-0103-000004 | MB2 | ✅ |
| MB3 | 106 | 008-0103-000005 | MB3 | ✅ |
| PL-MS | 107 | 008-0103-000011 | PL-MS | ✅ |
| *(no está en el catálogo)* | 108 | 008-0103-000015 | PL-REDONDO: "no se vende solo" (va con SEAT-SKIN) | ❌ |
| KIT INT-E-EVO + EXT-E-EVO + PLATINA | 110–112 | 008-0104-000006 + 008-0108-000021 + 008-0104-000025 | INT-E-EVO + PL-E-EVO + EXT-E-EVO (paquete PAQ-E110-112) | ✅ |
| KIT INT-E-TREK + EXT-E-TREK + PLATINA | 113–115 | 008-0104-000009 + 008-0108-000029 + 008-0104-000028 | paquete PAQ-E113-115 | ✅ |
| KIT INT-E-AMARI + EXT-E-AMARI + PLATINA | 116–118 | 008-0104-000011 + 008-0108-000063 + 008-0104-000032 | paquete PAQ-E116-118 | ✅ |
| ESP. PIEL INTEGRAL | 119 | 008-0104-000033 | ESP.PIEL INT. | ✅ |
| ASI. PIEL INTEGRAL | 120 | 008-0104-000034 | ASI.PIEL INT. | ✅ |
| ASI. SEAT SKIN | 121 | 008-0104-000035 | ASI.SKIN-SEAT: "no se vende solo" (con plato redondo) | ✅ |
| EXT-A-5 | 122 | 008-0104-000041 | EXT-A-5 | ✅ |
| EXT-A-6 | 123 | 008-0104-000042 | EXT-A-6 (lista: "TREK Y AMARI"; catálogo: solo TREK) | ⚠️ |
| MO-A-5 | 125 | 008-0105-000005 | MO-A-5 | ✅ |
| MO-A-6 | 126 | 008-0105-000006 | MO-A-6 | ✅ |
| BR001PP | 128 | 008-0106-000003 | BR001PP: "BRAZO FIJO (PAR)" | ✅ |
| BR002PP | 129–130 | 008-0106-000010 + 008-0106-000016 | BR002PP DER + BR002PP IZQ (paquete PAQ-E129-130) | ✅ |
| BR-T | 131 | 008-0106-000017 | BR-T (PAR) | ✅ |
| BR006PP | 132 | 008-0106-000162 | BR006PP NEGRO: par, ajustable en altura, pad fijo | ✅ |
| BR007PP | 133 | 008-0106-000163 | BR007PP NEGRO: par, ajustable en altura, pad ajustable | ✅ |
| DP-460 | 135 | 008-0107-000001 | DP-460 | ✅ |
| TR-100 | 137 | 008-0108-000002 | TR-100 | ✅ |
| TR-200 | 138 | 008-0108-000003 | TR-200 | ✅ |
| TR-210 | 139 | 008-0108-000004 | TR-210 | ✅ |
| TR-GOLOSO | 140 | 008-0108-000008 | TR-GOLOSO | ✅ |
| TELESCOPIO | 142 | 008-0109-000003 | TELESCOPIO | ✅ |
| EXT-E-ISO | 144 | 008-0111-000002 | EXT-E-ISO | ✅ |
| EXT-A-ISO | 145 | 008-0111-000003 | EXT-A-ISO | ✅ |
| MO-E-ISO | 146 | 008-0111-000004 | MO-E-ISO | ✅ |
| MO-A-ISO | 147 | 008-0111-000005 | MO-A-ISO | ✅ |
| ESP-ISO MALLA | 148 | 030-0114-000001 | ESP-ISOMALLA | ✅ |
| EST-ISO (N) CAL 18 | 149 | 008-0111-000400 | EST-ISOSCELES (N) CAL.18 (INST) | ⚠️ probable |
| EST-ISO (N) CAL 16 | 150 | 008-0111-000401 | EST-NOVA (N) CAL.16 (PROD): el nombre dice NOVA, no ISO | ⚠️ validar |
| EST-GIRATORIA | 151 | 008-0111-000408 | EST-GIRATORIA (N) CAL 18 (PROD) | ✅ |
| PL-A-ISO NG / PL-E-ISO NG | 153–154 | 008-0111-000412 + 008-0111-000413 | paquete PAQ-E153-154 | ✅ |
| PL-A-ISO AZ / PL-E-ISO AZ | 155–156 | 008-0111-000414 + 008-0111-000415 | paquete PAQ-E155-156 | ✅ |
| E-NOVA | 157 | 030-0115-000001 | E-NOVA | ⚠️ en la lista va en paquete con A-NOVA (PAQ-E157-158); el catálogo los muestra por separado |
| A-NOVA | 158 | 030-0115-000002 | A-NOVA | ⚠️ ídem |
| E-NOVA ZIBRA (N) | 159 | 030-0115-000101 | E-NOVA/ZIBRA (N) | ✅ |

## Kits para tapizar
| Catálogo | Fila | Código | Referencia en lista | Conf. |
|---|---|---|---|---|
| KIT EVO EJ-260 (MS) | 161 | 008-0113-000011 | KIT EVO EJ-260.N1 | ✅ |
| KIT EVO EJ-260 (MB2) | 162 | 008-0113-000013 | KIT-EVO-EJ-260.B2 | ✅ |
| KIT EVO EJ-260 (MB3) | 163 | 008-0113-000014 | KIT-EVO-EJ-260.B3 | ✅ |
| KIT TREK EJ-280 (MS) | 164 | 008-0113-000021 | KIT-TREK-EJ-280.N1 | ✅ |
| KIT TREK EJ-280 (MB2) | 165 | 008-0113-000023 | KIT-TREK-EJ-280.B2 | ✅ |
| KIT TREK EJ-280 (MB3) | 166 | 008-0113-000024 | KIT-TREK-EJ-280.B3 | ✅ |
| KIT AMARI (MB2) | 167 | 008-0113-000033 | KIT-EJ-AMARI.B2 | ✅ |
| KIT AMARI (MB3) | 168 | 008-0113-000034 | KIT-EJ-AMARI.B3 | ✅ |
| KIT ISOSCELES | 169 | 008-0111-000138 | KIT ISOSCELES | ✅ |

> El catálogo muestra opciones de brazos para los kits; la lista no tiene variantes con brazo ⚠️.

## Solo en la lista (sin catálogo) ❌
| Fila | Código | Referencia | Nota |
|---|---|---|---|
| 171 | 600-0110-000002 | TAP-E-EVO 260/261 | Tapizado paño escocia espalda EVO |
| 172 | 600-0110-000006 | TAP-E-TREK 280-281 | Tapizado espalda TREK |
| 173 | 600-0110-000010 | TAP-E-AMARI | ⚠️ código repetido con TAP-A-5 |
| 174 | 600-0110-000003 | TAP-E-ISO | Tapizado espalda ISOSCELES |
| 175 | 600-0110-000004 | TAP-A-ISO | Tapizado asiento ISOSCELES |
| 176 | 600-0110-000009 | TAP-A-6 | Tapizado asiento 6 (TREK/AMARI) |
| 177 | 600-0110-000010 | TAP-A-5 | ⚠️ código repetido con TAP-E-AMARI |
| 179 | *(sin código)* | PRANNA | Adicional tapizado para EVO, TREK, AMARI, ISO |
| 180 | *(sin código)* | MURANO | Adicional tapizado |
| 181 | *(sin código)* | SILVERTEX | Adicional tapizado (la descripción dice "MURANO") |

## Compatibilidades explícitas en las fuentes (semilla para `ProductCompatibility`)
Solo se registran las que **dicen textualmente** el catálogo o la lista; el resto queda por validar.

| Parte | Sirve para | Fuente |
|---|---|---|
| Kit espaldar EVO, EXT-A-5, MO-A-5, TAP-E-EVO, TAP-A-5 *(por nombre "5")* | EVO EJ-260/261 | Catálogo y lista (TAP-A-5 inferido por el número ⚠️) |
| Kit espaldar TREK, EXT-A-6, TAP-E-TREK | TREK EJ-280/281 | Catálogo y lista |
| MO-A-6 | TREK y AMARI | Catálogo |
| EXT-A-6 | TREK (catálogo); TREK y AMARI (lista) | ⚠️ |
| Kit espaldar AMARI, TAP-E-AMARI | AMARI / DC-AMARI | Catálogo y lista |
| EXT-E-ISO, EXT-A-ISO, MO-E-ISO, MO-A-ISO, TAP-E-ISO, TAP-A-ISO, KIT ISOSCELES | Línea ISOSCELES | Catálogo y lista |
| ESP-ISO MALLA | ISOMALLA | Catálogo |
| E-NOVA, A-NOVA, PL-ISO NG/AZ | Línea NOVAISO | Catálogo |
| E-NOVA ZIBRA (N) | ZIBRA NOVAISO | Catálogo |
| ESP./ASI. PIEL INTEGRAL | DC-SKIN.B2 / EJ-SKIN.B2 *(inferido)* | ⚠️ |
| ASI. SEAT SKIN + PL-REDONDO | DC-SEAT SKIN | Lista |
| CN-50(120) | Sillas con columna secretarial | Catálogo |
| CN-50(260) | Sillas con columna cajero | Catálogo |
| PRANNA, MURANO, SILVERTEX | EVO, TREK, AMARI, ISO | Lista |
