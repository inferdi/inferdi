---
description: "Consulta la API de InferDI para TypeScript. Registra y resuelve servicios, crea scopes, compón módulos y libera recursos."
---

# Resumen de la API

Esta página resume la API pública del core. Consulta el README del paquete y las declaraciones de TypeScript para ver las definiciones genéricas exactas.

## Container

```ts
import {
  Container,
  type DependenciesMap,
  type Lazy,
  type AsyncLazy,
  type LazySpec,
  type AsyncLazySpec,
  type AsyncSpec,
  type Module,
  type Lifetime,
  type ScopeInputMap,
  type Spec,
  type SpecMap,
  type WithRequirements,
  type WithScope,
  type ModuleContainer
} from '@inferdi/inferdi'
```

```ts
class Container<T extends DependenciesMap = Record<never, never>> {
  constructor()

  declareScopeInputs<Inputs>()
  registerClass(key, Ctor, deps, lifetime?, lazyKey?)
  registerFactory(key, factory, lifetime?)
  registerFactory(key, factory, lifetime, lazyKey)
  registerFactory(key, factory, deps, lifetime?)
  registerFactory(key, factory, deps, lifetime, lazyKey)
  registerAsyncFactory(key, factory, deps, lifetime?, lazyKey?)
  registerValue(key, value)
  use(fn)

  createScope(inputs?)
  get(syncReadyKey)
  getAsync(readyKey): Promise
  has(key: string | symbol): boolean

  get disposed(): boolean
  dispose(): Promise<void>
  [Symbol.dispose](): void
  [Symbol.asyncDispose](): Promise<void>
}
```

`new Container()` empieza con un grafo vacío. Construye el grafo con los métodos de registro y usa `Container<Graph>` para describir un contenedor ya configurado.

## Selección del runtime {#container-options}

En npm, `@inferdi/inferdi` selecciona desarrollo cuando el cargador habilita la condición `development`. En los demás casos selecciona producción. Las declaraciones de la raíz exponen la API de aplicación en ambos casos. La raíz de JSR usa producción.

Selecciona el runtime explícitamente con `@inferdi/inferdi/production` o `@inferdi/inferdi/development`. Dentro de ESM o CJS, `@inferdi/inferdi/testing` ofrece el mismo constructor que `/development`, incluido `.override()`.

## Métodos de registro

| Método                                     | Entrada del callback                                             | Tipo guardado en el grafo             | Resolución         |
|--------------------------------------------|------------------------------------------------------------------|---------------------------------------|--------------------|
| `registerClass`                            | Argumentos del constructor según `deps`                          | `Spec` o `AsyncSpec` propagado        | `get` o `getAsync` |
| `registerFactory(key, factory, ...)`       | Resolver de solo lectura filtrado por lifetime                                 | `Spec` del resultado de la factoría                    | `get`              |
| `registerFactory(key, factory, deps, ...)` | Resolver limitado a `deps`                                       | `Spec` con requisitos de inputs       | `get`              |
| `registerAsyncFactory`                     | Valores posicionales; espera las dependencias async declarativas | `AsyncSpec<Awaited<ReturnType>>`      | `getAsync`         |
| `registerValue`                            | Ninguna                                                          | `Spec` singleton de propiedad externa | `get`              |

En [Factorías](../core/factories) se explica qué sobrecargas contribuyen al resultado inferido y cómo afectan a la comprobación los tipos de servicio explícitos.

`registerClass`, `registerFactory` y `registerAsyncFactory` aceptan los tiempos de vida `singleton`, `scoped` y `transient`. Un acompañante de `registerFactory` requiere un lifetime explícito, incluido `'singleton'`. `registerValue` siempre es singleton y de propiedad externa.

Un `lazyKey` en `registerClass` o `registerFactory` añade un `LazySpec` administrado. Una clase cuyo estado async se haya propagado desde sus dependencias añade un `AsyncLazySpec` en su lugar. Un `registerFactory` que devuelve una Promise sigue siendo un `Spec<Promise<T>>` síncrono, y su acompañante sigue siendo `Lazy<Promise<T>>`; usa `registerAsyncFactory` cuando el grafo deba guardar el tipo final del servicio.

`registerClass`, `registerFactory` y `registerAsyncFactory` aceptan `Lifetime | undefined`. Con `undefined` se aplica el tiempo de vida singleton por defecto. El compilador considera hasta las últimas ocho sobrecargas públicas del constructor. Para utilizar una firma anterior, pasa el constructor mediante una variable con esa firma.

`registerAsyncFactory` acepta los mismos tiempos de vida y un quinto `lazyKey` opcional. El registro principal guarda el tipo final como `AsyncSpec`; el acompañante tiene tipo `AsyncLazySpec<Awaited<ReturnType>, L>`. Las clases dependientes heredan el estado async de la clave de destino, mientras que quien consume el wrapper sigue siendo síncrono. Resuelve el destino con `getAsync()` y el wrapper con `get()`.

`registerAsyncFactory` y las llamadas a `registerClass` cuya tupla pueda seleccionar una clave asíncrona requieren dependencias readonly. InferDI guarda el orden de las claves de dependencia al registrar el servicio. Los literales inline se infieren como readonly; las llamadas síncronas a `registerClass` siguen aceptando tuplas mutables.

El `registerFactory` con dependencias y `registerAsyncFactory` usan el mismo orden de argumentos, pero distintos contratos de callback. El primero recibe un resolver limitado a `deps`; el segundo recibe los valores de las dependencias por posición:

```ts
registerFactory(key, resolverFactory, deps, lifetime, lazyKey)
registerAsyncFactory(key, valueFactory, deps, lifetime, lazyKey)
```

Desarrollo rechaza reemplazos de servicios activos o en caché. También puede rechazar un reemplazo si un consumidor en caché ya leyó la dependencia, aunque sea transient. Algunas lecturas finalizadas no dejan rastro que permita bloquear un reemplazo. Crea un grafo o scope nuevo cuando una prueba necesite otra dependencia.

El valor de reemplazo debe ser compatible con todos los registros posibles de las claves seleccionadas. Un único `Spec<number | string>` admite ambos tipos. Si dos ramas registran por separado `Spec<number>` y `Spec<string>`, elige el reemplazo en la rama que construye el grafo concreto.

Una llamada con una clave de tipo unión, `string` o `symbol` amplio, o un patrón como `` `plugin:${string}` ``, registra una sola clave concreta. El grafo reserva todos los candidatos para detectar colisiones. Las lecturas tipadas, las dependencias, las sustituciones y los tipos auxiliares del mapa de servicios usan claves conocidas. La clave principal y la compañera lazy se comprueban por separado. Los módulos con nombre pueden declarar salidas posibles con `Module<Requirements, Provides, PossibleKeys>`.

## Entradas de scope y resolución

`declareScopeInputs<Inputs>()` añade entradas scoped que solo existen en los tipos. `createScope(inputs)` proporciona cualquier subconjunto de valores pendientes y devuelve un contenedor cuyo conjunto de claves listas refleja las propiedades obligatorias recibidas. Los inputs siguen siendo propiedad de la aplicación.

| API          | Claves aceptadas                                                 |
|--------------|------------------------------------------------------------------|
| `get()`      | Claves listas sin `AsyncSpec`                                    |
| `getAsync()` | Todas las claves sync y async declarativas que estén listas      |
| `has()`      | Cualquier string o symbol; solo demuestra que existe el registro |

Un scope hijo puede observar un registro posterior en un ancestro mediante `.has()`, aunque su grafo estático carezca de la clave.

El registro captura las claves de dependencia y su orden. Modificar después el array original del constructor o de la fábrica asíncrona no afecta a la resolución.

`has()` no demuestra que una clave esté lista o sea síncrona. Los scope inputs declarados solo existen en los tipos y no son registros, así que `has()` devuelve `false` para ellos incluso después de proporcionar sus valores mediante `createScope(inputs)`. Consulta [Entradas de scope](../core/scope-inputs) para el refinamiento del estado de tipos y [Dependencias asíncronas](../core/async-dependencies) para el comportamiento Promise.

## Tipos del namespace

```ts
namespace Container {
  type Scope<Graph>
  type KeyReservation<K>
  type ReadyKeys<C>
  type SyncReadyKeys<C>
  type Resolve<C>
  type ResolveUnwrapped<C>
  type UnwrappedValue<C, K>
  type Providers<C>
}
```

| Tipo                             | Uso                                                                                                                                      |
|----------------------------------|------------------------------------------------------------------------------------------------------------------------------------------|
| `Container.ReadyKeys<C>`         | Extrae las claves cuyos inputs de scope ya se proporcionaron; un resolver genérico puede pasarlas a `getAsync`.                          |
| `Container.SyncReadyKeys<C>`     | Extrae claves no asíncronas listas para que un resolver genérico las pase a `get`.                                                       |
| `Container.Resolve<C>`           | Extrae un mapa plano `{ key: Value }` de un contenedor construido.                                                                       |
| `Container.ResolveUnwrapped<C>`  | Como `Resolve`, pero desenvuelve de forma distributiva los `LazySpec` y `AsyncLazySpec` administrados; los wrappers normales no cambian. |
| `Container.UnwrappedValue<C, K>` | Busca el tipo de un único servicio desenvuelto.                                                                                          |
| `Container.Providers<C>`         | Crea un mapa de thunks de proveedores para pruebas; excluye los scope inputs declarados.                                                 |

Los resolvers genéricos de v6 deben conservar el conjunto de claves aceptado. Usa `Container.SyncReadyKeys<C>` con `get()` y `Container.ReadyKeys<C>` con `getAsync()` en lugar de un `keyof T` sin restricciones.

## Tipos públicos

```ts
type Lazy<T> = { readonly get: () => T }
type AsyncLazy<T> = { readonly get: () => Promise<T> }
type Lifetime = 'singleton' | 'scoped' | 'transient'
type DependenciesMap = Record<
  string | symbol,
  Spec<unknown, Lifetime> | AsyncSpec<unknown, Lifetime>
>

interface Spec<V, L extends Lifetime = 'singleton'> {
  readonly type: V
  readonly lifetime: L
  readonly async: false
}

interface AsyncSpec<V, L extends Lifetime = 'singleton'> {
  readonly type: V
  readonly lifetime: L
  readonly async: true
}

interface LazySpec<V, TargetLifetime extends Lifetime>
  extends Spec<Lazy<V>, 'transient'> {
  readonly lazyOf: TargetLifetime
}

interface AsyncLazySpec<V, TargetLifetime extends Lifetime>
  extends Spec<AsyncLazy<V>, 'transient'> {
  readonly lazyOf: TargetLifetime
}

type SpecMap<M, L extends Lifetime = 'singleton'> = {
  [P in keyof M]: Spec<M[P], L>
}
```

Consulta [Módulos](../core/modules) para los contratos de los módulos con nombre y las sustituciones de prueba.

Desarrollo rechaza las colisiones con registros visibles y entradas ya suministradas, incluidas las provocadas por registros tardíos en ancestros.

`LazySpec` y `AsyncLazySpec` incluyen un discriminante privado solo de tipos.
Usa estas interfaces con nombre en formas explícitas de `Container` y `Module`.
El discriminante no crea un campo de runtime y no se exporta.

`Spec`, `AsyncSpec`, `LazySpec` y `AsyncLazySpec` describen entradas del grafo de tipos; sus campos no se añaden a los valores de servicio resueltos.

`ScopeInputMap<M>` convierte propiedades string/symbol obligatorias y finitas en entradas scoped. Rechaza claves opcionales o numéricas, index signatures amplias y unions con distintos conjuntos de claves. `WithRequirements<S, K>` adjunta las claves de entrada requeridas a una entrada del grafo y resulta útil en las salidas de módulos con nombre. Las definiciones condicionales exactas están en las declaraciones TypeScript publicadas.

## Formas de la API de los adaptadores

### Adaptadores HTTP

Los adaptadores de Fastify, Hono, Koa, Express y ambas versiones de Elysia ofrecen las siguientes exportaciones.

- la función de integración, como `inferdiFastify`
- `skipInferdiDispose`
- `MaybePromise`
- los helpers estructurales `InferdiScope`, `InferdiRoot` e `InferdiScopeOf`
- tipos de opciones y helpers de contexto específicos del framework

Ambos adaptadores de Elysia exportan `inferdiElysia`. El [adaptador para Elysia 1 (`@inferdi/elysia`)](../adapters/elysia) para Elysia `^1.4.20` expone el contenedor en `context.di`. El [adaptador para Elysia 2 (`@inferdi/elysia2`)](../adapters/elysia2) para `^2.0.0-rc.7` lo expone en `context.di.scope` y exporta el tipo `InferdiElysiaBinding` para esa propiedad.

### Adaptador de React

- `@inferdi/react` exporta `inferdiReact`, `InferdiReactBinding`, `InferdiStableSyncKey`, `InferdiStableAsyncKey`. El binding incluye `Provider`, `useContainer`, `useService`, `useAsyncService` y `useAsyncServices`.
- `@inferdi/react/scopes` exporta `inferdiReactScope`, `InferdiReactScopeBinding<Scope, Input>`, `InferdiReactScopeOptions<Parent, Scope, Input>`. El binding hijo también incluye `ScopeProvider`.

Consulta las páginas de los adaptadores para ver los nombres exactos y los detalles del ciclo de vida.
