import type {Container as Contract, DependenciesMap, DevelopmentContainer} from './Contract.ts'
import {Container as Runtime} from './development-runtime.ts'

type Constructor = {
  new <T extends DependenciesMap = Record<never, never>>(
    ...args: ConstructorParameters<typeof Contract<T>>
  ): DevelopmentContainer<T, false>
}

export const Container: Constructor = Runtime as unknown as Constructor
export type Container<
  T extends DependenciesMap = Record<never, never>,
  InScope extends boolean = boolean
> = DevelopmentContainer<T, InScope>

export namespace Container {
  export type Scope<T extends DependenciesMap> = DevelopmentContainer<T, true>
  export type KeyReservation<K extends string | symbol> = Contract.KeyReservation<K>
  export type ReadOnlyModuleOutput = Contract.ReadOnlyModuleOutput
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
