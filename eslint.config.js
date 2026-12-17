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
  {
    languageOptions: {
      globals: globals.node,
    },
  },
);
