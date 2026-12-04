import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import vue from 'eslint-plugin-vue'
import globals from 'globals'

/**
 * 只做「找出问题」，不做代码格式化（格式化交给编辑器）。
 * 因此不使用 stylistic 规则，避免与业务无关的大面积 diff。
 *
 * 约定：
 * - 错误（error）必须修掉，会成为提交门禁；
 * - 警告（warning）允许存在，用来提示历史遗留（例如显式 any）。
 */
export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '**/*.tsbuildinfo',
      'server/prisma/migrations/**',
      'scripts/**',
      '*.mjs',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...vue.configs['flat/recommended'],

  // 共性规则：全仓生效
  {
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      // 中文排版（报表、界面文案）会使用全角空格对齐，属于有意为之
      'no-irregular-whitespace': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-empty-object-type': 'warn',
      '@typescript-eslint/no-require-imports': 'off',
    },
  },

  // 后端与共享内核
  {
    files: ['server/src/**/*.ts', 'packages/shared/src/**/*.ts', 'server/test/**/*.ts'],
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
    },
  },

  // 前端
  {
    files: ['design-preview/src/**/*.js', 'design-preview/src/**/*.vue'],
    languageOptions: {
      globals: { ...globals.browser },
      parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
    },
    rules: {
      'vue/max-attributes-per-line': 'off',
      'vue/singleline-html-element-content-newline': 'off',
      'vue/html-self-closing': 'off',
      'vue/html-indent': 'off',
      'vue/html-closing-bracket-newline': 'off',
      'vue/html-closing-bracket-spacing': 'off',
      'vue/attributes-order': 'off',
      'vue/first-attribute-linebreak': 'off',
      'vue/multiline-html-element-content-newline': 'off',
      'vue/no-v-html': 'warn',
      // 项目统一写紧凑插值（{{x}}），这条纯风格规则不开
      'vue/mustache-interpolation-spacing': 'off',
    },
  },

  // <script setup> 里的变量与组件由模板引用，JS 系规则识别不到，故在 .vue 内关闭
  {
    files: ['design-preview/src/**/*.vue'],
    rules: {
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
    },
  },

  // 构建配置运行在 Node 环境
  {
    files: ['design-preview/vite.config.js'],
    languageOptions: { globals: { ...globals.node } },
  },

  // 外部因子数据表：体积大、字段固定，不做未使用检查
  {
    files: ['design-preview/src/data/**/*.js'],
    rules: { 'no-unused-vars': 'off' },
  },
]