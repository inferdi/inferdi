import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'

// Use the workspace's pinned bundler, like the React package checks.
const {buildSync} = createRequire(new URL('../packages/react/package.json', import.meta.url))('esbuild')
for (const name of ['elysia', 'elysia2', 'express', 'fastify', 'hono', 'koa', 'react', 'react/scopes']) {
  const react = name.startsWith('react')
  for (const helper of react ? [false] : [false, true]) {
    const entry = helper ? '{skipInferdiDispose}' : '*'
    const result = buildSync({
      stdin: {
        contents: `export ${entry} from '${name === 'react/scopes' ? './dist/scopes.js' : '@inferdi/' + name}'`,
        resolveDir: fileURLToPath(new URL(`../packages/${name.split('/')[0]}`, import.meta.url))
      },
      bundle: true,
      platform: 'node',
      external: ['elysia', 'react', ...(name === 'react/scopes' ? ['@inferdi/react'] : [])],
      format: 'esm',
      target: 'es2022',
      minify: true,
      metafile: true,
      write: false
    })
    const [file] = result.outputFiles
    console.log(name, helper ? 'skip' : 'all', file.contents.length, gzipSync(file.contents).length)
    assert.ok(Object.keys(result.metafile.inputs).every(path => !path.includes('inferdi/dist/')))
    if (helper) assert.doesNotMatch(file.text, /onResponse|afterResponse|contentType|disposeScope/)
  }
}
