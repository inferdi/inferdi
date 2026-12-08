# Modules

Use `.use()` to split a large container builder into smaller pieces while keeping type inference across the fluent chain.

```ts
const appContainer = new Container()
  .registerValue('config', { env: 'production' as 'production' | 'test' })
  .use((c) => c.registerClass('db', Database, []))
  .use((c) => {
    const { env } = c.get('config')
    return env === 'test'
      ? c.registerClass('mailer', MockMailer, [])
      : c.registerClass('mailer', RealMailer, [])
  })
```

Inline lambdas are the most ergonomic shape. The lambda's container type is inferred from the call site, including keys registered earlier in the chain.

Every branch of a module passed to `.use()` must register the same output keys. The values and implementations can differ. Here, the two values of `fixture` give it type `boolean`. If either branch omits `fixture`, TypeScript reports an error at the `.use()` call.

```ts
const dev = new Container()
  .registerValue('config', {env: 'test' as string})
  .use((c) => c.get('config').env === 'test'
    ? c.registerClass('mailer', MockMailer, []).registerValue('fixture', true)
    : c.registerClass('mailer', RealMailer, []).registerValue('fixture', false))
const fixture: boolean = dev.get('fixture')

const base = new Container().registerValue('config', {env: 'test' as string})
// @ts-expect-error
base.use((c) => c.get('config').env === 'test'
  ? c.registerClass('mailer', MockMailer, []).registerValue('fixture', true)
  : c.registerClass('mailer', RealMailer, []))
```

Register through the `ModuleContainer` view and return that same view synchronously. Development reports `MODULE_RESULT` if the callback returns a different object. Registrations already made on the underlying container stay in place. A callback can require only properties available on `ModuleContainer`.

A module can declare requirements that are more general than the actual graph. The callback receives a `ModuleContainer`. Use it to read services and add registrations. A closure-style factory registered through the module view receives a read-only resolver. Apply test overrides, create scopes, and dispose through the concrete container outside the callback. The module view and factory readers expose their restricted methods at runtime. A reference retained after the callback keeps the same interface.

For a service with several possible variants, each actual variant must satisfy one complete requirement variant.

## Named Modules

Reusable named modules declare only what they require and provide with
`Module<TRequirements, TProvides>`. The actual graph may contain additional
registrations; they are preserved in the result.

```ts
import {
  Container,
  type Module,
  type SpecMap
} from '@inferdi/inferdi'

type Requirements = SpecMap<{ config: { env: string } }>
type Provides = SpecMap<{ mailer: Mailer }>

const addMailer: Module<Requirements, Provides> = (c) => {
  const { env } = c.get('config')
  return env === 'test'
    ? c.registerClass('mailer', MockMailer, [])
    : c.registerClass('mailer', RealMailer, [])
}

const app = new Container()
  .registerValue('config', { env: 'test' })
  .registerValue('metrics', new Metrics())
  .use(addMailer) // keeps config + metrics and adds mailer
```

The callback sees only `ModuleContainer<TRequirements>`. Requirements must match by
service type, exact lifetime, sync/async mode, managed-lazy mode, and scope-input
readiness. Outputs cannot collide with any actual key. Missing requirements,
incompatible requirements, and output collisions produce named diagnostics.

Use `satisfies Module<Requirements, Provides>` on a callback to check the published interface and keep the inferred types for test overrides. An explicit `Module` annotation or `.use<Requirements, Provides>()` publishes types for reading service outputs. Test overrides of those outputs require the inferred contract. A module that declares a scope input must publish its accepted value type.

## Dynamic Imports

Use `import()` when an optional or route-specific module should load in a separate JavaScript chunk.

```ts
const { reportsModule } = await import('./reports.module')
const container = new Container().use(reportsModule)
```

The runtime loads and evaluates `reports.module` before `.use()` runs. `.use()` then executes the module synchronously, adds its registrations, and returns the inferred container type. A dynamic import does not make those services asynchronous; use `registerAsyncFactory` when service initialization itself is asynchronous.

In a browser, use this pattern at a route or feature boundary, and only when your bundler emits a separate chunk that nothing else imports statically. Build the feature container after that chunk loads. On a backend, prefer static imports during normal startup. A dynamic import is useful for deployment-selected optional features or cold-start-sensitive serverless paths whose unused code and dependencies should remain unloaded. In either runtime, assemble the container before its first resolution or `createScope()`; do not mutate the application container per request.


## Compiler Check

A named module cannot be installed until its declared requirements are present:

```ts twoslash
// @errors: 2345
import { Container, type Module, type SpecMap } from '@inferdi/inferdi'

type Requirements = SpecMap<{ config: { env: string } }>
type Provides = SpecMap<{ feature: string }>

const addFeature: Module<Requirements, Provides> = (container) =>
  container.registerFactory('feature', (c) => c.get('config').env, ['config'])

new Container().use(addFeature) // [!code error]

const app = new Container()
  .registerValue('config', { env: 'test' })
  .use(addFeature)

const feature = app.get('feature')
//    ^?
```
