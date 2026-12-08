// #region request-scope
import { Container } from '@inferdi/inferdi'
import { inferdiElysia } from '@inferdi/elysia2'
import { Elysia, t } from 'elysia'

class Orders {
  constructor(private readonly request: { userId: string }) {}

  create(quantity: number) {
    return { userId: this.request.userId, quantity }
  }
}

const root = new Container()
  .declareScopeInputs<{ request: { userId: string } }>()
  .registerClass('orders', Orders, ['request'], 'scoped')

export const app = new Elysia()
  .use(inferdiElysia({
    container: root,
    createScope: (parent, context) => {
      const userId = context.request.headers.get('x-user-id')
      if (userId === null) throw new Error('Missing x-user-id')
      return parent.createScope({ request: { userId } })
    },
    setupScope: (scope) => {
      scope.get('orders')
    }
  }))
  .post('/orders', {
    headers: t.Object({ 'x-user-id': t.String({ minLength: 1 }) }),
    body: t.Object({ quantity: t.Integer({ minimum: 1 }) })
  }, ({ di, body }) => di.scope.get('orders').create(body.quantity))
// #endregion request-scope

// #region root-only
// Import Elysia, Container and inferdiElysia as in the request-scope example.
const serviceRoot = new Container().registerValue('health', { status: 'ok' })

export const rootOnlyApp = new Elysia()
  .use(inferdiElysia({ container: serviceRoot, scopePerRequest: false }))
  .get('/health', ({ di }) => di.scope.get('health'))
// #endregion root-only

// #region custom-key
export const customKeyApp = new Elysia()
  .use(inferdiElysia({
    container: serviceRoot,
    scopePerRequest: false,
    key: 'appDI'
  }))
  .get('/health', ({ appDI }) => appDI.scope.get('health'))
// #endregion custom-key
