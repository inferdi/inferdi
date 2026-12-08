# Type Safety

InferDI carries the declared dependency graph in the container's type. Each registration adds a key, service type, lifetime, sync or async state, and any scope-input requirements. Later calls are checked against that accumulated graph type state.

## Constructor Signatures

`registerClass` checks dependency keys against constructor parameters by position and structural assignability.

```ts twoslash
import { Container } from '@inferdi/inferdi'

class Logger {
  info(message: string) {}
}

class Database {
  findUser(id: string) {
    return { id }
  }
}

class UserRepo {
  constructor(
    private readonly logger: Logger,
    private readonly database: Database
  ) {}
}

const container = new Container()
  .registerClass('logger', Logger, [])
  .registerClass('database', Database, [])
  .registerClass('users', UserRepo, ['logger', 'database'])

const users = container.get('users')
//    ^?
```

The two dependencies have different public shapes, so swapping them produces the error claimed by the example:

```ts twoslash
// @errors: 2345
import { Container } from '@inferdi/inferdi'

class Logger {
  info(message: string) {}
}

class Database {
  findUser(id: string) {
    return { id }
  }
}

class UserRepo {
  constructor(logger: Logger, database: Database) {}
}

new Container()
  .registerClass('logger', Logger, [])
  .registerClass('database', Database, [])
  .registerClass('users', UserRepo, ['database', 'logger']) // [!code error]
```

TypeScript uses structural typing. Two empty classes, or two classes with identical public members, are assignable to each other and cannot prove semantic order. Give contracts distinct shapes. If two values must remain different despite sharing a shape, brand the value types as described under [Symbol Keys](./symbol-keys#same-value-shape).

## Key Uniqueness

Every fluent registration returns a container with a wider graph type. Registering an existing key again is an error:

```ts twoslash
// @errors: 2345
import { Container } from '@inferdi/inferdi'

new Container()
  .registerValue('dsn', 'postgres://localhost/app')
  .registerValue('dsn', 'sqlite://memory') // [!code error]
```

Use `.override()` when a test intentionally replaces a service. Keep the returned container from every registration; an older reference does not carry later graph state. [Bad Practices](./bad-practices#stale-builder-references) shows the failure mode.

The guard checks possible collisions with both known keys and earlier dynamic registrations. After a call with `'dsn' | 'replica'`, both names are reserved against duplicate registrations. Typed resolution and dependencies can only use known keys. The same rule applies to `string`, `symbol`, and template-literal patterns.

TypeScript can treat two template-literal patterns as intersecting even when their prefixes differ. Registering a key of type `` `plugin:${string}` `` can therefore block a later registration of type `` `other:${string}` ``.

Development rejects collisions with existing registrations or supplied scope inputs, including conflicts introduced by late ancestor registrations. Production assumes a valid graph.

## Dynamic Keys

Compare a runtime key with keys in the declared graph before resolving it.

```ts twoslash
import { Container } from '@inferdi/inferdi'

const container = new Container()
  .registerValue('answer', 42)
  .registerAsyncFactory('name', async () => 'InferDI', [])

declare const key: string | symbol

if (key === 'answer' || key === 'name') {
  await container.getAsync(key)
}
```

`.has()` returns a boolean for runtime registration. A child can observe a late parent registration through `.has()` even though its static graph has no such key.

## Lifetime in the Type

Each entry records its lifetime. A singleton cannot capture a scoped or transient dependency:

```ts twoslash
// @errors: 2345
import { Container } from '@inferdi/inferdi'

class RequestContext {
  readonly requestId = 'req-1'
}

class UserService {
  constructor(readonly request: RequestContext) {}
}

new Container()
  .registerClass('request', RequestContext, [], 'scoped')
  .registerClass('users', UserService, ['request'], 'singleton') // [!code error]
```

Development checks synchronous cycles and lifetime violations within the same tree, including cached short-lived values. It rejects synchronous access to declarative async registrations. Use `getAsync()` for those services.

## Readiness and Async Status

Scope inputs and declarative async dependencies also change which keys are ready and whether they resolve through `.get()` or `.getAsync()`:

```ts twoslash
// @errors: 2345
import { Container } from '@inferdi/inferdi'

type RequestContext = { requestId: string }

class Database {
  query() {}
}

class Handler {
  constructor(request: RequestContext, database: Database) {}
}

const root = new Container()
  .declareScopeInputs<{ request: RequestContext }>()
  .registerAsyncFactory('database', async () => new Database(), [])
  .registerClass('handler', Handler, ['request', 'database'], 'scoped')

root.getAsync('handler') // [!code error]

const scope = root.createScope({ request: { requestId: 'req-1' } })
scope.get('handler') // [!code error]

const handler = await scope.getAsync('handler')
//    ^?
```

The root lacks `request`, and the ready `handler` remains async because it depends on `database`. Continue with [Scope Inputs](./scope-inputs) and [Async Dependencies](./async-dependencies).
