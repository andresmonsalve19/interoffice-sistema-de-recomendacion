# 07 · Checklist de cuentas y requisitos

> Qué hay que contratar, crear o pedir, quién lo hace y para qué fase. Marca cada ítem al completarlo.
> **U** = usuario (Jaime) · **I** = Interoffice · **D** = desarrollo (agentes).

## Antes de la fase 1 (fundaciones)
| ✓ | Ítem | Resp. | Notas |
|---|---|---|---|
| [ ] | Repo **privado** en GitHub (personal u organización) | U | Activar secret scanning + push protection y Dependabot |
| [ ] | Decidir el alcance del MVP frente al **SLA de 20 días** ([context/12 B7](../context/12-pendientes-y-preguntas.md)) | U | — |
| [ ] | **Clave de IA** de desarrollo con **límite de gasto** en el proveedor | U | OpenAI, Anthropic o Google; empezar con una |
| [ ] | Docker Desktop, Node LTS y pnpm en la máquina de desarrollo | U | — |

## Antes de la fase 3 (correo y OTP)
| ✓ | Ítem | Resp. | Notas |
|---|---|---|---|
| [ ] | **Dominio provisional** comprado | U | Puede ser en Cloudflare Registrar |
| [ ] | Cuenta **Cloudflare**, con el dominio agregado | U | Plan Free |
| [ ] | Cuenta **Resend** o **Brevo** + dominio verificado (SPF, DKIM, DMARC) | U | Remitente sugerido: `cotizaciones@<dominio>` |
| [ ] | Sitio **Turnstile** creado | U | Claves en `.env`; el widget con los hosts de la web **y** del panel |
| [ ] | Texto de **Habeas Data** y política de privacidad | I | Se usa un borrador hasta tenerlo |

## Antes de la fase 8 (producción)
| ✓ | Ítem | Resp. | Notas |
|---|---|---|---|
| [ ] | **Hostinger VPS KVM 2** contratado | U | Ver [05](05-guia-despliegue-hostinger.md) |
| [ ] | Llave SSH `ed25519` personal + llave de despliegue dedicada | U | — |
| [ ] | **Cloudflare Access** (Zero Trust Free) para el admin | U | Lista de correos autorizados |
| [ ] | Almacenamiento de backups: **Backblaze B2** o **Cloudflare R2** | U | Bucket privado + llave de aplicación |
| [ ] | **Sentry** (opcional) | U | Plan gratis |
| [ ] | **Cuenta del admin** (nombre y correo) | U | Un solo rol con acceso completo (decidido); se crea por consola ([05 §7](05-guia-despliegue-hostinger.md)) |
| [ ] | Correos que reciben la **copia de las cotizaciones** | I | ¿comercial@ y natali_abello@? |
| [ ] | **Validez y texto legal** de la cotización | I | [context/12 B3](../context/12-pendientes-y-preguntas.md) |
| [ ] | **Tope mensual** de gasto en IA | U/I | [context/12 B1](../context/12-pendientes-y-preguntas.md) |

## Antes de la fase 9 (entrega)
| ✓ | Ítem | Resp. | Notas |
|---|---|---|---|
| [ ] | Excel **reales**: clientes (con NIT o cédula y correo), listas 1 y 2, stock | I | Con las plantillas del admin o el formato actual |
| [ ] | Respuestas a los pendientes de catálogo (pesos, medidas, compatibilidades, duplicados) | I | [context/12 A](../context/12-pendientes-y-preguntas.md) |
| [ ] | Fotos en alta resolución (opcional) | I | — |
| [ ] | Acceso al DNS de **interoffice.com.co** | I | Para `asesor.interoffice.com.co` |

## Costos mensuales estimados (verificar)
| Concepto | Estimado |
|---|---|
| VPS Hostinger KVM 2 | ≈ US$9 (promo) / US$15 (renovación) |
| Dominio | ≈ US$1/mes prorrateado |
| Cloudflare, Turnstile, Access, Sentry y GitHub | US$0 en los planes gratis |
| Correo transaccional | US$0 en el plan gratis al inicio |
| Backups (B2 o R2) | < US$1 |
| **IA** | **Variable**: se mide en el piloto. Se controla con un tope desde el admin |
