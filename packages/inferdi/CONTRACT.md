# InferDI 7 container contract

The reference is the working-tree implementation in `src/Container.ts` before
the runtime split, checked by default. The public declarations, package
examples and runtime suites define the contract together. The former fast
option is useful as a performance baseline for fixed graphs.

| Capability | Public behavior and type guarantee | Reference diagnostics and mode differences |
| --- | --- | --- |
| Value registration | A singleton returns the supplied value by identity, including explicit `undefined` and Promise values. The application owns it. A fluent call widens the same object. | Both modes reject visible duplicate keys, including inputs, before changing the graph. |
| Constructor registration | Positional readonly tuple checked for arity, assignability, lifetime and async state. Zero to seven arguments use direct calls. Deferred arguments retain their registration-time order and keys. | Both modes reject invalid positional keys. Checked resolution detects missing keys, cycles, and lifetime violations. Fast trusts lifetime and cycle invariants. |
| Closure factory | Called with the resolving container. A singleton uses its registration owner, while scoped and transient services use the requesting scope. Types filter dependencies by lifetime. A Promise return is a synchronous service value. | Checked catches synchronous cycles and cold lifetime violations. Warm reads and arbitrary reads after `await` bypass those checks. |
| Factory with dependency tuple | The tuple narrows the synchronous resolver and propagates readiness. The callback still reads on demand and receives a read-only object with `get` and `has`. An unused dependency has no creation side effect. | The reference enforces the selected keys in types. Each runtime reader is restricted to read methods. |
| Declarative async factory and async class | Async positions are classified and snapshotted at registration. Read dependencies left to right synchronously, join async positions concurrently, then invoke user code. Promise-valued synchronous arguments retain identity. Singleton and scoped requests share the exact cached Promise, including rejection. Sync preflight failure commits no consumer cache entry. | Both modes turn synchronous `getAsync` failures into rejections. The reference permits cast-based `get` of an async registration. Checked validates the sync prelude. |
| Lazy and async lazy | Each read creates a fresh wrapper that captures the requesting scope and defers its target. The target controls mode, lifetime, identity and ownership. Only singleton-target companions are singleton-safe. | Primary and companion keys are checked atomically in both modes. After the captured scope is disposed, the wrapper reports resolution failure. |
| Singleton, scoped, transient | Singleton cache/ownership belongs to the declaring scope. Scoped values cache per requesting scope, with root-scoped resolution rejected by the checked reference. Transients re-run on every resolve and belong to the caller. | Fast flattens scopes and mirrors delegated singleton hits under a fixed-graph contract. Checked retains the exact chain and supports local singleton registration. |
| Scope inputs and readiness | Declaration is type-only. Finite required string/symbol keys can be supplied in subsets. Each scope shallow-snapshots its own enumerable inputs, inherits supplied values, preserves explicit undefined and keeps application ownership. Readiness propagates to dependents. `has` reports registrations only. | Both modes reject visible registrations and repeated input provisioning. Checked also detects late ancestor conflicts before cold inherited scoped/transient creation. Runtime cannot recover erased declarations or distinguish an absent input from another missing key. |
| Modules | Named requirements check value assignability, exact lifetime, async state, managed-lazy state, input identity and readiness. Outputs widen the concrete graph and retain supplied inputs and possible-key reservations. The module and its fluent calls use the same restricted view. Module closure factories receive read-only readers. | Both modes reject a foreign result, hidden duplicate writes and override/input provision via captured containers in the active tree. Requirement types and declared output lists are erased. |
| Literal, symbol and dynamic keys | Literal and unique symbol keys add known entries. Union, broad and template-pattern keys reserve all candidates for collision checks, but register one actual key. `has(string \| symbol)` returns a boolean with no resolution or readiness claim. | Both modes reject collisions for actual visible keys and stringify symbols in errors. |
| Scope inheritance and mutation | Children retain local caches and observe late free keys added by parents, including an intermediate scope. Siblings can independently register the same free key. Cached values stay stable across unrelated mutations. | Checked supports these operations. Fast requires registration and overrides before activation and ignores local intermediate registrations when resolving from descendants. |
| Override | Test-only scope-local replacement keeps original mode and lifetime, including lazy eligibility. The mock is externally owned. Apply before app resolution. | Reference rejects missing keys, disposed containers and existing local cache entries. It allows overrides after a transient or checked delegated singleton resolve. Application declarations remove this operation. |
| Teardown and errors | Close only local cached factory/class results, deduplicated in first-creation order and disposed LIFO. Await pending initializations together, preserve aliases and error identity, report multiple failures in order, and prefer async symbol, sync symbol, then plain dispose. Concurrent asynchronous teardown shares the in-flight Promise. | Both modes reject disposal during synchronous cached creation and guard reentrant waits. Sync teardown reports cached Promises and Promise-returning plain disposers. Both clear state and detach the parent before invoking user cleanup. Fast additionally requires child-before-ancestor disposal. |

A correct graph preserves synchronous `get()`, service and Promise identity,
user-code ordering, and disposal ownership across runtimes. Production's
cache hit starts with one `Map.get()`. Its gzip target is 3,325 bytes.
Development can inspect cached reads. The contract permits diagnostics to
differ for invalid graphs.

## Verification sequence

- Capture reference test and size results. Run a shared acceptance matrix against
  the reference and both candidates while the package root still loads the reference.
- Compare scope lookup, registration, async invocation, and constructor variants
  on mutable and fixed graphs. Reject stale cache results before timing candidates.
- Exercise development diagnostics and nearest permitted cases. Check both public
  entry point types, source exports, emitted ESM/CJS declarations and production isolation.
- Switch the package root only after the release checks pass. Keep runtime
  conditions, adapters, examples, docs and the package test matrix in sync.
