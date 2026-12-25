# Migración

InferDI registra los cambios incompatibles por versión major. La fuente de verdad sigue siendo [`packages/inferdi/MIGRATION.md`](https://github.com/inferdi/inferdi/blob/main/packages/inferdi/MIGRATION.md), pero aquí se resume la ruta de migración actual.

## Migración a 7.0

Elimina los argumentos del constructor y las importaciones de `ContainerOptions`. Para usar `.override()` en pruebas, importa el contenedor desde `@inferdi/inferdi/testing`. Ambos runtimes conservan la cadena de padres y admiten añadir claves libres después de crear un hijo.

Consulta [Desarrollo y producción](../guide/runtime-selection) para ver un ejemplo y comprobar la compilación.

En npm, `@inferdi/inferdi` selecciona desarrollo cuando el cargador habilita la condición `development`. En los demás casos selecciona producción. Las declaraciones de la raíz exponen la API de aplicación en ambos casos. La raíz de JSR usa producción.

Actualiza juntos todos los paquetes `@inferdi/*` instalados de 6.1.1 a 7.0.0.

- `.override()` comprueba el valor de reemplazo contra el tipo de servicio de cada clave posible. Estrecha el tipo de la clave antes de elegir un reemplazo específico del servicio. Si una función auxiliar reenvía una unión de tuplas clave-valor, discrimina la tupla por el primer elemento. [Pruebas y overrides](../core/testing)
- Aplica los overrides de prueba y proporciona entradas de scope en el grafo completamente tipado, fuera de los callbacks de `.use()`. Usa claves literales finitas o de tipo unique symbol. Si las ramas registran tipos distintos para la misma clave, aplica el override en la rama concreta.
- Al registrar una clave de tipo unión, amplia o con patrón, se reservan todos sus candidatos. Usa una clave fija para elegir una implementación. Para una lista finita de nombres, estrecha el tipo antes de registrar y devuelve una función de lectura desde la rama elegida. Guarda los nombres arbitrarios en un registro de la aplicación. Usa el tercer parámetro de tipo de `Module` para declarar salidas posibles. [API](./api)
- `.has()` devuelve un booleano. Compara las claves dinámicas con las conocidas antes de usar `.get()` o `.getAsync()`. Todas las ramas de `.use()` deben añadir las mismas claves.
- `new Container()` empieza con un grafo vacío. Construye el grafo con los métodos de registro y usa `Container<Graph>` para describir un contenedor ya configurado. Cada dependencia posicional presente debe ser una clave string o symbol. Con `exactOptionalPropertyTypes` desactivado, usa una unión de tuplas de distintas longitudes, como `readonly [] | readonly ["db"]`, para representar las omisiones.
- Sustituye `.use<OutputMap>(fn)` por `.use(fn)` o `.use<typeof fn>(fn)`. La forma explícita `.use<Requirements, Provides, PossibleKeys>(fn)` sigue disponible. Registra a través de la vista `ModuleContainer` y devuelve esa misma vista de forma síncrona. Desarrollo informa de `MODULE_RESULT` si la función devuelve otro objeto. Los registros ya realizados permanecen. La función solo puede exigir propiedades disponibles en `ModuleContainer`. [Módulos](../core/modules)
- `Spec` representa una entrada síncrona en el grafo. Usa `Spec` o añade `readonly async: false` al declarar a mano una entrada síncrona. Usa `AsyncSpec` para las entradas asíncronas declarativas y `getAsync()` para las claves de modo mixto.
- Sustituye `AppDI.createScope()` por `inferdiReactScope(AppDI, {createScope: (parent) => parent.createScope()})` de `@inferdi/react/scopes`. Si usabas `setupScope` para inicializar servicios de forma asíncrona, usa servicios asíncronos declarativos con Suspense. Si hace falta preparar el scope antes de que se pueda usar, créalo, prepáralo y libéralo en la aplicación. Pásalo a `Provider` cuando esté listo. Sustituye `disposeScope` por los protocolos de liberación del contenedor o encárgate de la limpieza en la aplicación. El callback opcional `onDisposeError` debe devolver `undefined` de forma síncrona.
- Los callbacks de setup de Hono y Koa ven el scope recién expuesto. Ambos adaptadores rechazan tipos de clave incompatibles cuando se conocen al invocar el adaptador. Una clave declarada solo en la aplicación se comprueba al procesar la petición. Usa una clave distinta, como `requestScope`, para conservar el `di` anterior.

## Migración a 6.0

Este resumen presupone una actualización desde la versión estable `5.0.7`.
Actualiza todos los paquetes `@inferdi/*` instalados a `6.0.0`; los adaptadores
requieren `@inferdi/inferdi@^6.0.0`.

- Sustituye `RegistrationKind` por `Lifetime` y `Spec.kind` por `Spec.lifetime`; no queda alias obsoleto.
- La versión estable v5 no tenía un overload de `registerFactory` con deps. V6 añade `registerFactory(key, factory, deps, ...)`; solo los usuarios de la forma prerelease `registerFactory(key, deps, factory, ...)` deben reordenar los argumentos. Un acompañante de factoría sync exige un lifetime explícito, incluido `'singleton'`.
- Sustituye `{strict: false}` de v5 por `{fast: true}`, y `{strict: true}` por el valor predeterminado o `{fast: false}`. La polaridad del booleano se invierte. La opción prerelease `mode` se eliminó.
- Un `Module<TRequirements, TProvides>` con nombre acepta grafos reales con registros extra, los conserva, comprueba requisitos exactos y rechaza colisiones de outputs. `new Container(parent)` deja de ser público; usa `createScope()`.
- Si el callback tiene un tipo explícito, cambia el parámetro a `ModuleContainer<Requirements>` o anota la función con `Module<Requirements, Provides>`.
- El registro rechaza ahora cualquier tipo de clave que pueda solaparse con una clave principal o lazy existente. Acota las claves amplias o union a un miembro nuevo, o usa `.override()` para un reemplazo intencional.
- V6 añade inputs de scope solo de tipos mediante `declareScopeInputs<Inputs>()` y `createScope(inputs)`. Los scopes existentes sin argumentos conservan el comportamiento de v5.
- V6 añade `registerAsyncFactory`, `AsyncSpec` y `getAsync()` para dependencias async declarativas. Un `registerFactory` que devuelve una Promise sigue siendo un servicio síncrono del grafo y se resuelve mediante `get()`.
- El teardown async informa una vez de un objeto de rechazo compartido cuando un fallo de dependencia se propaga por varias Promises en caché. El teardown sync observa el rechazo de una Promise nativa antes de lanzar el error de uso async incorrecto.

### Los resolvers genéricos usan claves listas

`.get()` ahora acepta claves síncronas listas cuyos inputs de scope se hayan proporcionado. Los contenedores concretos sin inputs de scope mantienen el mismo conjunto de claves síncronas. Los helpers genéricos con `K extends keyof T` deben conservar la preparación y el estado async.

```ts
// Before
function resolve<T extends DependenciesMap, K extends keyof T>(
  container: Container<T>,
  key: K
) {
  return container.get(key)
}

// After
function resolve<
  T extends DependenciesMap,
  K extends Container.SyncReadyKeys<Container<T>>
>(container: Container<T>, key: K) {
  return container.get(key)
}
```

Usa `Container.ReadyKeys<Container<T>>` en helpers genéricos que llamen a `getAsync()`. Un `T extends DependenciesMap` genérico puede contener entradas async declarativas o servicios bloqueados por inputs de scope ausentes.

### Specs con nombre para acompañantes lazy

`LazySpec` incorpora un brand privado solo de tipos y v6 añade
`AsyncLazySpec`. Las formas explícitas de `Container` y `Module` deben usar
estas exportaciones con nombre en vez de reproducir `{type, lifetime, lazyOf}`. El
brand no crea un campo de runtime.

El quinto `lazyKey` de `registerAsyncFactory` produce `AsyncLazy<T>`. Las clases
async usan el mismo wrapper; una clase mixed sync/async expone
`Lazy<T> | AsyncLazy<T>`. Los acompañantes de `registerFactory` Promise-valued
siguen siendo `Lazy<Promise<T>>`. `Container.ResolveUnwrapped` desenvuelve de
forma distributiva todos los modos administrados.

Los conjuntos de claves nuevos se describen en [Resumen de la API](./api), [Entradas de scope](../core/scope-inputs) y [Dependencias asíncronas](../core/async-dependencies).

## Migración a 5.0

La release inicial de v5 solo afectó a los adaptadores. El incremento de versión mantiene todos los paquetes publicados en lockstep y alinea los adaptadores de frameworks alrededor de un único contrato de limpieza. Las builds posteriores de v5 también aplican la propiedad del scope hijo y endurecen el contrato `{fast: true}` descrito a continuación.

Los contratos de los adaptadores ahora comparten estas reglas:

- `createScope`, `setupScope`, `disposeScope`, `autoDispose` y `onDisposeError` usan el mismo vocabulario.
- `MaybePromise`, `InferdiScope`, `InferdiRoot` e `InferdiScopeOf` se exportan en todos los adaptadores.
- Si `setupScope` falla, el adaptador expone únicamente el error de setup original.
- Los fallos de limpieza durante la liberación del setup van a `onDisposeError` o al sink del adaptador.
- Una petición fallida libera su scope incluso después de `skipInferdiDispose`, salvo por la limitación documentada de Express.
- Los hooks de limpieza ven el slot público del scope mientras se ejecutan.

### La resolución scoped requiere un scope hijo

Con el valor predeterminado `{fast: false}`, resolver una clave scoped desde la raíz ahora lanza `Scoped "key" cannot be resolved from the root container. Use createScope().` Crea un contenedor hijo con `const scope = root.createScope()`, llama a `scope.get(scopedKey)` y libera el hijo en su límite de ciclo de vida. `{fast: true}` omite este guard en runtime, pero los servicios scoped deben seguir resolviéndose desde scopes hijos.

### Contrato de grafo fijo de `fast: true`

`new Container({fast: true})` lee el registro raíz inmutable
directamente desde los scopes, evita recorrer los padres y refleja los
singletons delegados en la caché del scope. Los scopes strict recorren su cadena
exacta de padres en cada fallo local en lugar de conservar instantáneas de
búsqueda, por lo que las mutaciones siguen visibles sin contabilidad de
invalidación ni metadatos por scope. La deduplicación por identidad de
instancias owned se ejecuta durante el disposal en ambos modos. Registra cada
clave de runtime una sola vez mediante una cadena fluent lineal, completa el
registro antes de la primera resolución o creación de scope, mantén inmutable
el árbol activado y elimina los scopes hijos antes que sus ancestros. Usa
`{fast: false}` para hot reload o cualquier árbol que cambie después de
activarse.

### Notas de los adaptadores

| Paquete                                                                             | Notas de migración                                                                                                                          |
|---------------------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| [`@inferdi/fastify`](https://github.com/inferdi/inferdi/tree/main/packages/fastify) | Renombra `logDisposeError` a `onDisposeError`; `InferdiScope.dispose()` puede devolver `void` o `Promise<void>`; se añadieron `disposeScope`, `autoDispose`, `skipInferdiDispose` e `InferdiScopeOf`. |
| [`@inferdi/hono`](https://github.com/inferdi/inferdi/tree/main/packages/hono)    | Los fallos de limpieza después de `next()` se registran o se envían a `onDisposeError`; ya no reemplazan una respuesta exitosa. La liberación del setup ya no lanza `AggregateError`.                            |
| [`@inferdi/express`](https://github.com/inferdi/inferdi/tree/main/packages/express) | `onDisposeError` es ahora un sink por error para la liberación del setup y la finalización de la respuesta. Express no puede forzar la liberación de un scope omitido ante un error de ruta manejado.                                        |
| [`@inferdi/koa`](https://github.com/inferdi/inferdi/tree/main/packages/koa)     | La liberación del setup expone únicamente el error de setup. Un error aguas abajo libera incluso después de `skipInferdiDispose(ctx)`.                                                                                    |
| [`@inferdi/elysia`](https://github.com/inferdi/inferdi/tree/main/packages/elysia)  | La liberación del setup expone únicamente el error de setup. Un fallo de limpieza va a `onDisposeError` o a `console.error`.                                                                                         |

## Migración a 4.0

v4 endurece la semántica de tiempo de vida de `Lazy<T>`. Un companion lazy gestionado ahora preserva el tiempo de vida del objetivo. Un singleton solo puede inyectar `Lazy<singleton>`.

Cambios principales:

- `AllowedDeps<T, 'singleton'>` ya no acepta un `Lazy<V>` arbitrario.
- `LazySpec<V, TargetKind>` pasó a ser un tipo público para formas explícitas de contenedores y módulos.
- La exención lazy en runtime solo se aplica cuando el tipo del objetivo es `singleton`.
- Un singleton que inyectaba `Lazy<scoped>` o `Lazy<transient>` debe cambiar o el tiempo de vida del objetivo o el del consumidor.

Correcciones comunes:

```ts
// v3
.registerClass('req', RequestContext, [], 'scoped', 'reqLazy')
.registerClass('app', AppService, ['reqLazy'], 'singleton')

// v4: make the consumer scoped
.registerClass('req', RequestContext, [], 'scoped', 'reqLazy')
.registerClass('app', AppService, ['reqLazy'], 'scoped')
```

```ts
// v3
type Deps = SpecMap<{ clock: Clock }> & {
  clockLazy: Spec<Lazy<Clock>, 'transient'>
}

// v4
type Deps = SpecMap<{ clock: Clock }> & {
  clockLazy: LazySpec<Clock, 'singleton'>
}
```

## Migración a 3.0

v3 traslada la seguridad de los tiempos de vida al sistema de tipos. El comportamiento en runtime se mantiene compatible, y los guards de runtime predeterminados siguen siendo defensa en profundidad.

Cambios principales:

- Las entradas de `DependenciesMap` pasaron a ser `Spec<V, Kind>` en lugar de tipos de servicio simples.
- `RegistrationKind`, `Spec<V, K>` y `SpecMap<M, K>` pasaron a ser exportaciones públicas.
- `registerFactory` estrecha su parámetro `c` para las factorías singleton.
- `registerClass` filtra `deps` para los registros singleton.
- `override(key, value)` preserva el tipo de tiempo de vida original.
- `new Container({fast: true})` puede deshabilitar los guards de ciclo y tiempo de vida en runtime tras una auditoría del grafo.

Correcciones comunes:

```ts
// v2
const c = new Container() as Container<{ a: A; b: B }>

// v3
const c = new Container() as Container<SpecMap<{ a: A; b: B }>>
```

```ts
// v2
const mod: Module<{ cfg: Config }, { db: Db }> = (c) => ...

// v3
const mod: Module<
  SpecMap<{ cfg: Config }>,
  SpecMap<{ db: Db }>
> = (c) => ...
```

## Migración a 2.0

v2 tiene dos cambios incompatibles mecánicos.

### Se eliminó `container.cradle`

Usa `.get(key)`:

```ts
// 1.x
const { db, logger } = container.cradle

// 2.x
const db = container.get('db')
const logger = container.get('logger')
```

### `registerClass(..., lazy: true)` pasó a ser `lazyKey`

Pasa la clave del companion:

```ts
// 1.x
.registerClass('clock', Clock, [], 'transient', true)

// 2.x
.registerClass('clock', Clock, [], 'transient', 'clockLazy')
```

v2 también añadió claves de tipo string o symbol a todos los métodos de registro y mejoró los diagnósticos de ancestro liberado.

## Lockstep de versiones

Todos los paquetes publicados de InferDI comparten la misma versión:

- [`@inferdi/inferdi`](https://github.com/inferdi/inferdi/tree/main/packages/inferdi)
- [`@inferdi/fastify`](https://github.com/inferdi/inferdi/tree/main/packages/fastify)
- [`@inferdi/hono`](https://github.com/inferdi/inferdi/tree/main/packages/hono)
- [`@inferdi/koa`](https://github.com/inferdi/inferdi/tree/main/packages/koa)
- [`@inferdi/express`](https://github.com/inferdi/inferdi/tree/main/packages/express)
- [`@inferdi/elysia`](https://github.com/inferdi/inferdi/tree/main/packages/elysia) (Elysia `^1.4.20`)
- [`@inferdi/elysia2`](../adapters/elysia2) (Elysia `^2.0.0-rc.7`)
- [`@inferdi/react`](https://github.com/inferdi/inferdi/tree/main/packages/react)

Al actualizar los adaptadores, mantén el paquete del adaptador y [`@inferdi/inferdi`](https://github.com/inferdi/inferdi/tree/main/packages/inferdi) en versiones major coincidentes.

## Lista de verificación de actualización

1. Lee las notas de migración de cada versión major que atravieses.
2. Actualiza [`@inferdi/inferdi`](https://github.com/inferdi/inferdi/tree/main/packages/inferdi) y todos los adaptadores instalados juntos.
3. Ejecuta las pruebas de tipos o `tsc --noEmit` para detectar cambios en la forma del grafo.
4. Prueba el ciclo de vida con el runtime de desarrollo y verifica después el mismo grafo válido en producción.
5. Revisa la propiedad del scope de petición si usas `skipInferdiDispose`, `autoDispose: false` o un `disposeScope` personalizado.

## Fronteras estables

El paquete core sigue siendo libre de decoradores y sin dependencias. El comportamiento del ciclo de vida de los frameworks vive en los paquetes de adaptadores, no en [`@inferdi/inferdi`](https://github.com/inferdi/inferdi/tree/main/packages/inferdi).
