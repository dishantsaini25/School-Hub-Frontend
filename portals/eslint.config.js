import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'

const roleFolders = ['admin', 'student', 'teacher', 'parent']

export default defineConfig([
  globalIgnores(['dist/', 'test-results/', 'playwright-report/']),
  js.configs.recommended,
  {
    files: ['e2e/**/*.js'],
    languageOptions: {
      globals: {
        AbortController: 'readonly',
        console: 'readonly',
        document: 'readonly',
        localStorage: 'readonly',
        matchMedia: 'readonly',
        sessionStorage: 'readonly',
        URL: 'readonly',
      },
    },
  },
  {
    files: ['src/**/*.{js,jsx}', 'test/**/*.js'],
    languageOptions: {
      globals: {
        AbortController: 'readonly',
        AbortSignal: 'readonly',
        URL: 'readonly',
      },
    },
  },
  {
    files: ['src/**/*.jsx'],
    extends: [reactHooks.configs.flat.recommended, reactRefresh.configs.vite],
    languageOptions: {
      globals: { document: 'readonly' },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
  {
    files: ['src/shared/**/*.{js,jsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          regex: '(^|/|@)(features|app)(/|$)',
          message: 'Shared modules cannot depend on feature or application modules.',
        }],
      }],
    },
  },
  ...roleFolders.map((role) => ({
    files: [`src/features/${role}/**/*.{js,jsx}`],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          regex: `(?:(?:^|/|@)features/|^(?:\\.\\./)+)(?:${roleFolders.filter((other) => other !== role).join('|')})(?:/|$)`,
          message: 'Use shared modules for code needed by more than one role.',
        }],
      }],
    },
  })),
])
