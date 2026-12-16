# Fuentes de la web del cliente

- **Figtree** (variable, pesos 400 a 700) y **Poppins** (600 y 700), solo el subconjunto latino, que
  trae las tildes y la ñ.
- Vienen de Google Fonts y se sirven desde la propia web con `next/font/local` (`../layout.tsx`):
  ninguna solicitud sale a Google y la CSP sigue con `font-src 'self'`.
- Las dos tienen la licencia SIL Open Font License 1.1, que permite incluirlas en la aplicación.
