# Adaptador de Hono

[`@inferdi/hono`](https://github.com/inferdi/inferdi/tree/main/packages/hono) es middleware de Hono v4. Crea un scope de petición por cada invocación del middleware, lo expone a través de las variables de contexto de Hono y lo libera después de que el pipeline acotado de la ruta se completa.

## Instalación

```bash
pnpm add @inferdi/inferdi @inferdi/hono hono@^4
```

```ts
import { randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import { Container } from '@inferdi/inferdi'
import { inferdiHono, type InferdiHonoScopeEnv } from '@inferdi/hono'
```

## Scope de petición

```ts
type RequestContext = {
  requestId: string
  userId?: string | undefined
}

class Users {
  constructor(readonly request: RequestContext) {}

  profile(id: string) {
    return { id, userId: this.request.userId }
  }
}

const root = new Container()
  .declareScopeInputs<{ request: RequestContext }>()
  .registerClass('users', Users, ['request'], 'scoped')
const openRequestScope = (requestId: string, userId?: string) =>
  root.createScope({ request: { requestId, userId } })
type RequestScope = ReturnType<typeof openRequestScope>
type AppEnv = InferdiHonoScopeEnv<RequestScope>

const app = new Hono<AppEnv>()

app.use('*', inferdiHono({
  container: root,
  createScope: (_root, c) => openRequestScope(
    randomUUID(),
    c.req.header('x-user-id')
  )
}))

app.get('/users/:id', async (c) => {
  return c.json(await c.var.di.get('users').profile(c.req.param('id')))
})
```

`c.get('di')` es equivalente a `c.var.di`.

## Clave personalizada

Usa `requestScope` si un middleware anterior ya usa `di`. Ambos valores conservan su tipo en el handler.

```ts
type AppEnv =
  & {Variables: {di: string}}
  & InferdiHonoScopeEnv<RequestScope, 'requestScope'>

const app = new Hono<AppEnv>()
  .use(async (c, next) => {
    c.set('di', 'upstream')
    await next()
  })
  .use(inferdiHono({
    container: root,
    key: 'requestScope',
    createScope: (_root, c) => openRequestScope(
      randomUUID(),
      c.req.header('x-user-id')
    )
  }))
  .get('/users/:id', async (c) => c.json({
    source: c.var.di.toUpperCase(),
    user: await c.var.requestScope.get('users').profile(c.req.param('id'))
  }))
```

El adaptador comprueba la clave elegida antes de crear el scope y antes de exponerlo. Acepta `undefined` o un valor con un método `dispose()` invocable. Cualquier otro valor se conserva y genera un error que identifica la clave. Si la fábrica ya creó el scope, el adaptador lo libera mediante el flujo de fallo de exposición antes de informar de la colisión. Para esa limpieza, usa el argumento `scope` de `disposeScope`. El contexto sigue teniendo el valor anterior.

El adaptador no aumenta globalmente el `ContextVariableMap` de Hono, por lo que la ausencia del middleware sigue siendo visible para TypeScript.

## Opciones

| Opción           | Por defecto          | Descripción                                                 |
|------------------|----------------------|-------------------------------------------------------------|
| `container`      | requerido            | Contenedor raíz. Este middleware nunca lo libera.           |
| `key`            | `'di'`               | Clave de la variable de contexto.                           |
| `createScope`    | `root.createScope()` | Creación personalizada del scope de petición.               |
| `setupScope`     | ninguno              | Ejecuta inicialización adicional después de crear el scope. |
| `disposeScope`   | `scope.dispose()`    | Liberación personalizada.                                   |
| `autoDispose`    | `true`               | `false` o un predicado `false` transfiere la propiedad.     |
| `onDisposeError` | `console.error`      | Sumidero de fallos de limpieza.                             |

`InferdiHonoOptions<typeof root>` usa por defecto el `Env` de Hono y la clave `di`. En `createScope`, el contexto conserva las variables previas. En `setupScope`, `c.var[key]` ya contiene el nuevo scope. Elige otra clave si el entorno anterior de Hono declara un tipo incompatible.

## Streaming

Los helpers de streaming de Hono pueden devolver una `Response` antes de que el callback del stream termine. Llama a `skipInferdiDispose(c)` y libera el scope desde el ciclo de vida del stream.

```ts
import { stream } from 'hono/streaming'
import { skipInferdiDispose } from '@inferdi/hono'

app.get('/events', (c) => {
  skipInferdiDispose(c)

  const scope = c.var.di
  const events = scope.get('events')

  return stream(c, async (s) => {
    try {
      for await (const event of events.subscribe()) {
        await s.write(`data: ${JSON.stringify(event)}\n\n`)
      }
    } finally {
      await scope.dispose()
    }
  })
})
```

Un error de ruta que observe el adaptador anula el skip. `autoDispose` sigue vigente. Un skip se aplica a todas las instancias del middleware InferDI en un mismo contexto Hono. Libera cada scope retenido en el punto donde termine el trabajo.

Una sola clave literal garantiza el scope. Con claves dinámicas, comprueba que el scope exista. En Node.js 16.9 o posterior, el host debe ofrecer las API de Fetch. Si usas `@hono/node-server`, aplica también los requisitos de Node.js de ese paquete.
