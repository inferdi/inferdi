# Bad Practices

Keep the container returned by each registration and `.use()` call. An older reference points to the same runtime object but carries an older graph type. Exercise composition and teardown with `@inferdi/inferdi/development` to catch observable mistakes.

<h6 id="stale-builder-references" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

## Reusing an old builder reference

Each registration updates the runtime object and returns it with a refined graph type. Here `base` still has the empty graph type, so the duplicate call compiles. The development runtime throws `KEY_COLLISION` before changing the registration.

```ts
import { Container } from '@inferdi/inferdi/development'

const base = new Container()
const app = base.registerValue('port', 8080)
base.registerValue('port', 8081) // [!code error]
```

## Why the compiler permits it

Duplicate-key checking uses the graph type of the receiver. TypeScript rejects the same duplicate on `app`, whose type includes `port`. TypeScript cannot update the graph types of other references when a mutable object changes. Production assumes a valid graph, so the result of a duplicate registration there is unspecified.

## Keep the latest returned reference

```ts twoslash
import { Container } from '@inferdi/inferdi'

const app = new Container()
  .registerValue('port', 8080)
  .registerFactory('serverUrl', (c) => `http://localhost:${c.get('port')}`, ['port'])

app.get('serverUrl')
```

Use the result of every registration and `.use()`. In a module, register through the supplied `ModuleContainer` and return the result of the last registration. Every branch must add the same output keys. See [Modules](./modules).

Existing child scopes see free keys added to an ancestor at runtime. Their types still describe the graph they were created with, and `.has()` is a boolean registration check. Create a new scope from the refined parent reference when code needs typed access to the new key.

## Do not use `register*` as a replacement API

Choose implementations during composition and register each key once per branch. In development, a duplicate primary key, lazy companion, or supplied scope input is a collision. This includes a late ancestor registration that would conflict with a live descendant.

For test fixtures, import `Container` from `@inferdi/inferdi/testing` and apply `.override()` before resolving the graph. Use a replacement compatible with the original service type, including its lazy wrapper when applicable. A local `registerValue()` entry is already cached, so supply a different value when building the fixture. See [Testing and Overrides](./testing).

## Treating a Promise value as an async registration

A Promise returned from `registerFactory()` is a synchronous service value. A dependent constructor receives the Promise itself. For initialization that InferDI should await before passing the result to dependents, use `registerAsyncFactory()` with explicit dependencies and resolve through `getAsync()`. See [Async Dependencies](./async-dependencies).

## Service Locator in Business Logic

Passing a container into a domain service hides its real dependencies and moves missing-key failures to the call site. Pass the service itself instead:

```ts
class UserController {
  constructor(
    private readonly container: AppContainer // [!code --]
    private readonly users: UserRepo // [!code ++]
  ) {}

  show(id: string) {
    return this.container.get('users').find(id) // [!code --]
    return this.users.find(id) // [!code ++]
  }
}
```

Declare dependencies in constructor or factory tuples. When assembly needs a resolver-aware factory, use the resolver supplied to the callback. A container captured from an outer scope can read from the wrong request scope and hides the dependency from the graph type.

## Global Request Scope

A mutable global scope can leak one request's values into another concurrent request. Create and close the scope inside the request boundary:

```ts
let currentScope = root.createScope({ request }) // [!code warning]

async function handle(request: Request) {
  const scope = root.createScope({ request }) // [!code focus]
  try {
    const handler = await scope.getAsync('handler')
    return await handler.run()
  } finally {
    await scope.dispose()
  }
}
```

If a stream or background task uses scoped services after the handler returns, keep the scope open until that work completes. Follow the [adapter’s lifecycle](../adapters/) when transferring cleanup to the application.

## Erasing the Concrete Container Type

An annotation such as `Container` discards the accumulated graph state. Let the builder return type be inferred and derive aliases from it:

```ts
const buildContainer = (): Container => new Container() // [!code --]
const buildContainer = () => new Container() // [!code ++]
  .registerClass('users', UserRepo, [])

type AppContainer = ReturnType<typeof buildContainer>
```

Use `ReturnType` on a concrete builder or scope-opening function. For a named module, `satisfies Module<Requirements, Provides>` checks the public interface and preserves the inferred types needed for test overrides. See [named modules](./modules).

## Losing Ownership

Creating a scope without a matching cleanup path leaks owned scoped instances. Put cleanup at the same lifecycle boundary as creation:

```ts
async function handle(request: Request) {
  const scope = root.createScope({ request }) // [!code --]
  await using scope = root.createScope({ request }) // [!code ++]
  const handler = await scope.getAsync('handler')
  return await handler.run()
}
```

Use `await using` or `try/finally` with `await scope.dispose()` when owned services can initialize or clean up asynchronously. Let the scope’s caller start disposal after the work completes. A factory or disposer waiting for its own owner’s teardown can deadlock.

Close child scopes individually before their ancestors at shutdown. Closing a parent leaves each child responsible for its own cleanup. New resolutions through that branch violate the contract, even for cached child services. A disposable factory or class result can have only one cache owner. Values, overrides, scope inputs, and transient results remain caller-owned. See [Scopes and Disposal](./scopes).
