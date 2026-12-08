import {Suspense, act} from 'react'
import {describe, expect, it, vi} from 'vitest'
import type {Container as AppContainer, AsyncSpec, Spec} from '@inferdi/inferdi'
import {Container as ProductionContainer} from '@inferdi/inferdi/production'
import {Container as DevelopmentContainer} from '@inferdi/inferdi/development'
import {inferdiReact} from '../src/index'
import {Boundary, deferred, mount, mounted} from './helpers'

describe.each([
  {runtime: 'production', Container: ProductionContainer},
  {runtime: 'development', Container: DevelopmentContainer}
])('@inferdi/react provider and service hooks ($runtime)', ({Container}) => {
  it('reports a missing provider', async () => {
    const container = new Container().registerValue('name', 'outside')
    const AppDI = inferdiReact<typeof container>()
    const errors: unknown[] = []
    function Consumer() {
      return <span>{AppDI.useContainer().get('name')}</span>
    }
    const {host, root} = mount()

    await act(async () => {
      root.render(<Boundary onError={(error) => errors.push(error)}><Consumer /></Boundary>)
    })

    expect(host.textContent).toContain('no matching Provider')
    expect(errors).toHaveLength(1)
  })

  it('uses the nearest exact container and never disposes external providers', async () => {
    const outer = new Container().registerValue('name', 'outer')
    const inner = new Container().registerValue('name', 'inner')
    const disposeOuter = vi.spyOn(outer, 'dispose')
    const disposeInner = vi.spyOn(inner, 'dispose')
    const AppDI = inferdiReact<typeof outer>()
    function Name() {
      return <span>{AppDI.useService('name')}</span>
    }
    const {host, root} = mount()

    await act(async () => {
      root.render(
        <AppDI.Provider container={outer}>
          <Name />
          <AppDI.Provider container={inner}><Name /></AppDI.Provider>
        </AppDI.Provider>
      )
    })
    expect(host.textContent).toBe('outerinner')

    await act(async () => root.render(<AppDI.Provider container={inner}><Name /></AppDI.Provider>))
    expect(host.textContent).toBe('inner')
    await act(async () => root.unmount())
    mounted.pop()
    expect(disposeOuter).not.toHaveBeenCalled()
    expect(disposeInner).not.toHaveBeenCalled()
  })

  it('resolves symbol-keyed stable services', async () => {
    const token = Symbol('service')
    const service = {ready: true}
    const container = new Container().registerValue(token, service)
    const AppDI = inferdiReact<typeof container>()
    function Consumer() {
      return <span>{String(AppDI.useService(token).ready)}</span>
    }
    const {host, root} = mount()

    await act(async () => root.render(<AppDI.Provider container={container}><Consumer /></AppDI.Provider>))
    expect(host.textContent).toBe('true')
  })

  it('suspends on one cached async service promise and exposes its value', async () => {
    const gate = deferred<string>()
    const container = new Container().registerAsyncFactory('message', () => gate.promise, [])
    const getAsync = vi.spyOn(container, 'getAsync')
    const AppDI = inferdiReact<typeof container>()
    function Message() {
      return <span>{AppDI.useAsyncService('message')}</span>
    }
    const {host, root} = mount()

    await act(async () => {
      root.render(
        <AppDI.Provider container={container}>
          <Suspense fallback={<span>loading</span>}><Message /></Suspense>
        </AppDI.Provider>
      )
    })
    expect(host.textContent).toBe('loading')
    expect(getAsync).toHaveBeenCalledTimes(1)

    await act(async () => gate.resolve('ready'))
    expect(host.textContent).toBe('ready')
    expect(getAsync).toHaveBeenCalledTimes(1)
  })

  it('caches the wrapper promise for an actual synchronous mixed key', async () => {
    const concrete = new Container().registerValue('mixed', 'sync')
    type Mixed = AppContainer<{
      mixed: Spec<string, 'singleton'> | AsyncSpec<string, 'singleton'>
    }>
    const container = concrete as unknown as Mixed
    const getAsync = vi.spyOn(container, 'getAsync')
    const MixedDI = inferdiReact<Mixed>()
    function Value() {
      return <span>{MixedDI.useAsyncService('mixed')}</span>
    }
    const {host, root} = mount()

    await act(async () => {
      root.render(<MixedDI.Provider container={container}><Suspense fallback="loading"><Value /></Suspense></MixedDI.Provider>)
    })
    await act(async () => {})
    expect(host.textContent).toBe('sync')

    await act(async () => {
      root.render(<MixedDI.Provider container={container}><Suspense fallback="loading"><Value /></Suspense></MixedDI.Provider>)
    })
    expect(getAsync).toHaveBeenCalledTimes(1)
  })

  it('surfaces an external shutdown on the next cached async read', async () => {
    const container = new Container().registerAsyncFactory('value', async () => 'ready', [])
    const DI = inferdiReact<typeof container>()
    const {host, root} = mount()
    function Value() {
      return DI.useAsyncService('value')
    }

    const render = () => (
      <DI.Provider container={container}>
        <Boundary><Suspense fallback="loading"><Value /></Suspense></Boundary>
      </DI.Provider>
    )
    await act(async () => root.render(render()))
    expect(host.textContent).toBe('ready')

    await container.dispose()
    await act(async () => root.render(render()))
    expect(host.textContent).toContain('"value" from a disposed container')
  })

  it('starts every tuple service before the first suspension', async () => {
    const first = deferred<string>()
    const second = deferred<string>()
    const starts: string[] = []
    const container = new Container()
      .registerAsyncFactory('first', () => {
        starts.push('first')
        return first.promise
      }, [])
      .registerAsyncFactory('second', () => {
        starts.push('second')
        return second.promise
      }, [])
    const AppDI = inferdiReact<typeof container>()
    function Values() {
      const [one, two] = AppDI.useAsyncServices('first', 'second')
      return <span>{one}{two}</span>
    }
    const {host, root} = mount()

    await act(async () => {
      root.render(<AppDI.Provider container={container}><Suspense fallback="loading"><Values /></Suspense></AppDI.Provider>)
    })
    expect(starts).toEqual(['first', 'second'])
    expect(host.textContent).toBe('loading')

    await act(async () => {
      first.resolve('one')
      second.resolve('two')
    })
    expect(host.textContent).toBe('onetwo')
  })

  it('reuses duplicate tuple keys and observes later rejections before React reads them', async () => {
    const first = deferred<string>()
    const laterError = new Error('later failed')
    const container = new Container()
      .registerAsyncFactory('first', () => first.promise, [])
      .registerAsyncFactory('later', async () => {
        throw laterError
      }, [])
    const getAsync = vi.spyOn(container, 'getAsync')
    const AppDI = inferdiReact<typeof container>()
    const seen: unknown[] = []
    const unhandled = vi.fn()
    window.addEventListener('unhandledrejection', unhandled)
    function Values() {
      const [one, duplicate, later] = AppDI.useAsyncServices('first', 'first', 'later')
      return <span>{one}{duplicate}{later}</span>
    }
    const {host, root} = mount()

    await act(async () => {
      root.render(
        <AppDI.Provider container={container}>
          <Boundary onError={(error) => seen.push(error)}>
            <Suspense fallback="loading"><Values /></Suspense>
          </Boundary>
        </AppDI.Provider>
      )
    })
    expect(host.textContent).toBe('loading')
    expect(getAsync.mock.calls.map(([key]) => key)).toEqual(['first', 'later'])
    expect(unhandled).not.toHaveBeenCalled()

    await act(async () => first.resolve('ready'))
    expect(host.textContent).toContain('later failed')
    expect(seen).toEqual([laterError])
    expect(unhandled).not.toHaveBeenCalled()
    window.removeEventListener('unhandledrejection', unhandled)
  })

  it('routes cached service rejection to an error boundary', async () => {
    const error = new Error('service failed')
    const container = new Container().registerAsyncFactory('service', async () => {
      throw error
    }, [])
    const AppDI = inferdiReact<typeof container>()
    const seen: unknown[] = []
    function Consumer() {
      AppDI.useAsyncService('service')
      return null
    }
    const {host, root} = mount()

    await act(async () => {
      root.render(
        <AppDI.Provider container={container}>
          <Boundary onError={(value) => seen.push(value)}>
            <Suspense fallback="loading"><Consumer /></Suspense>
          </Boundary>
        </AppDI.Provider>
      )
    })
    await act(async () => {})
    expect(host.textContent).toContain('service failed')
    expect(seen).toEqual([error])
  })

  it('observes a later tuple rejection after the suspended render is abandoned', async () => {
    const first = deferred<string>()
    const later = deferred<string>()
    const container = new Container()
      .registerAsyncFactory('first', () => first.promise, [])
      .registerAsyncFactory('later', () => later.promise, [])
    const AppDI = inferdiReact<typeof container>()
    const unhandled = vi.fn()
    window.addEventListener('unhandledrejection', unhandled)
    function Values() {
      AppDI.useAsyncServices('first', 'later')
      return null
    }
    const {root} = mount()

    await act(async () => root.render(
      <AppDI.Provider container={container}>
        <Suspense fallback="loading"><Values /></Suspense>
      </AppDI.Provider>
    ))
    await act(async () => root.unmount())
    mounted.pop()
    await act(async () => later.reject(new Error('abandoned')))
    expect(unhandled).not.toHaveBeenCalled()
    window.removeEventListener('unhandledrejection', unhandled)
  })

  it('supports empty tuples and keeps binding caches independent', async () => {
    const concrete = new Container().registerValue('mixed', 'value')
    type Mixed = AppContainer<{
      mixed: Spec<string, 'singleton'> | AsyncSpec<string, 'singleton'>
    }>
    const container = concrete as unknown as Mixed
    const FirstDI = inferdiReact<Mixed>()
    const SecondDI = inferdiReact<Mixed>()
    const getAsync = vi.spyOn(container, 'getAsync')
    function Empty() {
      return <span>{FirstDI.useAsyncServices().length}</span>
    }
    function Value() {
      return <span>{FirstDI.useAsyncService('mixed')}{SecondDI.useAsyncService('mixed')}</span>
    }
    const {host, root} = mount()

    await act(async () => {
      root.render(
        <FirstDI.Provider container={container}>
          <SecondDI.Provider container={container}>
            <Empty /><Suspense fallback="loading"><Value /></Suspense>
          </SecondDI.Provider>
        </FirstDI.Provider>
      )
    })
    await act(async () => {})
    expect(host.textContent).toBe('0valuevalue')
    expect(getAsync).toHaveBeenCalledTimes(2)
  })

  it('keeps one binding cache isolated by container identity', async () => {
    const firstConcrete = new Container().registerValue('mixed', 'first')
    const secondConcrete = new Container().registerValue('mixed', 'second')
    type Mixed = AppContainer<{
      mixed: Spec<string, 'singleton'> | AsyncSpec<string, 'singleton'>
    }>
    const first = firstConcrete as unknown as Mixed
    const second = secondConcrete as unknown as Mixed
    const firstGet = vi.spyOn(first, 'getAsync')
    const secondGet = vi.spyOn(second, 'getAsync')
    const AppDI = inferdiReact<Mixed>()
    function Value() {
      return <span>{AppDI.useAsyncService('mixed')}</span>
    }
    const {host, root} = mount()

    await act(async () => {
      root.render(<AppDI.Provider container={first}><Suspense fallback="loading"><Value /></Suspense></AppDI.Provider>)
    })
    await act(async () => {})
    expect(host.textContent).toBe('first')

    await act(async () => {
      root.render(<AppDI.Provider container={second}><Suspense fallback="loading"><Value /></Suspense></AppDI.Provider>)
    })
    await act(async () => {})
    expect(host.textContent).toBe('second')
    expect(firstGet).toHaveBeenCalledTimes(1)
    expect(secondGet).toHaveBeenCalledTimes(1)
  })
})
