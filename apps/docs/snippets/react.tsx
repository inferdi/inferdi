// #region binding
import {Container} from '@inferdi/inferdi'
import {inferdiReact} from '@inferdi/react'

type RequestContext = {id: string}

const root = new Container()
  .declareScopeInputs<{request: RequestContext}>()
  .registerValue('session', {user: {name: 'Ada'}})
  .registerAsyncFactory('requestSession', async (request: RequestContext) => request, ['request'], 'scoped')
  .registerAsyncFactory('repository', async () => ({name: 'Projects'}), [])

export const AppDI = inferdiReact<typeof root>()
// #endregion binding

// #region external
import {createRoot} from 'react-dom/client'

export function mount(element: HTMLElement) {
  const client = createRoot(element)
  client.render(
    <AppDI.Provider container={root}>
      <UserMenu />
    </AppDI.Provider>
  )
  return client
}

function UserMenu() {
  const session = AppDI.useService('session')
  return <span>{session.user.name}</span>
}
// #endregion external

// #region async
import {Component, Suspense, type PropsWithChildren} from 'react'

function createRequestScope(request: RequestContext) {
  return root.createScope({request})
}

const RequestDI = inferdiReact<ReturnType<typeof createRequestScope>>()

function RequestScreen() {
  const [session, repository] = RequestDI.useAsyncServices(
    'requestSession',
    'repository'
  )
  return <p>{repository.name} · {session.id}</p>
}

export function RequestContent() {
  return (
    <AppErrorBoundary>
      <Suspense fallback={<p>…</p>}>
        <RequestScreen />
      </Suspense>
    </AppErrorBoundary>
  )
}

class AppErrorBoundary extends Component<PropsWithChildren, {failed: boolean}> {
  state = {failed: false}
  static getDerivedStateFromError() {
    return {failed: true}
  }
  render() {
    return this.state.failed ? <p role="alert">Error</p> : this.props.children
  }
}

// #endregion async

// #region ssr
import {renderToPipeableStream, type RenderToPipeableStreamOptions} from 'react-dom/server'

export function renderRequest(request: RequestContext, options: RenderToPipeableStreamOptions) {
  const scope = createRequestScope(request)
  const stream = renderToPipeableStream(
    <RequestDI.Provider container={scope}>
      <RequestContent />
    </RequestDI.Provider>,
    options
  )
  return {scope, stream}
}
// #endregion ssr

// #region managed
import {inferdiReactScope} from '@inferdi/react/scopes'

const ManagedDI = inferdiReactScope(AppDI, {
  createScope: (parent, input: {request: RequestContext}) => parent.createScope(input),
  onDisposeError: (error, _scope, input) => {
    console.error(input.request.id, error)
  }
})

function ManagedRequestScreen() {
  const session = ManagedDI.useAsyncService('requestSession')
  return <p>{session.id}</p>
}

export function RequestArea({request}: {request: RequestContext}) {
  return (
    <ManagedDI.ScopeProvider input={{request}} scopeKey={request.id} fallback={<p>…</p>}>
      <AppErrorBoundary>
        <Suspense fallback={<p>…</p>}>
          <ManagedRequestScreen />
        </Suspense>
      </AppErrorBoundary>
    </ManagedDI.ScopeProvider>
  )
}
// #endregion managed
