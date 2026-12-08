# Scopes y liberación de recursos

Un scope da a una unidad de trabajo su propia caché de servicios scoped. Hereda los registros y las entradas suministradas por sus ancestros. Cada scope libera los recursos de su caché en su propio límite de ciclo de vida.

```ts
const root = new Container()
  .declareScopeInputs<{ request: RequestContext }>()
  .registerClass('db', Db, [])
  .registerClass('handler', RequestHandler, ['request', 'db'], 'scoped')

async function handle(request: Request) {
  await using scope = root.createScope({ request })
  return await scope.get('handler').run()
}
```

`db` es un singleton del root. La petición es una entrada externa que sigue perteneciendo a la aplicación, mientras que el scope crea y libera `handler`.

Resuelve los servicios `scoped` en el scope hijo que devuelve `createScope()`. Desarrollo informa de una lectura desde la raíz con `SCOPE_REQUIRED`. Un scope padre o intermedio aún puede registrar una clave libre mientras existan sus descendientes.

El runtime de desarrollo rechaza las colisiones con registros existentes o entradas de scope ya suministradas, incluidas las provocadas por un registro posterior en un ancestro. Producción presupone un grafo válido.

## Entradas de scope

Los inputs de scope representan valores externos que existen al abrir un scope, como una petición, el contexto de autenticación, un tenant o los datos de un job. Decláralos una vez y proporciona el subconjunto necesario mediante `createScope(inputs)`:

```ts
const root = new Container()
  .declareScopeInputs<{request: RequestContext}>()
  .registerClass('service', RequestService, ['request'], 'scoped')

await using scope = root.createScope({request})
scope.get('service')
```

El tipo del contenedor registra los inputs proporcionados y oculta los servicios dependientes hasta que estén listos. Consulta [Entradas de scope](./scope-inputs) para perfiles con nombre, refinamiento anidado, factorías con dependencias, tipos reutilizables y reglas de validación.

## Propiedad

La propiedad depende del tipo de registro, no solo del código que llamó al constructor.

| Valor | Propietario y limpieza |
| --- | --- |
| Resultado de una factoría o clase singleton | El contenedor propietario del registro |
| Resultado de una factoría o clase scoped | El scope que lo resuelve y lo cachea |
| Resultado de una factoría o clase transient | El llamante; InferDI no lo conserva para liberarlo |
| Valor de `registerValue` | La aplicación |
| Valor de `.override()` | La aplicación o el fixture de prueba |
| Entrada de scope | El código que abre el scope |

Resuelve mientras el scope y todos sus ancestros estén abiertos. Desarrollo diagnostica lecturas a través de una rama cerrada, incluso desde caché. Cerrar un ancestro no cierra sus descendientes ni cancela una inicialización ya empezada. Cierra los hijos en su propio límite y, cuando se pueda, antes que sus ancestros.

## Gestión nativa de recursos

Container implementa ambos símbolos de liberación:

```ts
using syncScope = root.createScope()
await using asyncScope = root.createScope()
```

Usa `await using` o `await container.dispose()` cuando algún recurso propio pueda ser asíncrono.

La liberación síncrona usa `Symbol.dispose` y `.dispose()`. Los métodos exclusivamente asíncronos requieren liberación asíncrona.

## Protocolo de liberación

La liberación asíncrona libera las instancias propias en orden inverso al de creación y comprueba los métodos en este orden.

1. `Symbol.asyncDispose`
2. `Symbol.dispose`
3. `.dispose()`

Si fallan varios liberadores, InferDI los recopila en un `AggregateError` para que una limpieza fallida no impida cerrar los recursos posteriores.

La liberación asíncrona observa todas las inicializaciones en caché antes de esperarlas. Una vez terminadas, libera los recursos en orden inverso al de su primera incorporación. Cada recurso con alias se libera una sola vez.

Inicia la liberación al final del ciclo de vida del contenedor. `dispose()` rechaza llamadas desde la parte síncrona de la creación de un servicio en caché o de su liberación. También rechaza la devolución directa de la promesa de liberación activa del contenedor. `[Symbol.dispose]()` lanza un error durante la creación síncrona en un contenedor abierto. Si un callback espera su propia liberación después de un límite asíncrono, puede producirse un interbloqueo.

La liberación asíncrona es local e idempotente. Las llamadas concurrentes comparten la Promise en curso. Cada recurso desechable tiene un único propietario de caché. Dentro de ese propietario, los alias se liberan una vez, en orden inverso a la primera creación.
