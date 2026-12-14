'use client'

/**
 * Committed, React-owned InferDI scopes.
 *
 * @module
 */

import {
  createElement,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ComponentType,
  type Key,
  type ReactNode
} from 'react'
import type {Container} from '@inferdi/inferdi'
import {inferdiReact, type InferdiReactBinding} from './index.ts'

type GraphOf<C> = C extends Container<infer Graph> ? Graph : never

// Defer inference to the factory, using a conditional supported by TypeScript 5.2.
type FromFactory<T> = [T][T extends unknown ? 0 : never]

type ChildScope<C extends Container<GraphOf<C>>> =
  [C] extends [Container.Scope<GraphOf<C>>] ? unknown : never

interface ScopeProviderBaseProps {
  readonly children?: ReactNode
  readonly fallback?: ReactNode
}

type ScopeProviderProps<Input> = [Input] extends [void]
  ? ScopeProviderBaseProps & {
      readonly input?: never
      readonly scopeKey?: Key
    }
  : ScopeProviderBaseProps & {
      readonly input: Input
      readonly scopeKey: Key
    }

/** Synchronous creation and optional cleanup error reporting for a managed scope. */
export interface InferdiReactScopeOptions<
  Parent extends Container<GraphOf<Parent>>,
  Scope extends Container<GraphOf<Scope>>,
  Input
> {
  readonly createScope: (parent: Parent, input: Input) => Scope & ChildScope<FromFactory<Scope>>
  readonly onDisposeError?: (
    error: unknown,
    scope: FromFactory<Scope>,
    input: FromFactory<Input>
  ) => undefined
}

/** A service binding with a provider that creates and disposes child scopes. */
export interface InferdiReactScopeBinding<
  Scope extends Container<GraphOf<Scope>>,
  Input
> extends InferdiReactBinding<Scope> {
  readonly ScopeProvider: ComponentType<ScopeProviderProps<Input>>
}

interface ChildOwner {
  readonly cancel: () => void
  readonly done: Promise<void>
}

interface OwnerRecord {
  readonly children: Set<ChildOwner>
}

// Structural copies keep the original context reader, even when the binding object changes.
const ownersByBinding = new WeakMap<object, WeakMap<object, OwnerRecord>>()
const ownedScopes = new WeakSet<object>()

interface Generation<Parent> {
  readonly parent: Parent
  readonly scopeKey: Key | undefined
  active: boolean
}

type ScopeState<Parent, Scope> =
  | {readonly generation: Generation<Parent>; readonly status: 'ready'; readonly scope: Scope}
  | {readonly generation: Generation<Parent>; readonly status: 'error'; readonly error: unknown}

function safeLog(error: unknown): void {
  try {
    console.error(error)
  } catch {}
}

function createDeferred(): {readonly promise: Promise<void>; readonly resolve: () => void} {
  let resolve!: () => void
  const promise = new Promise<void>((next) => {
    resolve = next
  })
  return {promise, resolve}
}

/**
 * Creates a binding whose ScopeProvider owns a fresh child for each committed
 * parent and scopeKey. Replacement waits for disposal, including descendants.
 */
export function inferdiReactScope<
  Parent extends Container<GraphOf<Parent>>,
  Scope extends Container<GraphOf<Scope>>,
  Input = void
>(
  parentBinding: InferdiReactBinding<Parent>,
  {createScope, onDisposeError}: InferdiReactScopeOptions<Parent, Scope, Input>
): InferdiReactScopeBinding<Scope, Input> {
  const childBinding = inferdiReact<Scope>()
  const owners = new WeakMap<object, OwnerRecord>()
  const parentOwners = ownersByBinding.get(parentBinding.useContainer)

  function ScopeProvider({scopeKey, input, fallback, children}: ScopeProviderProps<Input>) {
    const parent = parentBinding.useContainer()
    const [state, setState] = useState<ScopeState<Parent, Scope> | null>(null)
    const current = useRef<Generation<Parent> | null>(null)
    const tail = useRef<Promise<void> | null>(null)
    const readCommitted = useEffectEvent(() => ({parent, scopeKey, input: input as Input}))

    useEffect(() => {
      const {promise: done, resolve: settle} = createDeferred()
      const previous = tail.current
      const generation: Generation<Parent> = {parent, scopeKey, active: true}
      tail.current = done
      current.current = generation
      const parentOwner = parentOwners?.get(parent)
      let cleanup: (() => void) | undefined

      const cancel = () => {
        if (!generation.active) return
        generation.active = false
        current.current = null
        setState(null)
        cleanup?.()
      }
      const link = {cancel, done}
      parentOwner?.children.add(link)

      const finish = () => {
        parentOwner?.children.delete(link)
        settle()
      }

      const dispose = async (scope: Scope, scopeInput: Input, owner: OwnerRecord) => {
        if (owner.children.size !== 0) {
          const descendants = [...owner.children]
          for (const descendant of descendants) descendant.cancel()
          await Promise.all(descendants.map((descendant) => descendant.done))
        }

        owners.delete(scope)
        try {
          await scope.dispose()
        } catch (error) {
          if (onDisposeError === undefined) {
            safeLog(error)
          } else {
            try {
              onDisposeError(error, scope, scopeInput)
            } catch (handlerError) {
              safeLog(new AggregateError([error, handlerError]))
            }
          }
        } finally {
          ownedScopes.delete(scope)
          finish()
        }
      }

      const start = () => {
        // Cancellation still waits for the previous generation before releasing its place in the queue
        if (!generation.active) {
          finish()
          return
        }

        // A commit can update the Effect Event before passive cleanup cancels this generation.
        const committed = readCommitted()
        if (committed.parent !== parent || !Object.is(committed.scopeKey, scopeKey)) {
          finish()
          return
        }

        const scopeInput = committed.input
        let scope: Scope
        try {
          scope = createScope(parent, scopeInput)

          if (Object.is(scope, parent) || scope.disposed || ownedScopes.has(scope)) {
            throw new Error('@inferdi/react/scopes: createScope must return a new child container')
          }
        } catch (error) {
          setState({generation, status: 'error', error})
          finish()
          return
        }

        const owner: OwnerRecord = {children: new Set()}
        ownedScopes.add(scope)
        owners.set(scope, owner)
        cleanup = () => { void dispose(scope, scopeInput, owner) }
        setState({generation, status: 'ready', scope})
      }

      if (previous === null) start()
      else void previous.then(start)

      return cancel
    }, [parent, scopeKey])

    if (
      state === null ||
      !state.generation.active ||
      state.generation.parent !== parent ||
      !Object.is(state.generation.scopeKey, scopeKey) ||
      current.current !== state.generation
    ) {
      return fallback ?? null
    }

    if (state.status === 'error') throw state.error
    return createElement(
      childBinding.Provider,
      {container: state.scope},
      children
    )
  }

  const binding: InferdiReactScopeBinding<Scope, Input> = {...childBinding, ScopeProvider}
  ownersByBinding.set(binding.useContainer, owners)
  return binding
}
