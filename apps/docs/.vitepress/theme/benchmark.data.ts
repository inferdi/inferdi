import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { defineLoader } from 'vitepress'
import { isPublishableResult, mad, median } from '../../../../benchmarks/scripts/report-benchmarks.mjs'

type Timings = { subject: string; normalizedNsPerOp: number | null }
type Scenario = { id: string; batchSize: number; results: Timings[] }
type Result = {
  generatedAt: string
  rounds: { scenarios: Scenario[] }[]
}

const source = new URL('../../../../benchmarks/results/public-2026-12-07T12-40-34-447Z.json', import.meta.url)

async function load() {
  const result: Result = JSON.parse(await readFile(source, 'utf8'))
  if (!isPublishableResult(result)) throw new Error('Expected a public benchmark result')

  const subjects = result.rounds[0].scenarios[0].results.map(({ subject }) => subject)
  const scenarios = result.rounds[0].scenarios.map(({ id, batchSize }) => {
    const rows = subjects.map((subject) => {
      const values = result.rounds.map(({ scenarios }) => {
        const measurement = scenarios.find((scenario) => scenario.id === id)
          ?.results.find((row) => row.subject === subject)
        if (!measurement) throw new Error(`Missing benchmark measurement for ${id}/${subject}`)
        return measurement.normalizedNsPerOp
      })
      const supported = values.filter((value): value is number => value !== null)
      if (supported.length === 0) return { subject, median: null, mad: null }
      if (supported.length !== values.length) throw new Error(`Inconsistent benchmark support for ${id}/${subject}`)
      return { subject, median: median(supported), mad: mad(supported) }
    })
    const fastest = Math.min(...rows.flatMap((row) => row.median ?? []))
    return { id, batchSize, rows: rows.map((row) => ({
      ...row,
      relative: row.median === null ? null : row.median / fastest
    })) }
  })

  return { date: result.generatedAt.slice(0, 10), subjects, scenarios }
}

export declare const data: Awaited<ReturnType<typeof load>>
export default defineLoader({ watch: [fileURLToPath(source)], load })
