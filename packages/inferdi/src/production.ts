/**
 * Production entry point for InferDI. Provides typed graph composition,
 * service resolution, scopes, and disposal for validated graphs.
 *
 * @module
 */

import type {Container as Contract, DependenciesMap} from './Contract.ts'
import {Container as Runtime} from './production-runtime.ts'

type Constructor = {
  /** Creates an empty root container. */
  new <T extends DependenciesMap = Record<never, never>, FullAccess extends boolean = true>(
    ...args: ConstructorParameters<typeof Contract<T, FullAccess, false, false>>
  ): Contract<T, FullAccess, false, false>
}

/** Constructs an empty production container. */
export const Container: Constructor = Runtime as unknown as Constructor

/**
 * A typed production container.
 *
 * @template T - The registered dependency graph.
 * @template FullAccess - Whether the container has full builder and lifecycle capabilities.
 * @template InScope - Whether this container is a child scope.
 */
export type Container<
  T extends DependenciesMap = Record<never, never>,
  FullAccess extends boolean = true,
  InScope extends boolean = boolean
> = Contract<T, FullAccess, false, InScope>

/** Helpers for describing and extracting container graph types. */
export namespace Container {
  /** A child scope with the given graph. */
  export type Scope<T extends DependenciesMap> = Contract<T, true, false, true>
  /** Type metadata reserving candidate keys for dynamic registrations. */
  export type KeyReservation<K extends string | symbol> = Contract.KeyReservation<K>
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
