import {readFile, writeFile} from 'node:fs/promises'

const source = await readFile(new URL('../src/index.ts', import.meta.url), 'utf8')
// JSR npm specifiers cannot express a union of major versions. Bind this
// generated entry to the Hono 5 import in jsr.json.
const peerImport = "import type { Context, Env, MiddlewareHandler } from 'hono'"
if (!source.includes(peerImport)) throw new Error('Missing Hono type import in src/index.ts')

const v5 = source
  .replace(peerImport, peerImport.replace("'hono'", "'hono5'"))
  .replace("import { Hono } from 'hono'", "import { Hono } from 'npm:hono@^5.0.0'")
  .replace("from '@inferdi/hono'", "from 'jsr:@inferdi/hono/v5'")

await writeFile(new URL('../src/v5.ts', import.meta.url), v5)
