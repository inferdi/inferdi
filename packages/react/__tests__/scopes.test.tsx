import {Activity, StrictMode, Suspense, act, memo, startTransition, useEffect, useLayoutEffect} from 'react'
import {describe, expect, it, vi} from 'vitest'
import {Container as ProductionContainer} from '@inferdi/inferdi/production'
import {Container as DevelopmentContainer} from '@inferdi/inferdi/development'
import {inferdiReact} from '../src/index'
import {inferdiReactScope} from '../src/scopes.ts'
import {Boundary, deferred, mount, mounted} from './helpers'

function withDisposal<Scope extends {dispose(): Promise<void>}>(
  scope: Scope,
  beforeDispose: () => void | Promise<void>
): Scope {
  const dispose = scope.dispose.bind(scope)
  vi.spyOn(scope, 'dispose').mockImplementation(async () => {
    try {
      await beforeDispose()
    } finally {
      await dispose()
    }
  })
  return scope
}

describe.each([
  {runtime: 'production', Container: ProductionContainer},
  {runtime: 'development', Container: DevelopmentContainer}
])('@inferdi/react managed scopes ($runtime)', ({Container}) => {
  it('creates and disposes an explicitly created child scope', async () => {
    const parent = new Container()
    const scope = parent.createScope()
    const createScope = vi.spyOn(parent, 'createScope').mockReturnValue(scope)
    const dispose = vi.spyOn(scope, 'dispose')
    const ParentDI = inferdiReact<typeof parent>()
    const ChildDI = inferdiReactScope(ParentDI, {createScope: (container) => container.createScope()})
    const {host, root} = mount()

    await act(async () => root.render(
      <ParentDI.Provider container={parent}>
        <ChildDI.ScopeProvider fallback="loading"><span>child</span></ChildDI.ScopeProvider>
      </ParentDI.Provider>
    ))
    expect(host.textContent).toBe('child')
    expect(createScope).toHaveBeenCalledTimes(1)

    await act(async () => root.unmount())
    mounted.pop()
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('creates after commit, snapshots input, and ignores input-only changes', async () => {
    const parent = new Container().registerValue('root', true)
    const ParentDI = inferdiReact<typeof parent>()
    const create = vi.fn((_parent: typeof parent, input: {name: string}) =>
      new Container().registerValue('name', input.name)
    )
    const ChildDI = inferdiReactScope(ParentDI, {createScope: create})
    function Child() {
      return <span>{ChildDI.useService('name')}</span>
    }
    const {host, root} = mount()

    await act(async () => {
      root.render(
        <ParentDI.Provider container={parent}>
          <ChildDI.ScopeProvider input={{name: 'first'}} scopeKey="same" fallback="loading">
            <Child />
          </ChildDI.ScopeProvider>
        </ParentDI.Provider>
      )
      expect(create).not.toHaveBeenCalled()
    })
    expect(host.textContent).toBe('first')

    await act(async () => {
      root.render(
        <ParentDI.Provider container={parent}>
          <ChildDI.ScopeProvider input={{name: 'second'}} scopeKey="same" fallback="loading">
            <Child />
          </ChildDI.ScopeProvider>
        </ParentDI.Provider>
      )
    })
    expect(host.textContent).toBe('first')
    expect(create).toHaveBeenCalledTimes(1)
  })

  it.each([false, true])('starts the latest committed generation only if mounted (unmount = %s)', async (unmount) => {
    const parent = new Container()
    const ParentDI = inferdiReact<typeof parent>()
    const firstDisposal = deferred()
    const events: string[] = []
    const ChildDI = inferdiReactScope(ParentDI, {
      createScope: (_parent, input: {key: string; value: string}) => {
        events.push(`create:${input.key}:${input.value}`)
        return withDisposal(new Container().registerValue('value', input.value), async () => {
          events.push(`dispose:${input.key}`)
          if (input.key === 'a') await firstDisposal.promise
          events.push(`disposed:${input.key}`)
        })
      }
    })
    const {host, root} = mount()
    const render = (key: string, value: string) => (
      <ParentDI.Provider container={parent}>
        <ChildDI.ScopeProvider input={{key, value}} scopeKey={key} fallback="loading">
          <span>ready</span>
        </ChildDI.ScopeProvider>
      </ParentDI.Provider>
    )

    await act(async () => root.render(render('a', 'first')))
    expect(host.textContent).toBe('ready')
    await act(async () => root.render(render('b', 'stale')))
    await act(async () => root.render(render('c', 'initial')))
    await act(async () => root.render(render('c', 'current')))
    expect(host.textContent).toBe('loading')
    expect(events).not.toContain('create:b:stale')
    expect(events).not.toContain('create:c:current')

    if (unmount) {
      await act(async () => root.unmount())
      mounted.pop()
    }
    await act(async () => firstDisposal.resolve())
    const expected = ['create:a:first', 'dispose:a', 'disposed:a']
    if (!unmount) expected.push('create:c:current')
    expect(events).toEqual(expected)
    expect(host.textContent).toBe(unmount ? '' : 'ready')
  })

  it.each(['parent', 'scopeKey'])('invalidates a queued factory when %s commits before passive cleanup', async (change) => {
    const parent = new Container()
    const otherParent = new Container()
    const ParentDI = inferdiReact<typeof parent>()
    const gate = deferred()
    const nextReady = deferred()
    const creates: string[] = []
    const ChildDI = inferdiReactScope(ParentDI, {
      createScope: (_parent, input: {value: string}) => {
        creates.push(input.value)
        return withDisposal(new Container(), () => input.value === 'a' ? gate.promise : undefined)
      }
    })
    function ReleaseOnCommit({value}: {value: string}) {
      useLayoutEffect(() => {
        if (value === 'c') gate.resolve()
      }, [value])
      return null
    }
    function Ready() {
      useEffect(() => {
        if (creates.at(-1) === 'c') nextReady.resolve()
      }, [])
      return null
    }
    const {root} = mount()
    const render = (value: string) => (
      <ParentDI.Provider container={value === 'c' && change === 'parent' ? otherParent : parent}>
        <ReleaseOnCommit value={value} />
        <ChildDI.ScopeProvider input={{value}} scopeKey={value === 'c' && change === 'parent' ? 'b' : value}>
          <Ready />
        </ChildDI.ScopeProvider>
      </ParentDI.Provider>
    )
    await act(async () => root.render(render('a')))
    await act(async () => root.render(render('b')))

    const reactEnvironment = globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT: boolean}
    reactEnvironment.IS_REACT_ACT_ENVIRONMENT = false
    try {
      startTransition(() => root.render(render('c')))
      await nextReady.promise
    } finally {
      reactEnvironment.IS_REACT_ACT_ENVIRONMENT = true
    }

    expect(creates).toEqual(['a', 'c'])
  })

  it('replaces a scope when the parent identity changes', async () => {
    const firstParent = new Container().registerValue('parent', 'first')
    const secondParent = new Container().registerValue('parent', 'second')
    const ParentDI = inferdiReact<typeof firstParent>()
    const events: string[] = []
    const ChildDI = inferdiReactScope(ParentDI, {
      createScope: (parent) => {
        const name = parent.get('parent')
        events.push(`create:${name}`)
        return withDisposal(new Container().registerValue('name', name), () => {
          events.push(`dispose:${name}`)
        })
      }
    })
    function Child() {
      return <span>{ChildDI.useService('name')}</span>
    }
    const {host, root} = mount()
    const render = (parent: typeof firstParent) => (
      <ParentDI.Provider container={parent}>
        <ChildDI.ScopeProvider fallback="loading"><Child /></ChildDI.ScopeProvider>
      </ParentDI.Provider>
    )

    await act(async () => root.render(render(firstParent)))
    expect(host.textContent).toBe('first')
    await act(async () => root.render(render(secondParent)))
    expect(host.textContent).toBe('second')
    expect(events).toEqual(['create:first', 'dispose:first', 'create:second'])
  })

  it('routes synchronous disposal-handler failures and keeps the next scope moving', async () => {
    const parent = new Container()
    const ParentDI = inferdiReact<typeof parent>()
    const disposalError = new Error('dispose failed')
    const handlerError = new Error('handler failed')
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const creates: string[] = []
    const ChildDI = inferdiReactScope(ParentDI, {
      createScope: (_parent, input: {key: string}) => {
        creates.push(input.key)
        return withDisposal(new Container(), () => {
          throw disposalError
        })
      },
      onDisposeError: () => {
        throw handlerError
      }
    })
    const {root} = mount()
    const render = (key: string) => (
      <ParentDI.Provider container={parent}>
        <ChildDI.ScopeProvider input={{key}} scopeKey={key}><span>child</span></ChildDI.ScopeProvider>
      </ParentDI.Provider>
    )

    await act(async () => root.render(render('a')))
    await act(async () => root.render(render('b')))
    expect(creates).toEqual(['a', 'b'])
    expect((log.mock.calls[0]?.[0] as AggregateError).errors).toEqual([
      disposalError,
      handlerError
    ])
  })

  it.each([false, true])('disposes managed descendants before their ancestor (copied binding %s)', async copy => {
    const rootContainer = new Container()
    const RootDI = inferdiReact<typeof rootContainer>()
    const events: string[] = []
    const childDisposal = deferred()
    const ParentScopeDI = inferdiReactScope(RootDI, {
      createScope: (owner) => {
        events.push('create:parent')
        return withDisposal(owner.createScope(), () => {
          events.push('dispose:parent')
        })
      }
    })
    const ChildScopeDI = inferdiReactScope(copy ? {...ParentScopeDI} : ParentScopeDI, {
      createScope: (owner) => {
        events.push('create:child')
        return withDisposal(owner.createScope(), async () => {
          await childDisposal.promise
          events.push('dispose:child')
        })
      }
    })
    const {root} = mount()

    await act(async () => root.render(
      <RootDI.Provider container={rootContainer}>
        <ParentScopeDI.ScopeProvider>
          <ChildScopeDI.ScopeProvider fallback="loading"><span>child</span></ChildScopeDI.ScopeProvider>
        </ParentScopeDI.ScopeProvider>
      </RootDI.Provider>
    ))
    expect(events).toEqual(['create:parent', 'create:child'])
    await act(async () => root.unmount())
    mounted.pop()
    expect(events).not.toContain('dispose:parent')

    await act(async () => childDisposal.resolve())
    expect(events).toEqual([
      'create:parent',
      'create:child',
      'dispose:child',
      'dispose:parent'
    ])
  })

  it('waits for a suspended descendant of a copied binding while leaving external providers open', async () => {
    const parent = new Container()
    const Parent = inferdiReact<typeof parent>()
    const events: string[] = []
    const gate = deferred()
    const Branch = inferdiReactScope(Parent, {
      createScope: owner => withDisposal(owner.createScope(), () => { events.push('branch') })
    })
    const Leaf = inferdiReactScope({...Branch}, {
      createScope: owner => owner.createScope().registerAsyncFactory('resource', async () => {
        events.push('start')
        await gate.promise
        return {dispose() { events.push('resource') }}
      }, [], 'scoped')
    })
    function Read() {
      Leaf.useAsyncService('resource')
      return null
    }
    const {root, host} = mount()
    await act(async () => root.render(
      <Parent.Provider container={parent}>
        <Branch.ScopeProvider>
          <Leaf.ScopeProvider>
            <Suspense fallback="pending"><Read /></Suspense>
          </Leaf.ScopeProvider>
        </Branch.ScopeProvider>
      </Parent.Provider>
    ))
    expect(host.textContent).toBe('pending')
    await act(async () => root.unmount())
    mounted.pop()
    expect(events).toEqual(['start'])
    await act(async () => gate.resolve())
    expect(events).toEqual(['start', 'resource', 'branch'])
    expect(parent.disposed).toBe(false)
    await parent.dispose()
  })

  it('keeps independent bindings separate when an external Provider receives the same container', async () => {
    const parent = new Container()
    const Parent = inferdiReact<typeof parent>()
    const owned = parent.createScope()
    const Branch = inferdiReactScope(Parent, {createScope: () => owned})
    const Independent = inferdiReact<typeof owned>()
    const gate = deferred()
    const Leaf = inferdiReactScope({...Independent}, {
      createScope: owner => withDisposal(owner.createScope(), () => gate.promise)
    })
    expect(Independent.useContainer).not.toBe(Branch.useContainer)
    const {root, host} = mount()
    const render = (show: boolean) => (
      <Parent.Provider container={parent}>
        {show && <Branch.ScopeProvider><span>branch</span></Branch.ScopeProvider>}
        <Independent.Provider container={owned}>
          <Leaf.ScopeProvider><span>leaf</span></Leaf.ScopeProvider>
        </Independent.Provider>
      </Parent.Provider>
    )
    await act(async () => root.render(render(true)))
    expect(host.textContent).toBe('branchleaf')
    await act(async () => root.render(render(false)))
    expect(owned.disposed).toBe(true)
    expect(host.textContent).toBe('leaf')
    await act(async () => root.unmount())
    mounted.pop()
    await act(async () => gate.resolve())
    await parent.dispose()
  })

  it('starts independent sibling providers concurrently', async () => {
    const parent = new Container()
    const ParentDI = inferdiReact<typeof parent>()
    const events: string[] = []
    const ChildDI = inferdiReactScope(ParentDI, {
      createScope: (_parent, input: {id: string}) => {
        events.push(`create:${input.id}`)
        return new Container()
      }
    })
    const {host, root} = mount()

    await act(async () => root.render(
      <ParentDI.Provider container={parent}>
        <ChildDI.ScopeProvider input={{id: 'left'}} scopeKey="left" fallback="left-loading">
          <span>left-ready</span>
        </ChildDI.ScopeProvider>
        <ChildDI.ScopeProvider input={{id: 'right'}} scopeKey="right" fallback="right-loading">
          <span>right-ready</span>
        </ChildDI.ScopeProvider>
      </ParentDI.Provider>
    ))
    expect(events).toEqual(['create:left', 'create:right'])
    expect(host.textContent).toBe('left-readyright-ready')
  })

  it('cancels a queued child before disposing its managed parent', async () => {
    const rootContainer = new Container()
    const RootDI = inferdiReact<typeof rootContainer>()
    const childDisposal = deferred<void>()
    const events: string[] = []
    const ParentScopeDI = inferdiReactScope(RootDI, {
      createScope: () => withDisposal(new Container(), () => {
        events.push('dispose:parent')
      })
    })
    const ChildScopeDI = inferdiReactScope(ParentScopeDI, {
      createScope: (_parent, input: {key: string}) => {
        events.push(`create:child:${input.key}`)
        return withDisposal(new Container(), async () => {
          events.push(`dispose:child:${input.key}`)
          if (input.key === 'a') await childDisposal.promise
        })
      }
    })
    const {root} = mount()
    const render = (childKey: string) => (
      <RootDI.Provider container={rootContainer}>
        <ParentScopeDI.ScopeProvider>
          <ChildScopeDI.ScopeProvider input={{key: childKey}} scopeKey={childKey}>
            <span>child</span>
          </ChildScopeDI.ScopeProvider>
        </ParentScopeDI.ScopeProvider>
      </RootDI.Provider>
    )

    await act(async () => root.render(render('a')))
    await act(async () => root.render(render('b')))
    expect(events).not.toContain('create:child:b')
    await act(async () => root.render(<RootDI.Provider container={rootContainer} />))
    expect(events).not.toContain('dispose:parent')

    await act(async () => childDisposal.resolve())
    expect(events).toEqual([
      'create:child:a',
      'dispose:child:a',
      'dispose:parent'
    ])
  })

  it('keeps later generations on fallback while disposal does not settle', async () => {
    const parent = new Container()
    const ParentDI = inferdiReact<typeof parent>()
    const disposal = deferred<void>()
    const creates: string[] = []
    const ChildDI = inferdiReactScope(ParentDI, {
      createScope: (_parent, input: {key: string}) => {
        creates.push(input.key)
        return withDisposal(new Container(), () => disposal.promise)
      }
    })
    const {host, root} = mount()
    const render = (key: string) => (
      <ParentDI.Provider container={parent}>
        <ChildDI.ScopeProvider input={{key}} scopeKey={key} fallback="loading">
          <span>ready</span>
        </ChildDI.ScopeProvider>
      </ParentDI.Provider>
    )

    await act(async () => root.render(render('a')))
    expect(host.textContent).toBe('ready')
    await act(async () => root.render(render('b')))
    expect(host.textContent).toBe('loading')
    expect(creates).toEqual(['a'])
  })

  it('rejects returning the parent without disposing it', async () => {
    const parent = new Container().createScope()
    const dispose = vi.spyOn(parent, 'dispose')
    const ParentDI = inferdiReact<typeof parent>()
    const ChildDI = inferdiReactScope(ParentDI, {
      createScope: () => parent
    })
    const {host, root} = mount()

    await act(async () => root.render(
      <ParentDI.Provider container={parent}>
        <Boundary><ChildDI.ScopeProvider><span>child</span></ChildDI.ScopeProvider></Boundary>
      </ParentDI.Provider>
    ))
    expect(host.textContent).toContain('new child container')
    expect(dispose).not.toHaveBeenCalled()
  })

  it.each([false, true])('rejects a child already closed or owned (closed: %s)', async (closed) => {
    const parent = new Container()
    const child = parent.createScope()
    if (closed) await child.dispose()
    const dispose = vi.spyOn(child, 'dispose')
    const ParentDI = inferdiReact<typeof parent>()
    const FirstDI = inferdiReactScope(ParentDI, {createScope: () => child})
    const SecondDI = inferdiReactScope(ParentDI, {createScope: () => child})
    const {host, root} = mount()

    await act(async () => root.render(
      <ParentDI.Provider container={parent}>
        {!closed && <FirstDI.ScopeProvider>first</FirstDI.ScopeProvider>}
        <Boundary><SecondDI.ScopeProvider>second</SecondDI.ScopeProvider></Boundary>
      </ParentDI.Provider>
    ))
    expect(host.textContent).toContain('new child container')
    expect(host.textContent.includes('first')).toBe(!closed)
    expect(dispose).not.toHaveBeenCalled()

    await act(async () => root.render(null))
    expect(dispose).toHaveBeenCalledTimes(closed ? 0 : 1)
  })

  it('surfaces a synchronous creation failure without attempting disposal', async () => {
    const parent = new Container()
    const ParentDI = inferdiReact<typeof parent>()
    const error = new Error('create failed')
    const ChildDI = inferdiReactScope(ParentDI, {
      createScope: () => {
        throw error
      }
    })
    const seen: unknown[] = []
    const {host, root} = mount()

    await act(async () => root.render(
      <ParentDI.Provider container={parent}>
        <Boundary onError={(value) => seen.push(value)}>
          <ChildDI.ScopeProvider fallback="loading"><span>child</span></ChildDI.ScopeProvider>
        </Boundary>
      </ParentDI.Provider>
    ))
    expect(host.textContent).toContain('create failed')
    expect(seen).toEqual([error])
  })

  it('uses default disposal, logs its failure, and releases the next generation', async () => {
    const parent = new Container()
    const ParentDI = inferdiReact<typeof parent>()
    const error = new Error('default dispose failed')
    const creates: string[] = []
    const log = vi.spyOn(console, 'error').mockImplementation(() => { throw new Error('logger unavailable') })
    const ChildDI = inferdiReactScope(ParentDI, {
      createScope: (_parent, input: {key: string}) => {
        creates.push(input.key)
        const scope = new Container()
        vi.spyOn(scope, 'dispose').mockImplementation(() => {
          throw error
        })
        return scope
      }
    })
    const {root} = mount()
    const render = (key: string) => (
      <ParentDI.Provider container={parent}>
        <ChildDI.ScopeProvider input={{key}} scopeKey={key}><span>child</span></ChildDI.ScopeProvider>
      </ParentDI.Provider>
    )

    await act(async () => root.render(render('a')))
    await act(async () => root.render(render('b')))
    expect(creates).toEqual(['a', 'b'])
    expect(log).toHaveBeenCalledWith(error)
  })

  it('reports a rejected disposal with its original input and starts the next generation', async () => {
    const parent = new Container()
    const ParentDI = inferdiReact<typeof parent>()
    const failure = new Error('dispose failed')
    const sink = vi.fn((_error: unknown, _scope: Container, _input: {key: string}): undefined => {})
    const creates: string[] = []
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const ChildDI = inferdiReactScope(ParentDI, {
      createScope: (_parent, input: {key: string}) => {
        creates.push(input.key)
        return withDisposal(new Container(), async () => {
          throw failure
        })
      },
      onDisposeError: sink
    })
    const {root} = mount()
    const render = (key: string) => (
      <ParentDI.Provider container={parent}>
        <ChildDI.ScopeProvider input={{key}} scopeKey={key}><span>child</span></ChildDI.ScopeProvider>
      </ParentDI.Provider>
    )

    await act(async () => root.render(render('a')))
    await act(async () => root.render(render('b')))
    expect(creates).toEqual(['a', 'b'])
    expect(sink).toHaveBeenCalledWith(failure, expect.any(Container), {key: 'a'})
    expect(sink).toHaveBeenCalledTimes(1)
    expect(log).not.toHaveBeenCalled()
  })

  it('serializes Strict Mode replay and disposes each generation once', async () => {
    const parent = new Container()
    const ParentDI = inferdiReact<typeof parent>()
    const events: string[] = []
    let id = 0
    const ChildDI = inferdiReactScope(ParentDI, {
      createScope: (owner) => {
        const current = ++id
        events.push(`create:${current}`)
        return withDisposal(owner.createScope().registerValue('id', current), () => {
          events.push(`dispose:${current}`)
        })
      }
    })
    const {root} = mount()

    await act(async () => root.render(
      <StrictMode>
        <ParentDI.Provider container={parent}>
          <ChildDI.ScopeProvider><span>child</span></ChildDI.ScopeProvider>
        </ParentDI.Provider>
      </StrictMode>
    ))
    await act(async () => {})
    expect(events.filter((event) => event.startsWith('create:'))).toEqual(['create:1', 'create:2'])
    expect(events.findIndex((event) => event.startsWith('dispose:'))).toBeLessThan(events.indexOf('create:2'))

    await act(async () => root.unmount())
    mounted.pop()
    await act(async () => {})
    expect(events.filter((event) => event.startsWith('dispose:'))).toHaveLength(2)
  })

  it('recreates a managed generation after Activity reconnects effects', async () => {
    const parent = new Container()
    const ParentDI = inferdiReact<typeof parent>()
    const disposal = deferred()
    const events: string[] = []
    let nextId = 0
    const ChildDI = inferdiReactScope(ParentDI, {
      createScope: (owner) => {
        const id = ++nextId
        events.push(`create:${id}`)
        return withDisposal(owner.createScope().registerValue('id', id), async () => {
          events.push(`dispose:${id}`)
          if (id === 1) await disposal.promise
          events.push(`disposed:${id}`)
        })
      }
    })
    const Consumer = memo(function Consumer() {
      const id = ChildDI.useService('id')
      events.push(`render:${id}`)
      useEffect(() => {
        events.push(`connect:${id}`)
        return () => {
          events.push(`disconnect:${id}`)
        }
      }, [id])
      return <span>{id}</span>
    })
    const {host, root} = mount()
    const subtree = <ChildDI.ScopeProvider fallback="loading"><Consumer /></ChildDI.ScopeProvider>
    const render = (mode: 'visible' | 'hidden') => (
      <ParentDI.Provider container={parent}>
        <Activity mode={mode}>
          {subtree}
        </Activity>
      </ParentDI.Provider>
    )

    await act(async () => root.render(render('visible')))
    expect(host.textContent).toBe('1')
    await act(async () => root.render(render('hidden')))
    await act(async () => root.render(render('visible')))
    expect(events).not.toContain('create:2')
    expect(events).not.toContain('render:2')
    expect(host.textContent).toBe('loading')
    expect(events.filter(value => value === 'connect:1')).toHaveLength(1)

    await act(async () => disposal.resolve())
    expect(host.textContent).toBe('2')
    expect(events.indexOf('disposed:1')).toBeLessThan(events.indexOf('create:2'))
    expect(events).toContain('disconnect:1')
    expect(events).toContain('connect:2')
  })
})
