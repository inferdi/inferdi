import type {Container as Contract, DependenciesMap} from './Contract.ts'
import {Container as Runtime} from './production-runtime.ts'

type Constructor = {
  new <T extends DependenciesMap = Record<never, never>, FullAccess extends boolean = true>(
    ...args: ConstructorParameters<typeof Contract<T, FullAccess, false, false>>
  ): Contract<T, FullAccess, false, false>
}

export const Container: Constructor = Runtime as unknown as Constructor
export type Container<
  T extends DependenciesMap = Record<never, never>,
  FullAccess extends boolean = true,
  InScope extends boolean = boolean
> = Contract<T, FullAccess, false, InScope>

export namespace Container {
  export type Scope<T extends DependenciesMap> = Contract<T, true, false, true>
  export type KeyReservation<K extends string | symbol> = Contract.KeyReservation<K>
  export type ReadyKeys<C> = Contract.ReadyKeys<C>
  export type SyncReadyKeys<C> = Contract.SyncReadyKeys<C>
  export type Resolve<C> = Contract.Resolve<C>
  export type ResolveUnwrapped<C> = Contract.ResolveUnwrapped<C>
  export type UnwrappedValue<C, K extends keyof Resolve<C>> = Contract.UnwrappedValue<C, K>
  export type Providers<C> = Contract.Providers<C>
}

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
