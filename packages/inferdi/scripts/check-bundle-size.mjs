import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'

const GZIP_TARGET = 3325
const result = await build({
  entryPoints: [fileURLToPath(new URL('../src/production.ts', import.meta.url))],
  bundle: true,
  format: 'esm',
  legalComments: 'none',
  logLevel: 'silent',
  minify: true,
  platform: 'node',
  sourcemap: false,
  target: 'node16',
  treeShaking: true,
  write: false
})
const output = result.outputFiles[0]

if (output === undefined) {
  throw new Error('Core bundle build produced no JavaScript output')
}

const minifiedBytes = output.contents.byteLength
const gzipBytes = gzipSync(output.contents, {level: 9}).byteLength

console.log(
  `Production bundle: ${minifiedBytes} B minified, ${gzipBytes} B gzip ` +
  `(target: ${GZIP_TARGET} B)`
)

if (gzipBytes > GZIP_TARGET) {
  console.warn(`Production bundle exceeds the gzip target by ${gzipBytes - GZIP_TARGET} B`)
}
