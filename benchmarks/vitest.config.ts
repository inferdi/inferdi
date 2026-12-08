import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import swc from 'unplugin-swc'

const artifact = process.env.BENCH_INFERDI_ARTIFACT === 'production'
const inferdiEntry = (runtime: string) => artifact
  ? `../packages/inferdi/dist/${runtime}.js`
  : `../packages/inferdi/src/${runtime}.ts`

export default defineConfig({
  /*
   * CRITICAL: vitest 4.x uses oxc by default (not esbuild). We disable both so the swc plugin
   * can transform .ts files with decorator-metadata emission. Otherwise oxc/esbuild would
   * strip the decorators BEFORE swc sees them
   */
  esbuild: false,
  oxc: false,
  plugins: [
    swc.vite({
      jsc: {
        parser: { syntax: 'typescript', decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
        target: 'es2022'
      },
      module: { type: 'es6' }
    })
  ],
  test: {
    root: fileURLToPath(new URL('.', import.meta.url)),
    include: ['src/runner/**/*.test.ts', 'src/precondition/**/*.test.{ts,mjs}'],
    exclude: ['**/node_modules/**', '../**'],
    pool: 'forks',
    isolate: true,
    benchmark: {
      reporters: ['default']
    }
  },
  resolve: {
    alias: {
      '@inferdi/inferdi/production': fileURLToPath(new URL(inferdiEntry('production'), import.meta.url)),
      '@inferdi/inferdi/development': fileURLToPath(new URL(inferdiEntry('development'), import.meta.url))
    }
  }
})
