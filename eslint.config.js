// Configuración única de ESLint (flat config) para todo el monorepo.
import js from '@eslint/js';
import nextPlugin from '@next/eslint-plugin-next';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const appsNext = ['apps/web/**/*.{ts,tsx}', 'apps/admin/**/*.{ts,tsx}'];

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.next/**',
      '**/.turbo/**',
      '**/coverage/**',
      '**/src/generated/**',
      '**/next-env.d.ts',
      'assets/**',
      'context/**',
      '.claude/**',
      '.agents/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: {
        projectService: {
          allowDefaultProject: [
            '*.js',
            '*.mjs',
            'scripts/*/*.mjs',
            'apps/*/*.{js,mjs,ts}',
            'packages/*/*.{js,mjs,ts}',
          ],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // Promesas sin manejar = errores silenciosos en producción.
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      eqeqeq: ['error', 'always'],
      'no-console': ['warn', { allow: ['warn', 'error', 'info'] }],
    },
  },
  {
    // Apps Next.js (cliente y admin): reglas de Next, Core Web Vitals y hooks de React.
    files: appsNext,
    ...nextPlugin.configs['core-web-vitals'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: appsNext,
    // Solo aplica al router pages/ (no se usa: ambas apps usan App Router).
    rules: { '@next/next/no-html-link-for-pages': 'off' },
  },
  { files: appsNext, ...reactHooks.configs.flat['recommended-latest'] },
  {
    // Archivos JS de configuración: sin reglas que requieran tipos.
    files: ['**/*.js', '**/*.mjs'],
    ...tseslint.configs.disableTypeChecked,
  },
);
