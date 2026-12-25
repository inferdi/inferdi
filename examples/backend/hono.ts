import { randomUUID } from 'node:crypto'
import { Hono, type Env } from 'hono'
import { inferdiHono, type InferdiHonoOptions, type InferdiHonoScopeEnv } from '@inferdi/hono'

import {
  buildRootContainer,
  createRequestScope,
  type RequestContainer
} from '../_shared/container.js'

// The request middleware owns its scopes. Call await root.dispose() on server shutdown.
export const root = buildRootContainer()
type AppEnv = InferdiHonoScopeEnv<RequestContainer>

export const app = new Hono<AppEnv>()

const options = {
  container: root,
  createScope: (parent, c) => createRequestScope(parent, {
    requestId: randomUUID(),
    userId: c.req.header('x-user-id')
  }),
  setupScope: (_scope, c) => {
    c.header('x-request-id', c.var.di.get('request').requestId)
  }
} satisfies InferdiHonoOptions<typeof root, Env, 'di', RequestContainer>
app.use('*', inferdiHono(options))

app.get('/users/:id', async (c) => {
  const users = await c.var.di.getAsync('users')
  const user = await users.profile(c.req.param('id'))
  return c.json(user)
})
