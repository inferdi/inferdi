# Scopes and Disposal

A scope gives a unit of work its own cache for scoped services. It inherits registrations and supplied inputs from its ancestors. Each scope owns its own cached scoped resources and has a separate teardown boundary.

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

`db` is a root singleton. The request is an application-owned scope input, while `handler` is created and owned by the request scope.

Resolve `scoped` services in the child returned by `createScope()`. Development reports a root read with `SCOPE_REQUIRED`. A parent or intermediate scope can still register a free key while descendants are alive.

Development rejects collisions with existing registrations or supplied scope inputs, including conflicts introduced by late ancestor registrations. Production assumes a valid graph.

## Scope Inputs

Scope inputs represent external values that exist only when you open a scope, such as a request, authentication context, tenant, or job payload. Declare them once and provide any required subset through `createScope(inputs)`:

```ts
const root = new Container()
  .declareScopeInputs<{request: RequestContext}>()
  .registerClass('service', RequestService, ['request'], 'scoped')

await using scope = root.createScope({request})
scope.get('service')
```

The container type tracks which inputs have been provided and hides dependent services until they are ready. See [Scope Inputs](./scope-inputs) for named profiles, nested refinement, deps-aware factories, reusable types, and input validation rules.

## Ownership

Ownership depends on the registration kind, not simply on which code called a constructor.

| Value | Owner and cleanup |
| --- | --- |
| Singleton factory or class result | The container that owns the registration |
| Scoped factory or class result | The scope that resolves and caches it |
| Transient factory or class result | Caller; InferDI does not retain it for disposal |
| `registerValue` value | Application |
| `.override()` value | Application or test fixture |
| Scope input | Code that opens the scope |

Resolve only while the scope and all of its ancestors are open. Development diagnoses reads through a closed branch, including cache hits. Closing an ancestor does not close its descendants or cancel initialization that has already started. Close children at their own lifecycle boundaries, before their ancestors when possible.

## Native Resource Management

Container implements both disposal symbols:

```ts
using syncScope = root.createScope()
await using asyncScope = root.createScope()
```

Use `await using` or `await container.dispose()` when any owned resource may be async.

Synchronous teardown uses `Symbol.dispose` and `.dispose()`. Async-only methods require asynchronous teardown.

## Disposal Protocol

Asynchronous teardown releases owned instances in reverse creation order and checks disposal methods in this order.

1. `Symbol.asyncDispose`
2. `Symbol.dispose`
3. `.dispose()`

If multiple disposers fail, InferDI collects them in an `AggregateError` so one bad cleanup does not prevent later resources from closing.

Async disposal observes every cached initialization before awaiting them. Once they settle, resources are released in reverse order of first ownership. Aliases of the same resource are released once.

Start teardown at the container’s lifecycle boundary. `dispose()` rejects during the synchronous part of cached service creation or an owned disposer, and when a factory or disposer returns the owner’s active disposal Promise directly. `[Symbol.dispose]()` throws during synchronous creation on an open container. A callback that waits for its own teardown after an asynchronous boundary can still deadlock.

Async disposal is local and idempotent. Concurrent calls share the in-flight Promise. One disposable resource can belong to only one cache owner. Within that owner, aliases are released once, in reverse order of first creation.
