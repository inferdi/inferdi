import { Elysia } from 'elysia'
import { inferdiElysia, type InferdiElysiaOptions } from '@inferdi/elysia'

import {
  buildRootContainer,
  createRequestScope,
  type RequestContainer
} from '../_shared/container.js'

const root = buildRootContainer()

const options = {
  container: root,
  createScope: (parent, { request }) =>
    createRequestScope(parent, {
      requestId: crypto.randomUUID(),
      userId: request.headers.get('x-user-id') ?? undefined
    })
} satisfies InferdiElysiaOptions<typeof root, 'di', RequestContainer>

export const app = new Elysia()
  .use(inferdiElysia(options))
  .get('/users/:id', async ({ params, di }) => {
    const users = await di.getAsync('users')
    return users.profile(params.id)
  })
