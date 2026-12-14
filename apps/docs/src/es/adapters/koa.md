# Adaptador de Koa

[`@inferdi/koa`](https://github.com/inferdi/inferdi/tree/main/packages/koa) es middleware de Koa v3. Crea un scope de petición, lo expone como `ctx.state.di` y lo libera después de que la respuesta de Node finaliza o se cierra.

## Instalación

```bash
pnpm add @inferdi/inferdi @inferdi/koa koa@^3
pnpm add -D @types/koa@^3
```

```ts
import Koa from 'koa'
import { randomUUID } from 'node:crypto'
import { Container } from '@inferdi/inferdi'
import { inferdiKoa } from '@inferdi/koa'
```

## Scope de petición

```ts
type RequestContext = {
  requestId: string
  userId?: string | undefined
  ip: string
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
const openRequestScope = (request: RequestContext) =>
  root.createScope({ request })

const app = new Koa().use(inferdiKoa({
  container: root,
  createScope: (_root, ctx) => openRequestScope({
    requestId: randomUUID(),
    userId: ctx.get('x-user-id') || undefined,
    ip: ctx.ip
  })
}))

app.use(async (ctx) => {
  const id = ctx.path.split('/').pop() ?? ''
  ctx.body = await ctx.state.di.get('users').profile(id)
})
```

## Clave de state personalizada

Usa `requestScope` si un middleware anterior ya usa `di`. Ambos valores conservan su tipo en el handler.

```ts
const app = new Koa<{di: string}>()
  .use(async (ctx, next) => {
    ctx.state.di = 'upstream'
    await next()
  })
  .use(inferdiKoa({
    container: root,
    key: 'requestScope',
    createScope: (_root, ctx) => openRequestScope({
      requestId: randomUUID(),
      userId: ctx.get('x-user-id') || undefined,
      ip: ctx.ip
    })
  }))
  .use(async (ctx) => {
    ctx.body = {
      source: ctx.state.di.toUpperCase(),
      user: await ctx.state.requestScope.get('users').profile('42')
    }
  })
```

El adaptador comprueba la clave elegida antes de crear el scope y antes de exponerlo. Acepta `undefined` o un valor con un método `dispose()` invocable. Cualquier otro valor se conserva y genera un error que identifica la clave. Si la fábrica ya creó el scope, el adaptador lo libera mediante el flujo de fallo de exposición antes de informar de la colisión. Para esa limpieza, usa el argumento `scope` de `disposeScope`. El contexto sigue teniendo el valor anterior.

## Opciones

| Opción           | Por defecto             | Descripción                                                 |
|------------------|-------------------------|-------------------------------------------------------------|
| `container`      | requerido               | Contenedor raíz. Este middleware nunca lo libera.           |
| `key`            | `'di'`                  | Clave del state de Koa.                                     |
| `createScope`    | `root.createScope()`    | Creación personalizada del scope de petición.               |
| `setupScope`     | ninguno                 | Ejecuta inicialización adicional después de crear el scope. |
| `disposeScope`   | `scope.dispose()`       | Liberación personalizada.                                   |
| `autoDispose`    | `true`                  | `false` o un predicado `false` transfiere la propiedad.     |
| `onDisposeError` | `ctx.app.emit('error')` | Sumidero de fallos de limpieza.                             |

`setupScope` puede leer el scope nuevo en `ctx.state[key]`. Los demás campos de estado y las extensiones del contexto conservan sus tipos.

## Streaming

Los cuerpos de stream normales de Koa no necesitan un skip. El adaptador espera al `finish` o `close`.

Usa `skipInferdiDispose(ctx)` solo cuando el código de la aplicación mantiene el scope intencionadamente más allá del límite de la respuesta HTTP, como en el trabajo en segundo plano:

```ts
import { skipInferdiDispose } from '@inferdi/koa'

app.use(async (ctx) => {
  skipInferdiDispose(ctx)
  const scope = ctx.state.di

  queue.add(async () => {
    try {
      await scope.get('jobs').run()
    } finally {
      await scope.dispose()
    }
  })

  ctx.body = { status: 'queued' }
})
```

Un error posterior que el adaptador observe anula el skip si está activa la liberación automática. Con `autoDispose: false`, la aplicación es propietaria del scope tras la entrega.

Una llamada a `skipInferdiDispose(ctx)` se aplica a todas las instancias del middleware InferDI de esa petición, incluidas las que usan distintas claves de estado. La aplicación debe liberar cada scope retenido.

Los hooks de limpieza que comparten una clave se ejecutan en serie. Cada hook ve su propio scope hasta que termina y luego se restaura el valor anterior. Con claves dinámicas, comprueba que el scope exista antes de resolver servicios.

Los hooks síncronos de limpieza se ejecutan en el evento de respuesta. El valor anterior se restaura de inmediato salvo que un hook devuelva una Promise.
