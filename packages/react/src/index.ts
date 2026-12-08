'use client'

/**
 * React 19 contexts and service hooks for InferDI.
 *
 * @module
 */

import {
  createContext,
  createElement,
  use,
  useContext,
  type ReactNode
} from 'react'
import type {Container} from '@inferdi/inferdi'

/** Extracts the exact graph carried by a concrete InferDI container. */
type InferdiGraphOf<C> =
  C extends Container<infer Graph> ? Graph : never

/** Resolves the service value associated with a graph key. */
type InferdiService<
  C extends Container<InferdiGraphOf<C>>,
  K extends keyof Container.Resolve<C>
> = Container.Resolve<C>[K]

type EntryLifetime<Entry> =
  Entry extends {readonly lifetime: infer Lifetime} ? Lifetime : never

/** Ready synchronous singleton and scoped keys safe to read during render. */
export type InferdiStableSyncKey<
  C extends Container<InferdiGraphOf<C>>
> = {
  [K in Container.SyncReadyKeys<C>]:
    'transient' extends EntryLifetime<InferdiGraphOf<C>[K]> ? never : K
}[Container.SyncReadyKeys<C>]

/** Ready async-capable singleton and scoped keys safe to read with Suspense. */
export type InferdiStableAsyncKey<
  C extends Container<InferdiGraphOf<C>>
> = {
  [K in Container.ReadyKeys<C>]:
    'transient' extends EntryLifetime<InferdiGraphOf<C>[K]>
      ? never
      : Extract<
          InferdiGraphOf<C>[K],
          {readonly async: true}
        > extends never
        ? never
        : K
}[Container.ReadyKeys<C>]

/** Props for an externally owned container provider. */
interface InferdiProviderProps<
  C extends Container<InferdiGraphOf<C>>
> {
  readonly container: C
  readonly children?: ReactNode
}

/** React context and hooks bound to one exact InferDI container type-state. */
export interface InferdiReactBinding<
  C extends Container<InferdiGraphOf<C>>
> {
  readonly Provider: (props: InferdiProviderProps<C>) => ReactNode
  readonly useContainer: () => C

  readonly useService: <K extends InferdiStableSyncKey<C>>(
    key: K
  ) => InferdiService<C, K>

  readonly useAsyncService: <K extends InferdiStableAsyncKey<C>>(
    key: K
  ) => Awaited<InferdiService<C, K>>

  readonly useAsyncServices: <
    const Keys extends readonly InferdiStableAsyncKey<C>[]
  >(
    ...keys: Keys
  ) => {
    readonly [I in keyof Keys]:
      Keys[I] extends InferdiStableAsyncKey<C>
        ? Awaited<InferdiService<C, Keys[I]>>
        : never
  }
}

/**
 * Creates a React binding for one exact InferDI container type-state.
 * Declare bindings at module scope so their context and component identities
 * remain stable.
 *
 * @example
 * ```tsx
 * const AppDI = inferdiReact<AppContainer>()
 *
 * <AppDI.Provider container={container}>
 *   <App />
 * </AppDI.Provider>
 * ```
 */
export function inferdiReact<
  C extends Container<InferdiGraphOf<C>>
>(): InferdiReactBinding<C> {
  const Context = createContext<C | null>(null)
  const promiseCache = new WeakMap<C, Map<InferdiStableAsyncKey<C>, Promise<unknown>>>()

  function Provider({container, children}: InferdiProviderProps<C>) {
    return createElement(Context.Provider, {value: container}, children)
  }

  function useContainer(): C {
    const container = useContext(Context)
    if (container === null) {
      throw new Error('@inferdi/react: no matching Provider found for this binding')
    }
    return container
  }

  function getStablePromise<K extends InferdiStableAsyncKey<C>>(
    container: C,
    key: K
  ): Promise<Awaited<InferdiService<C, K>>> {
    let byKey = promiseCache.get(container)
    if (byKey === undefined) {
      byKey = new Map()
      promiseCache.set(container, byKey)
    }

    let promise = byKey.get(key)
    if (promise !== undefined) {
      // The Promise may have settled before an external owner closed the container.
      if (container.disposed) {
        throw new Error(`@inferdi/react: cannot read "${String(key)}" from a disposed container`)
      }
    } else {
      promise = container.getAsync(key as never) as Promise<unknown>
      void promise.catch(() => {})
      byKey.set(key, promise)
    }

    return promise as Promise<Awaited<InferdiService<C, K>>>
  }

  function useService<K extends InferdiStableSyncKey<C>>(
    key: K
  ): InferdiService<C, K> {
    const container = useContainer()
    return container.get(key as never) as unknown as InferdiService<C, K>
  }

  function useAsyncService<K extends InferdiStableAsyncKey<C>>(
    key: K
  ): Awaited<InferdiService<C, K>> {
    const container = useContainer()
    return use(getStablePromise(container, key))
  }

  function useAsyncServices<
    const Keys extends readonly InferdiStableAsyncKey<C>[]
  >(...keys: Keys): {
    readonly [I in keyof Keys]:
      Keys[I] extends InferdiStableAsyncKey<C>
        ? Awaited<InferdiService<C, Keys[I]>>
        : never
  } {
    const container = useContainer()
    const promises: Promise<unknown>[] = []
    const values: unknown[] = []

    for (const key of keys) {
      promises.push(getStablePromise(container, key))
    }
    for (const promise of promises) {
      values.push(use(promise))
    }

    return values as {
      readonly [I in keyof Keys]:
        Keys[I] extends InferdiStableAsyncKey<C>
          ? Awaited<InferdiService<C, Keys[I]>>
          : never
    }
  }

  return {
    Provider,
    useContainer,
    useService,
    useAsyncService,
    useAsyncServices
  }
}
