# Adaptador de Elysia

[`@inferdi/elysia`](https://github.com/inferdi/inferdi/tree/main/packages/elysia) es un plugin de Elysia `^1.4.20`. En modo con scope, crea un scope de petición, lo expone en el contexto de Elysia, lo mantiene disponible para los manejadores de errores del usuario y lo libera desde `onAfterResponse`.

Para Elysia `^2.0.0-rc.7`, usa el [adaptador para Elysia 2 (`@inferdi/elysia2`)](./elysia2).

## Instalación

```bash
pnpm add @inferdi/inferdi @inferdi/elysia 'elysia@^1.4.20'
```

```ts
import { Elysia } from 'elysia'
import { Container } from '@inferdi/inferdi'
import { inferdiElysia } from '@inferdi/elysia'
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
  .registerValue('health', { check: () => ({ status: 'ok' }) })
  .declareScopeInputs<{ request: RequestContext }>()
  .registerClass('users', Users, ['request'], 'scoped')

const app = new Elysia()
  .use(inferdiElysia({
    container: root,
    createScope: (_root, { request }) => root.createScope({
      request: {
        requestId: crypto.randomUUID(),
        userId: request.headers.get('x-user-id') ?? undefined
      }
    })
  }))
  .get('/users/:id', ({ di, params }) =>
    di.get('users').profile(params.id),
  )
```

Para una clave de contexto personalizada:

```ts
const app = new Elysia()
  .use(inferdiElysia({
    container: root,
    key: 'container',
    createScope: (_root, { request }) => root.createScope({
      request: {
        requestId: crypto.randomUUID(),
        userId: request.headers.get('x-user-id') ?? undefined
      }
    })
  }))
  .get('/users/:id', ({ container, params }) =>
    container.get('users').profile(params.id),
  )
```

Las rutas deben registrarse después de `.use(inferdiElysia(...))` en la cadena tipada de Elysia.

## Opciones

| Opción                | Por defecto          | Descripción                                                          |
|-----------------------|----------------------|----------------------------------------------------------------------|
| `container`           | requerido            | Contenedor raíz.                                                     |
| `key`                 | `'di'`               | Clave de contexto de Elysia.                                         |
| `scopePerRequest`     | `true`               | Establece `false` para el modo solo raíz.                            |
| `createScope`         | `root.createScope()` | Creación personalizada del scope de petición.                        |
| `setupScope`          | ninguno              | Ejecuta inicialización adicional después de crear el scope.          |
| `setupValidatedScope` | ninguno              | Ejecuta inicialización adicional después de la validación de Elysia. |
| `disposeScope`        | `scope.dispose()`    | Liberación personalizada.                                            |
| `autoDispose`         | `true`               | `false` o un predicado `false` transfiere la propiedad.              |
| `onDisposeError`      | `console.error`      | Sumidero de fallos de limpieza.                                      |

`InferdiElysiaOptions<typeof root>` usa `di` por defecto. Para una clave literal personalizada y un scope refinado, especifica ambos tipos en las opciones y pásalas a `inferdiElysia`.

## Modo solo raíz

```ts
const app = new Elysia()
  .use(inferdiElysia({
    container: root,
    scopePerRequest: false,
  }))
  .get('/health', ({ di }) => di.get('health').check())
```

El modo solo raíz expone el contenedor raíz y no instala ningún hook del ciclo de vida del scope de petición. Las opciones exclusivas del modo con scope se rechazan estáticamente.

## Notas del ciclo de vida

La limpieza está vinculada al ciclo de vida en `onAfterResponse`. Si Elysia nunca alcanza ese hook, el adaptador no puede liberar los recursos retenidos por el scope de petición. La contabilidad por petición se mantiene de forma débil, pero la liberación de recursos requiere que el hook del ciclo de vida se ejecute. Si falla una ruta o la validación, `onError` registra el error y `onAfterResponse` ejecuta la limpieza. El error prevalece sobre `skipInferdiDispose` y se sigue respetando `autoDispose`.

Usa `setupScope` para los valores necesarios antes de la validación. Usa `setupValidatedScope` para los valores derivados del body, query, params, headers o cookies validados.

## Streaming

Elysia puede producir una `Response` de streaming antes de que el stream se drene. Si se usan servicios con scope después de que la ruta retorna, llama a `skipInferdiDispose(context)` y libera el scope tú mismo.

```ts
import { skipInferdiDispose } from '@inferdi/elysia'

app.get('/events', (context) => {
  skipInferdiDispose(context)

  const scope = context.di
  const events = scope.get('events')

  return new Response(new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder()

      try {
        for await (const event of events.subscribe()) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
        }
      } finally {
        await scope.dispose()
      }
    },
  }))
})
```

Si falla cualquiera de los hooks de preparación, el adaptador libera el scope antes de que la aplicación gestione el error, incluso con limpieza manual. Cada plugin ve su propio scope durante la preparación validada, aunque coincidan las claves. Las claves literales garantizan el scope y las dinámicas lo hacen opcional. Evita las claves reservadas del contexto de Elysia, así como `phase`, `error`, `__proto__`, `constructor` y `prototype`. Registra el plugin antes de un `onError` que devuelve una respuesta para que observe los errores de ruta que anulan el skip.

Usa TypeScript 5.4 o posterior para la inferencia nativa de rutas de Elysia.

En `createScope` y `setupScope` pueden faltar parámetros de ruta y ya puede haber valores predeterminados del esquema. En `setupValidatedScope`, acota los tipos de `body`, `query`, `params` y `headers` desde `unknown`. Un esquema puede sustituir campos enteros. AOT puede omitir el análisis de campos sin usar, incluidas las cookies. Las cabeceras originales están en `context.request.headers`.

Con `aot: false`, Elysia 1.4.20 y 1.4.32 pueden ejecutar `onAfterResponse` mientras espera un `onError` asíncrono. El ámbito puede estar cerrado al reanudarse. Usa AOT o copia los datos necesarios antes de `await`.
