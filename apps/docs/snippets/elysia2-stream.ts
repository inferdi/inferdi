// #region manual-stream
import { Container } from '@inferdi/inferdi'
import { inferdiElysia, skipInferdiDispose } from '@inferdi/elysia2'
import { Elysia } from 'elysia'

export class Report {
  private readonly lines = ['id,total\n', '42,100\n'][Symbol.iterator]()

  read(): string | undefined {
    return this.lines.next().value
  }
}

const reportRoot = new Container().registerClass('report', Report, [], 'scoped')

export const streamingApp = new Elysia()
  .use(inferdiElysia({ container: reportRoot }))
  .get('/report', (context) => {
    const { di: { scope }, request: { signal } } = context
    const report = scope.get('report')
    const encoder = new TextEncoder()
    let controller: ReadableStreamDefaultController<Uint8Array>
    let cleanup: Promise<void> | undefined

    function release() {
      signal.removeEventListener('abort', abort)
      cleanup ??= Promise.resolve().then(() => scope.dispose()).catch((error: unknown) => {
        console.error('Failed to dispose report scope', error)
      })
      return cleanup
    }

    function abort() {
      void release()
      controller.error(signal.reason)
    }

    const stream = new ReadableStream<Uint8Array>({
      start(streamController) {
        controller = streamController
      },
      pull(streamController) {
        try {
          const line = report.read()
          if (line !== undefined) {
            streamController.enqueue(encoder.encode(line))
            return
          }
          streamController.close()
        } catch (error) {
          streamController.error(error)
        }
        return release()
      },
      cancel: release
    }, { highWaterMark: 0 })

    const response = new Response(stream, { headers: { 'content-type': 'text/csv' } })
    skipInferdiDispose(context)
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
    return response
  })
// #endregion manual-stream
