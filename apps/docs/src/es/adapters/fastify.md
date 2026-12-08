# Adaptador de Fastify

[`@inferdi/fastify`](https://github.com/inferdi/inferdi/tree/main/packages/fastify) es un plugin de Fastify v5. En modo con scope, expone la raíz como `app.di`, crea un scope de petición en `onRequest`, lo expone como `request.di` y lo libera en `onResponse`.

## Instalación

```bash
pnpm add @inferdi/inferdi @inferdi/fastify fastify@^5
```

```ts
import Fastify, { type FastifyRequest } from 'fastify'
import { Container } from '@inferdi/inferdi'
import { inferdiFastify } from '@inferdi/fastify'
```

## Scope de petición

Publica los tipos concretos de tu contenedor mediante module augmentation:

```ts
type RequestContext = {
  requestId: string
  ip: string
}

class Users {
  constructor(readonly request: RequestContext) {}

  profile(id: string) {
    return { id, requestId: this.request.requestId }
  }
}

const root = new Container()
  .registerValue('health', { check: () => ({ status: 'ok' }) })
  .declareScopeInputs<{ request: RequestContext }>()
  .registerClass('users', Users, ['request'], 'scoped')
const app = Fastify()

type RootContainer = typeof root
const openRequestScope = (request: FastifyRequest) => root.createScope({
  request: {
    requestId: request.id,
    ip: request.ip
  }
})
type RequestContainer = ReturnType<typeof openRequestScope>

declare module 'fastify' {
  interface FastifyInstance {
    di: RootContainer
  }

  interface FastifyRequest {
    di: RequestContainer
  }
}

await app.register(inferdiFastify, {
  container: root,
  createScope: (_root: RootContainer, request: FastifyRequest) => openRequestScope(request),
  disposeRootOnClose: true
})

app.get('/users/:id', async (request) => {
  const { id } = request.params as { id: string }
  return request.di.get('users').profile(id)
})
```

El `app.register` de Fastify no puede inferir los genéricos del plugin con suficiente profundidad para los hooks en línea, así que anota los parámetros de los hooks cuando necesites tipos de scope concretos.

## Opciones

| Opción               | Por defecto          | Descripción                                                                        |
|----------------------|----------------------|------------------------------------------------------------------------------------|
| `container`          | requerido            | Contenedor raíz expuesto como `app.di`.                                            |
| `scopePerRequest`    | `true`               | Establece `false` para el modo solo raíz.                                          |
| `createScope`        | `root.createScope()` | Creación personalizada del scope de petición. Puede ser asíncrona.                 |
| `setupScope`         | ninguno              | Ejecuta inicialización adicional después de crear el scope.                        |
| `disposeScope`       | `scope.dispose()`    | Liberación personalizada. Puede ser síncrona o asíncrona.                          |
| `autoDispose`        | `true`               | `false` o un predicado `false` transfiere la propiedad al código de la aplicación. |
| `disposeRootOnClose` | `false`              | Libera la raíz durante `fastify.close()`.                                          |
| `onDisposeError`     | `request.log.error`  | Sumidero para los fallos de liberación del scope de petición.                      |

## Modo solo raíz

Usa el modo solo raíz cuando los handlers solo necesiten servicios singleton:

```ts
await app.register(inferdiFastify, {
  container: root,
  scopePerRequest: false,
})

app.get('/health', async function () {
  return this.di.get('health').check()
})
```

El modo solo raíz no instala ninguna decoración de petición ni ningún hook del ciclo de vida de la petición.

## Notas del ciclo de vida

- `request.di` se expone solo después de que la configuración tiene éxito.
- Un fallo de configuración libera el scope a medio construir y expone solo el error original de configuración.
- Los hooks de limpieza observan `request.di` mientras se ejecutan.
- Una petición fallida ignora `skipInferdiDispose` y igualmente libera, sujeto a `autoDispose`.
- Si el cliente se desconecta antes de que termine la respuesta, el evento `close` de la respuesta nativa inicia la limpieza. Si la preparación sigue en curso, el adaptador libera el scope cuando termina sin entregarlo a la ruta.
- Los errores de liberación de la raíz se propagan a través de `fastify.close()` solo cuando `disposeRootOnClose` está activado.

Con `autoDispose: false` o un predicado que devuelve `false`, `request.di` sigue disponible tras procesar la respuesta o el cierre de la conexión para que la aplicación pueda liberar el scope retenido.
