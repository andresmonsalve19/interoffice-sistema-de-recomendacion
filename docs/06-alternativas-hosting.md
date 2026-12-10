# 06 · Alternativas de hosting más baratas

> El usuario pidió: "si consideras algún otro sistema donde desplegar el proyecto completo con base de datos y todo que sea barato me dices y lo miramos".
> **Decisión vigente: Hostinger VPS KVM 2.** Este documento es solo para comparar. Los precios vienen de búsquedas de **dic. 2026**, varias fuentes no coinciden y **deben verificarse** en la página oficial antes de decidir. No incluyen IVA ni impuestos colombianos.

## Qué necesita el proyecto
4 servicios Node (web, admin, api, worker) + PostgreSQL con **pgvector** + almacenamiento de imágenes + correo. Carga baja (20–30 conversaciones al día). Lo que más pesa en el costo mensual es **la IA, no el hosting**.

## Comparativa
| Opción | Qué es | Precio de referencia | Ventajas | Desventajas |
|---|---|---|---|---|
| **Hostinger VPS KVM 2** *(elegido)* | VPS 2 vCPU / 8 GB / 100 GB NVMe | ≈ US$8,99/mes (promo 24 meses), renueva ≈ US$14,99 | Todo en un servidor, RAM de sobra, Docker, soporte en español | Tú administras el servidor (parches, backups) |
| **Hetzner Cloud** (CX23 / CPX22) | VPS en Alemania, Finlandia, EE. UU. o Singapur | CX22 (descontinuado) ≈ €4–5; su reemplazo CX23 ≈ **€5,5–6/mes**; CPX22 ≈ €6,49/mes | Muy barato y buen rendimiento | Mayor latencia desde Colombia (los DC de EE. UU. son los más cercanos); menos RAM por el mismo precio; soporte en inglés; tú administras |
| **Railway** | PaaS por uso | Hobby: **US$5/mes con US$5 de uso incluido**; Pro US$20/mes | Despliegue desde GitHub sin administrar servidores; Postgres con un clic | Con 4 servicios + Postgres encendidos 24/7 es fácil pasar de US$5 y el costo es variable; verificar soporte de pgvector y límites |
| **Render** | PaaS | Web service Starter **US$7/mes** por servicio; Postgres básico ≈ US$6–7/mes (cifras en conflicto) | Simple, desde GitHub, TLS incluido | 4 servicios × US$7 + BD ≈ **US$35/mes o más**; resulta más caro que un VPS |
| **Neon** (solo base de datos) | Postgres serverless con pgvector | Free: 0,5–1 GB por proyecto, cómputo limitado; Launch: pago por uso (≈ US$0,106 por CU-hora + US$0,35 por GB-mes) | BD gestionada con backups y branching | Solo es la BD: se combina con otro hosting para las apps |
| **Supabase** (BD + almacenamiento) | Postgres gestionado + almacenamiento | Plan Free con pausas por inactividad; Pro de pago (verificar) | pgvector y almacenamiento de imágenes incluidos | Solo BD y almacenamiento; el plan Free no sirve para producción |

## Recomendación
1. **Mantener Hostinger KVM 2.** Por ≈ US$9–15 al mes corre todo con margen (8 GB de RAM para Next ×2, Nest, worker, Postgres y Uptime Kuma), con latencia razonable y sin costos variables.
2. **Si se quiere bajar costo:** Hetzner CX23 o CPX22 (≈ €6/mes) con la **misma** arquitectura Docker. La guía [05](05-guia-despliegue-hostinger.md) aplica casi igual, pero la latencia es mayor y la RAM es más justa (4 GB).
3. **Si no se quiere administrar un servidor:** Railway (todo en uno) o Render + Neon. El costo es variable y probablemente mayor que el VPS con 4 servicios.

Como la arquitectura es **Docker Compose estándar**, migrar entre VPS (Hostinger ↔ Hetzner) es copiar `.env`, restaurar el backup y apuntar el DNS.

## Fuentes
- Hetzner: https://www.hetzner.com/cloud/cost-optimized · https://betterstack.com/community/guides/web-servers/hetzner-cloud-review/ · https://www.whtop.com/plans/hetzner.com/144095 · https://vpsbenchmarks.com/hosters/hetzner/plans/cx22
- Railway: https://docs.railway.com/pricing/plans · https://railway.com/pricing
- Render: https://render.com/pricing · https://render.com/articles/managed-postgresql-pricing-2026
- Neon: https://neon.com/pricing · https://neon.com/faqs/free-plan-limits-and-quotas · https://neon.com/blog/new-usage-based-pricing
- Hostinger: https://www.hostinger.com/pricing/vps-hosting/1
