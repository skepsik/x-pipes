import { createConfig } from '@skepsik/eslint-config';
import globals from 'globals';

export default createConfig(
  {
    rootDir: import.meta.dirname,
    typescript: {
      projectService: {
        typeChecked: true,
      },
      rules: {
        '@typescript-eslint/no-misused-promises': [
          'error',
          { checksSpreads: false },
        ],
      },
    },
  },
  // Отдельный проект tsc с собственными зависимостями и отрицательными примерами.
  { ignores: ['tests/schema-api/**/*.ts', 'tests/package-api/*.ts'] },
  {
    languageOptions: {
      globals: globals.node,
    },
  },
);
