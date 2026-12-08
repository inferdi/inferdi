import {defineConfig} from 'tsup'

export default defineConfig({
  entry: {index: 'src/index.ts', scopes: 'src/scopes.ts'},
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  splitting: false,
  treeshake: false,
  target: 'node16',
  external: ['react', '@inferdi/inferdi', '@inferdi/react'],
  esbuildPlugins: [{
    name: 'inferdi-react-self-reference',
    setup(build) {
      // JSR uses the relative source entry. Resolve the same entry through npm's export map.
      build.onResolve({filter: /^\.\/index\.ts$/}, ({importer}) =>
        importer.endsWith('/src/scopes.ts')
          ? {path: '@inferdi/react', external: true}
          : undefined
      )
    }
  }],
  outExtension({format}) {
    return {js: format === 'cjs' ? '.cjs' : '.js'}
  }
})
