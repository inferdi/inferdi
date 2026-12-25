import { Elysia } from 'elysia'
import { inferdiElysia } from '@inferdi/elysia2'

import { buildRootContainer, createRequestScope } from '../_shared/container.js'

const root = buildRootContainer()

// Requires Elysia ^2.0.0-rc.7. The plugin disposes request scopes through Elysia's defer hook.
// Call await root.dispose() from the server shutdown hook.
export const app = new Elysia()
  .use(inferdiElysia({
    container: root,
    createScope: (parent, { request }) =>
      createRequestScope(parent, {
        requestId: crypto.randomUUID(),
        userId: request.headers.get('x-user-id') ?? undefined
      })
  }))
  .get('/users/:id', async ({ params, di }) => {
    const users = await di.scope.getAsync('users')
    return users.profile(params.id)
  })
