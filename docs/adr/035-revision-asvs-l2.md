# ADR-035: Revisión ASVS L2: contraseña al enrolar, Pwned Passwords y sesiones abiertas

- **Estado:** Propuesta
- **Fecha:** 2026-12-14
- **Relacionado:** [docs/09](../09-checklist-asvs-l2.md), [docs/03 §41](../03-seguridad.md), [ADR-006](006-autenticacion-del-admin.md), [ADR-007](007-autorizacion-del-admin.md), [ADR-010](010-identificacion-del-cliente.md), [context/12 B78](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 8.6 revisó el sistema contra los requisitos L1 y L2 de OWASP ASVS 5.0.0 (checklist en docs/09). Casi todo ya se cumplía. Tres huecos del admin pedían una decisión de diseño, no solo un ajuste:

- **La contraseña de la consola se quedaba.** La consola genera una contraseña al azar y la muestra una vez (ADR-006, punto 7). La persona la usaba para siempre, aunque hubiera pasado por un chat o por el historial de la terminal. ASVS pide que los secretos iniciales sean temporales.
- **Las contraseñas nuevas no se revisaban contra filtraciones** ni contra las palabras obvias del negocio (la empresa, la ciudad, el panel).
- **La persona no veía sus sesiones.** Podía cerrar todas («Cerrar la sesión en todos los equipos»), pero no saber cuáles estaban abiertas ni cerrar una sola. El admin tampoco podía cerrar sesiones por consola sin tocar la cuenta.

## Decisión

1. **Contraseña propia en el primer ingreso.** `POST auth/totp/activar` pide `nueva` junto con el código de la app. Se revisa con las reglas del punto 2, se calcula su hash antes de reservar el intento y se guarda en la misma sentencia que activa el TOTP. La contraseña de la consola deja de servir. Un rechazo de la contraseña no cuenta como fallo del segundo factor.
   - Como esa revisión gasta dos Argon2 y una consulta a Pwned Passwords sin contar como fallo, tiene su propio tope: 10 por cuenta cada 15 min (`admin-contrasena-nueva`). El tope se consume antes de calcular nada.
   - El formulario de enrolar lleva el correo como `username` oculto, para que el gestor de contraseñas guarde la nueva en la cuenta correcta.
2. **Revisión de la contraseña nueva** (`auth-admin/contrasena-segura.ts`), en Mi cuenta y al activar:
   - Las **palabras del contexto** (la empresa, la ciudad, el negocio, el panel y el nombre y el correo de la persona) se quitan antes de contar el mínimo de 12. Se comparan sin tildes, en minúscula y con las sustituciones típicas. Una frase larga que las contenga sí pasa.
   - **Pwned Passwords** por k-anonimato: solo sale el prefijo de 5 caracteres del SHA-1, con `Add-Padding`, sin seguir redirecciones, con 5 s de tope y leyendo como máximo 256 KiB mientras llega la respuesta.
   - Si Pwned Passwords no responde, **falla cerrado** con 503: no se cambia la contraseña ni se activa el TOTP.
3. **Sesiones abiertas en Mi cuenta.** `GET cuenta/sesiones` lista las sesiones vivas de la persona (hasta 50, la más reciente primero) con el navegador, la IP, el ingreso, el último uso y el vencimiento.
   - **Las pendientes también aparecen**, marcadas «Sin el código de la app»: son ingresos que pasaron la contraseña y no el segundo factor. Si la persona no las reconoce, alguien tiene su contraseña.
   - El ingreso se conserva cuando la sesión rota por reautenticación (la fila nueva copia `createdAt` de la vieja).
   - `POST cuenta/sesiones/:id/cerrar` cierra cualquiera menos la actual (la actual sale con «Salir»), solo si es de la persona y con reautenticación. Se audita como `admin.sesion_cerrada`.
4. **Cierre por consola.** `admin cerrar-sesiones --correo <c>` cierra las sesiones de una cuenta. `admin cerrar-sesiones --todas --confirmar` cierra las del panel y las de todos los clientes; sin `--confirmar` no hace nada. No toca contraseñas ni TOTP.

## Alternativas consideradas

- **Pwned Passwords que falla abierto.** Si el servicio no responde, se acepta la contraseña sin revisarla. Es más cómodo, pero quien controle la red de salida del VPS podría saltarse la revisión. Se prefirió fallar cerrado: cambiar la contraseña puede esperar unos minutos.
- **Una lista local de contraseñas comunes.** No depende de la red, pero se queda vieja y no cubre las filtraciones nuevas. Sumarla además de Pwned Passwords no compensa la pieza extra con tan pocos admins.
- **Tope de sesiones simultáneas.** Cerraría la más vieja al abrir una nueva. Con pocos admins, que se ven y cierran sus sesiones en Mi cuenta, se prefirió no poner tope (docs/09 7.1.2).
- **Ocultar las sesiones pendientes.** La lista quedaría más limpia, pero escondería justo la señal de una contraseña robada.
- **Pedir el cambio de contraseña en un paso aparte**, después de activar el TOTP. Sería otra pantalla y otra sesión a medias: si la persona cierra la pestaña entre los dos pasos, la contraseña de la consola se queda.

## Consecuencias

- **El VPS necesita salida a `api.pwnedpasswords.com`.** Sin ella, nadie puede cambiar su contraseña ni enrolar el TOTP (B78).
- **Un tercero ve el prefijo del hash.** Con el relleno y 5 caracteres de SHA-1, no puede saber la contraseña; sí sabe que alguien desde la IP del VPS cambió una contraseña a esa hora.
- **La contraseña de la consola sirve solo para el primer ingreso.** Si la persona no entra en 24 h, hay que restablecer la cuenta.
- **«Cerrar la sesión en todos los equipos» no pide reautenticación.** Solo cierra sesiones de la propia persona, incluida la actual; se acepta (docs/09 7.5.2).
- **No hay tope de sesiones.** Una contraseña y un TOTP robados pueden abrir muchas; se ven en la lista y se cierran desde ahí o desde la consola.

## Fuentes

- OWASP ASVS 5.0.0: https://github.com/OWASP/ASVS/tree/v5.0.0/5.0/en
- API de rangos de Pwned Passwords: https://haveibeenpwned.com/API/v3 (sección Pwned Passwords)
