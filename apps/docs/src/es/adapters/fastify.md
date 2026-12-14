# Adaptador de Fastify

[`@inferdi/fastify`](https://github.com/inferdi/inferdi/tree/main/packages/fastify) es un plugin de Fastify v5. En modo con scope, expone la raíz como `app.di`, crea un scope de petición en `onRequest`, lo expone como `request.di` y registra un hook de limpieza en `onResponse`.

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
- Si el adaptador detecta un error de petición, ignora `skipInferdiDispose`. Se sigue aplicando `autoDispose`.
- Si el cliente se desconecta antes de que termine la respuesta, el evento `close` de la respuesta nativa inicia la limpieza. Si la preparación sigue en curso, el adaptador libera el scope cuando termina sin entregarlo a la ruta.
- Los errores de liberación de la raíz se propagan a través de `fastify.close()` solo cuando `disposeRootOnClose` está activado.

Si la conexión ya está cerrada al iniciar el plugin, se omite la creación. Con `disposeRootOnClose: true`, el cierre espera la creación, la configuración y la limpieza automática, incluido el manejo de errores. Termina el trabajo con ámbitos manuales antes de cerrar el contenedor raíz.

### Cómo evitar que un error en `onResponse` impida la limpieza {#response-hook-errors}

Los hooks `onResponse` compartidos o heredados que se ejecutan antes deben continuar la cadena. Una excepción, una promesa rechazada o `done(error)` pueden impedir la limpieza. Con `disposeRootOnClose: true`, `app.close()` puede esperar indefinidamente. Ni el cierre de la conexión tras el envío ni `await reply` garantizan que los hooks hayan terminado.

Gestiona los errores dentro de cada hook, incluidos los del logger. Deja que los hooks asíncronos terminen correctamente. En los hooks con callback llama a `done()` una sola vez sin error. Evita mezclar ambos estilos. Si Fastify omite el hook de limpieza, `onDisposeError` no recibe el error del hook anterior.

### Gestión manual

Para una petición que termina correctamente, llama a `skipInferdiDispose(request)` antes de enviar la respuesta. Una desconexión posterior a la entrega respeta esa decisión. Con `autoDispose: false` la aplicación asume la responsabilidad al recibir cada scope. Un predicado solo la transfiere si se ejecuta y devuelve `false`.

Organiza la limpieza independientemente de los hooks posteriores, incluso ante errores y desconexiones. Tras el último uso, ejecuta `await scope.dispose()` una vez en `finally`. Si el trabajo puede continuar tras el cierre del servidor, mantén `disposeRootOnClose: false` y libera la raíz cuando termine la limpieza de todos los scopes hijos.
