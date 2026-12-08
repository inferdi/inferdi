# Errors

These are development diagnostic message examples. The message starts with a code such as `InferDI [KEY_COLLISION]` and can include the operation, service key, and resolution path. Production keeps errors needed for execution, such as a failed key lookup. Run the application graph in development to diagnose DI contract violations.

| Trigger                                       | Message shape                                                                                |
|-----------------------------------------------|----------------------------------------------------------------------------------------------|
| `.get(k)` on missing key                      | `Key "k" not found`                                                                          |
| Disposed container resolve                    | `Container is disposed (key: "k")`                                                           |
| Disposed ancestor resolve                     | `Ancestor container is disposed (key: "k")`                                                  |
| `createScope()` after dispose                 | `Cannot create scope from a disposed container`                                              |
| Registration after dispose                    | `Cannot register on a disposed container (key: "k")`                                         |
| Registration with a duplicate key | `Key "k" is already registered or supplied as a scope input` |
| Registration and its lazy companion use the same key | `Registration key and lazy key both use "k"` |
| Inherited resolution conflicts with a child registration | `Inherited resolution conflicts with local key "k"` |
| Inherited resolution conflicts with a supplied scope input | `Inherited resolution conflicts with scope input "k"` |
| Root resolves a scoped key  | `Scoped "k" cannot be resolved from the root container. Use createScope().`                  |
| Singleton lifetime violation                  | `Singleton "x" cannot depend on scoped "y"...`                                               |
| Synchronous cycle                             | `Circular dependency detected: a -> b -> a...`                                               |
| Sync dispose over async resource              | `Sync [Symbol.dispose] called on a resource whose .dispose() returned a Promise...`          |
| Sync dispose over cached async initialization | `Sync [Symbol.dispose] called on a container that cached a Promise from an async factory...` |
| Late override                                 | `Cannot override "k" because it has already been resolved...`                                |
| Override on disposed container                | `Cannot override on a disposed container (key: "k")`                                         |

During synchronous disposal, InferDI makes a best-effort attempt to observe rejections from cached native Promises and native Promises returned by a disposer it already called. A custom thenable is left unstarted.

During async disposal, a failed dependency and its dependent registrations may reject with the same `Error` object. InferDI reports that object once. Separate error objects remain separate causes in `AggregateError`, even when their messages match.

## Async Factory Cycles

Development detects synchronous cycles during preflight and can report wait cycles established by observable Promise adoption. Indirect waits across arbitrary async continuations can remain invisible, even if initialization never settles. Break the cycle by moving shared initialization into an earlier dependency.

## Adapter Cleanup Errors

Adapter cleanup errors after a response is produced are never surfaced to the client. They are routed to `onDisposeError` or the adapter's fallback sink.

Setup failures are different: the original setup error is surfaced, and any cleanup failure during setup teardown is routed to the sink without being aggregated into the surfaced error.

Development checks synchronous cycles and lifetime violations within the same tree, including cached short-lived values. It rejects synchronous access to declarative async registrations. Use `getAsync()` for those services.

A deps-aware factory’s resolver checks reads against its own registration, including retained reads after `await`. A read through a separately captured container can still be checked as a DI operation. Development may not be able to identify which asynchronous initialization requested it.
