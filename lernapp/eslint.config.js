import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import { defineConfig, globalIgnores } from 'eslint/config'

const rules = { 'no-unused-vars': ['error', { varsIgnorePattern: '^[A-Z_]', argsIgnorePattern: '^_' }] }
export default defineConfig([
  globalIgnores(['dist', 'data']),
  { files: ['{server,shared,scripts,test}/**/*.js', '*.js'], extends: [js.configs.recommended], languageOptions: { ecmaVersion: 'latest', globals: globals.node }, rules },
  { files: ['client/**/*.{js,jsx}'], extends: [js.configs.recommended, reactHooks.configs.flat.recommended], languageOptions: { ecmaVersion: 'latest', globals: globals.browser, parserOptions: { ecmaFeatures: { jsx: true } } }, rules },
])
