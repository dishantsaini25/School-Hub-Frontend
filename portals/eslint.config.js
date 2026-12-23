import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'

export default defineConfig([
  globalIgnores(['dist/']),
  js.configs.recommended,
  {
    files: ['src/**/*.jsx'],
    extends: [reactHooks.configs.flat.recommended, reactRefresh.configs.vite],
    languageOptions: {
      globals: { document: 'readonly' },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
])
