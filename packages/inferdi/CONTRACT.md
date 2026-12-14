# InferDI 7 container contract

This contract reflects the production and development runtimes selected by the
package’s current exports. The public declarations, examples and test suites
define their shared behavior. Development diagnoses observable DI violations
within the boundary described in the [manifesto](../../MANIFESTO.md). Production
executes a validated graph. The runtimes preserve values, Promise identity, callback order, scope
visibility and ownership on valid graphs.

| Capability | Public behavior and type guarantee | Development diagnostics |
| --- | --- | --- |
| Value registration | A singleton returns the supplied value by identity, including explicit `undefined` and Promise values. The application owns it. A fluent call widens the same object. | Rejects visible duplicate keys and conflicts with existing descendant registrations or inputs. |
| Constructor registration | Positional tuples are checked for arity, assignability, lifetime and async state. For async construction, InferDI snapshots dependency keys at registration. | Validates positional keys and detects observable missing dependencies, cycles and lifetime violations. |
| Closure factory | Receives one lifetime-filtered, read-only resolver. A singleton uses its registration owner. Scoped and transient services use the requesting scope. A Promise return is a synchronous service value. | Checks observable cycles and lifetime violations, including cached reads through captured containers. |
| Factory with dependency tuple | The tuple restricts `get()` to selected dependencies and propagates readiness. `has()` remains a registration probe. The factory reads on demand. | Checks selected keys and diagnoses reads outside the declared dependencies. |
| Declarative async factory and async class | InferDI snapshots dependency keys and classifies async positions at registration. It reads dependencies left to right synchronously, joins async positions concurrently and then invokes user code. Sync Promise arguments retain identity. Singleton and scoped requests share the cached initialization Promise, including rejection. A synchronous preflight failure leaves no consumer cache entry. Both runtimes expose synchronous lookup failures through `getAsync()` as rejections. | Rejects synchronous access to declarative async services. Checks synchronous preflight cycles and wait cycles visible through Promise adoption. Indirect async waits can escape observation. |
| Lazy and async lazy | Each read creates a wrapper that captures the requesting scope and defers lookup. The target controls mode, lifetime, identity and ownership. Only singleton-target companions are singleton-safe. | Checks primary and companion keys before registration. Diagnoses a lookup through a closed branch. |
| Singleton, scoped, transient | The registration owner caches and owns singleton results. The requesting scope caches and owns scoped results. Transients run on every resolve and remain caller-owned. Resolve scoped services in a child scope. | Rejects root resolution for scoped services and checks observable lifetime and ownership violations. |
| Scope inputs and readiness | Declaration is type-only. Finite string and symbol keys can be supplied in subsets. A scope shallow-snapshots its own enumerable inputs, inherits supplied values, preserves explicit `undefined` and keeps application ownership. Readiness propagates to dependents. `has()` reports registrations only. | Rejects invalid input arguments and observable collisions. Erased input declarations limit runtime checks. |
| Modules | Named requirements check value assignability and exact graph state, including lifetime, mode, input identity, readiness and whether a child scope is required. Fluent calls use the same restricted view. The resulting graph retains its concrete refinements. | Checks that the callback returns the same restricted view and diagnoses output collisions and prohibited writes through captured containers in the active tree. Requirement types and declared output lists are erased. |
| Literal, symbol and dynamic keys | Literal and unique symbol keys add known entries. Union, broad and template-pattern keys reserve their candidates for collision checks and register a single actual key. `has()` returns a boolean with no resolution or readiness claim. | Checks collisions for actual keys and formats keys in diagnostics. |
| Scope inheritance and mutation | Existing children see late free-key registrations on ancestors. Siblings can register the same free key independently. Cached values remain stable across unrelated mutations. Closing an ancestor leaves child teardown and already-started initialization available. | Checks ancestor and descendant conflicts and diagnoses new reads through a closed branch, including cache hits. |
| Override | The development and testing entries allow scope-local replacements with the original lifetime and mode. The replacement remains externally owned. Apply overrides before graph resolution. | Rejects missing registrations, closed branches and overrides blocked by active reads, existing cache entries or observed reads from cached consumers. |
| Teardown and errors | Each container closes its own cached class and factory results. Clear local state and detach the parent before cleanup. Deduplicate resources by identity and dispose in reverse order of first creation. Asynchronous teardown shares the active Promise, awaits cached initialization, tries async symbol, sync symbol, then plain dispose, and aggregates errors. Both runtimes guard teardown during synchronous cached creation and observable self-teardown. | Reports async resources passed to synchronous teardown. |

For inferred `registerFactory` calls, an overloaded factory needs a signature
compatible with the resolver argument. A single zero-argument callback may
ignore that argument. Explicit service types use TypeScript assignment
compatibility, which can accept a different overload. A wrapper with one
signature lets TypeScript check the actual call. Bounded signature analysis can
produce `unknown`.

A Promise-valued sync service can reject before a declarative consumer receives
it, even if the remaining dependencies eventually succeed. Handle early
rejections at the source. When dependency resolution fails before invoking the
consumer, InferDI observes undelivered native Promise results from factories
and classes on a best-effort basis and preserves the original error. Supplied
values, scope inputs and overrides remain the application's responsibility.

Production's local cache hit starts with one `Map.get()`. Its gzip target is
3,325 bytes. The shared runtime suites exercise both explicit entries. The
package checks verify entry selection, ESM and CJS declarations and production
isolation.
