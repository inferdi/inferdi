/**
 * Development entry point for InferDI. Validates graph composition,
 * service resolution, and lifecycle operations at runtime. Includes
 * `Container.override()` for substituting dependencies in tests.
 *
 * @module
 */

import type {Container as Contract, DependenciesMap, DevelopmentContainer} from './Contract.ts'
import {Container as Runtime} from './development-runtime.ts'

type Constructor = {
  /** Creates an empty root container. */
  new <T extends DependenciesMap = Record<never, never>>(
    ...args: ConstructorParameters<typeof Contract<T>>
  ): DevelopmentContainer<T, false>
}

/** Constructs an empty development container. */
export const Container: Constructor = Runtime as unknown as Constructor

/**
 * A typed development container.
 *
 * @template T - The registered dependency graph.
 * @template InScope - Whether this container is a child scope.
 */
export type Container<
  T extends DependenciesMap = Record<never, never>,
  InScope extends boolean = boolean
> = DevelopmentContainer<T, InScope>

/** Helpers for describing and extracting container graph types. */
export namespace Container {
  /** A child scope with the given graph. */
  export type Scope<T extends DependenciesMap> = DevelopmentContainer<T, true>
  /** Type metadata reserving candidate keys for dynamic registrations. */
  export type KeyReservation<K extends string | symbol> = Contract.KeyReservation<K>
  /** Type metadata for a module output whose override type was erased. */
  export type ReadOnlyModuleOutput = Contract.ReadOnlyModuleOutput
  /** Keys ready to resolve through `getAsync()` in every container branch. */
  export type ReadyKeys<C> = Contract.ReadyKeys<C>
  /** Keys ready to resolve through `get()` in every container branch. */
  export type SyncReadyKeys<C> = Contract.SyncReadyKeys<C>
  /** A flat map of registered keys to their service types. */
  export type Resolve<C> = Contract.Resolve<C>
  /** A flat service map with managed lazy companions unwrapped to their target types. */
  export type ResolveUnwrapped<C> = Contract.ResolveUnwrapped<C>
  /** The unwrapped service type for a registered key. */
  export type UnwrappedValue<C, K extends keyof Resolve<C>> = Contract.UnwrappedValue<C, K>
  /** A map of registered keys to zero-argument functions returning their service types. */
  export type Providers<C> = Contract.Providers<C>
}

/** Shared registration, scope, and module types. */
export type {
  Lazy,
  AsyncLazy,
  DependenciesMap,
  Module,
  ModuleContainer,
  Lifetime,
  ScopeInputMap,
  Spec,
  AsyncSpec,
  SpecMap,
  LazySpec,
  AsyncLazySpec,
  WithRequirements,
  WithScope
} from './Contract.ts'
