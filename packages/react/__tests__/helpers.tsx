import {Component, act, type ErrorInfo, type ReactNode} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, vi} from 'vitest'

type Deferred<T> = {
  readonly promise: Promise<T>
  readonly resolve: (value: T) => void
  readonly reject: (error: unknown) => void
}

export function deferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((next, fail) => {
    resolve = next
    reject = fail
  })
  return {promise, resolve, reject}
}

export class Boundary extends Component<
  {readonly children: ReactNode; readonly onError?: (error: unknown) => void},
  {readonly error: unknown}
> {
  state = {error: undefined as unknown}

  static getDerivedStateFromError(error: unknown) {
    return {error}
  }

  componentDidCatch(error: unknown, _info: ErrorInfo) {
    this.props.onError?.(error)
  }

  render() {
    return this.state.error === undefined
      ? this.props.children
      : <span data-error>{String(this.state.error)}</span>
  }
}

export const mounted: Root[] = []

export function mount() {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  mounted.push(root)
  return {host, root}
}

afterEach(async () => {
  while (mounted.length > 0) {
    const root = mounted.pop()
    await act(async () => root?.unmount())
  }
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

