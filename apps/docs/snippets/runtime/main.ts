import { Container } from '@inferdi/inferdi'

class Report {
  closed = false

  constructor(readonly title: string) {}

  [Symbol.asyncDispose](): Promise<void> {
    this.closed = true
    return Promise.resolve()
  }
}

async function runReport(detailed: boolean, requestId: string): Promise<void> {
  const root = new Container().declareScopeInputs<{ requestId: string }>()

  try {
    const app = root
      .use((module) => detailed
        ? module.registerValue('reportLabel', 'Detailed report')
        : module.registerValue('reportLabel', 'Summary')
      )
      .registerAsyncFactory(
        'report',
        async (label: string, id: string) => new Report(`${label}: ${id}`),
        ['reportLabel', 'requestId'],
        'scoped'
      )

    const scope = app.createScope({ requestId })
    let report: Report
    try {
      report = await scope.getAsync('report')
    } finally {
      await scope[Symbol.asyncDispose]()
    }

    if (!report.closed) throw new Error('Report remained open')
    console.log(report.title)
  } finally {
    await root[Symbol.asyncDispose]()
  }
}

async function main(): Promise<void> {
  await runReport(false, 'req-1')
  await runReport(true, 'req-2')
}

void main()
