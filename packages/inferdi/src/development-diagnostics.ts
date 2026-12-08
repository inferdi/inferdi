import type {Lifetime} from './Contract.ts'

export type Key = string | symbol

export interface ScopeInfo {
  readonly id: number
  readonly root: number
  readonly depth: number
}

export interface ModuleInfo {
  readonly name: string | undefined
  readonly scope: ScopeInfo
  readonly parent: ModuleInfo | undefined
}

export type RegistrationForm = 'value' | 'class' | 'factory' | 'selected factory' | 'async factory' | 'lazy companion' | 'scope input' | 'override'

export interface ServiceInfo {
  readonly key: Key
  readonly scope: ScopeInfo
  readonly lifetime: Lifetime
  readonly form: RegistrationForm
  readonly async: boolean
  readonly deps?: readonly Key[] | undefined
  readonly name?: string | undefined
  readonly module?: ModuleInfo | undefined
  readonly target?: ServiceInfo | undefined
  readonly companion?: Key | undefined
  readonly original?: ServiceInfo | undefined
  readonly asyncSource?: ServiceInfo | undefined
  readonly asyncPositions?: number | undefined
}

export interface Step {
  readonly key: Key
  readonly lookup: ScopeInfo
  readonly cache: ScopeInfo | undefined
  readonly service: ServiceInfo | undefined
  readonly operation: string
  readonly edge: AccessEdge | undefined
  readonly previous: Step | undefined
}

export type AccessEdge = string | ServiceInfo

export interface DiagnosticSection {
  readonly heading: string
  readonly lines: readonly string[]
}

export interface DiagnosticLabels {
  key(value: unknown): string
  service(service: ServiceInfo): string
  registrations(services: Iterable<ServiceInfo | undefined>): string[]
}

export type DiagnosticText = string | ((labels: DiagnosticLabels) => string)
export type DiagnosticDetails = (labels: DiagnosticLabels) => readonly DiagnosticSection[]

export type ErrorCode =
  | 'DEPENDENCY_NOT_FOUND' | 'SCOPE_INPUT_UNAVAILABLE' | 'SCOPE_REQUIRED'
  | 'LIFETIME_VIOLATION' | 'ASYNC_ACCESS' | 'ASYNC_DEPENDENCY_PLAN' | 'UNDECLARED_DEPENDENCY'
  | 'SYNC_CYCLE' | 'PROMISE_WAIT_CYCLE'
  | 'KEY_COLLISION' | 'INVALID_ARGUMENT' | 'MODULE_RESULT' | 'MODULE_RESTRICTED_OPERATION'
  | 'CONTAINER_DISPOSED' | 'LATE_OVERRIDE' | 'OVERRIDE_NOT_FOUND' | 'RESOURCE_OWNERSHIP'
  | 'DISPOSAL_DURING_INITIALIZATION' | 'REENTRANT_DISPOSAL'
  | 'ASYNC_TEARDOWN_REQUIRED' | 'TEARDOWN_FAILED'

const toSource = Function.prototype.toString
const ErrorConstructor = Error

export function callbackName(callback: unknown): string | undefined {
  if (typeof callback !== 'function') return undefined
  try {
    const source = Reflect.apply(toSource, callback, []) as string
    return /^(?:(?:async\s+)?function\s*\*?\s+|class\s+)([\p{ID_Start}$_][\p{ID_Continue}$]*)/u.exec(source)?.[1]
  } catch {
    return undefined
  }
}

function keyText(key: unknown): string {
  const type = typeof key
  if (type !== 'string' && type !== 'symbol' && type !== 'number' && type !== 'undefined') {
    return key === null ? 'null' : '<' + type + '>'
  }
  return JSON.stringify(String(key))
}

export function scopeText(scope: ScopeInfo): string {
  return scope.depth === 0 ? 'root#' + scope.id : 'scope#' + scope.id + ' (root#' + scope.root + ', depth ' + scope.depth + ')'
}

export function description(service: ServiceInfo): string {
  const name = service.name === undefined ? '' : ' ' + service.name
  return service.lifetime + ', ' + (service.async ? 'async' : 'sync') + ', ' + service.form + name
}

export function moduleLines(module: ModuleInfo | undefined): string[] {
  const lines: string[] = []
  while (module !== undefined) {
    lines.push((module.name ?? '<anonymous module>') + ' in ' + scopeText(module.scope))
    module = module.parent
  }
  return lines.reverse()
}

export function stepPath(step: Step): Step[] {
  const path: Step[] = []
  let current: Step | undefined = step
  while (current !== undefined) {
    path.push(current)
    current = current.previous
  }
  return path.reverse()
}

export function resolutionSections(step: Step, labels: DiagnosticLabels, status = 'FAILED'): DiagnosticSection[] {
  const path = stepPath(step)
  const root = path[0]!
  const lines = path.map((entry, index) => {
    const service = entry.service
    const at = entry.cache !== undefined && entry.cache !== entry.lookup
      ? '; cache owner ' + scopeText(entry.cache)
      : ''
    const edge = typeof entry.edge === 'object'
      ? 'lazy companion ' + labels.key(entry.edge.key) + ' registered in ' + scopeText(entry.edge.scope)
      : entry.edge
    return (index === 0 ? '' : '→ ') + labels.key(entry.key) +
      (service === undefined ? '' : ' (' + description(service) + ')') + ' via ' + scopeText(entry.lookup) +
      (service !== undefined && service.scope !== entry.lookup ? '; registered in ' + scopeText(service.scope) : '') +
      at + (edge === undefined ? '' : ' [' + edge + ']') +
      (index === path.length - 1 ? ' [' + status + ']' : '')
  })
  const sections: DiagnosticSection[] = [
    {heading: 'Operation', lines: [step.operation + (step.operation === root.operation ? '' : ' (root request ' + root.operation + ')')]},
    {heading: 'Requested service', lines: [labels.key(root.key) + ' in ' + scopeText(root.lookup)]},
    {heading: 'Resolution path', lines},
    {heading: 'Registration modules', lines: labels.registrations(path.map(entry => entry.service))}
  ]
  if (path.length > 1) {
    sections.push({heading: 'Services on the failing path', lines: path.slice(0, -1).reverse().map(entry =>
      labels.key(entry.key) + ' in ' + scopeText(entry.cache ?? entry.lookup))})
  }
  return sections
}

function diagnosticLabels(): DiagnosticLabels {
  // Number symbols on first mention so later sections can reuse the exact label.
  // Quoted string keys remain distinct from symbols with the same spelling.
  let symbols: Map<symbol, string> | undefined
  let counts: Map<string, number> | undefined
  const key = (value: unknown): string => {
    if (typeof value !== 'symbol') return keyText(value)
    symbols ??= new Map()
    counts ??= new Map()
    const existing = symbols.get(value)
    if (existing !== undefined) return existing
    const base = keyText(value).slice(1, -1)
    const index = (counts.get(base) ?? 0) + 1
    counts.set(base, index)
    const text = base + '#' + index
    symbols.set(value, text)
    return text
  }
  return {
    key,
    service(service) {
      return key(service.key) + ' (' + description(service) + ') in ' + scopeText(service.scope)
    },
    registrations(services) {
      const lines: string[] = []
      const seen = new Set<ServiceInfo>()
      for (const service of services) {
        if (service === undefined || seen.has(service)) continue
        seen.add(service)
        if (service.module !== undefined) lines.push(key(service.key) + ' via ' + moduleLines(service.module).join(' → '))
      }
      return lines
    }
  }
}

export function diagnostic(
  code: ErrorCode,
  summary: DiagnosticText,
  fixes: readonly DiagnosticText[],
  context?: DiagnosticDetails,
  causes?: readonly unknown[],
  Type: typeof Error = ErrorConstructor
): Error {
  const labels = diagnosticLabels()
  const render = (text: DiagnosticText): string => typeof text === 'string' ? text : text(labels)
  const intro = 'InferDI [' + code + ']\n\n' + render(summary)
  let message = intro
  if (context !== undefined) {
    try {
      for (const {heading, lines} of context(labels)) {
        if (lines.length !== 0) message += '\n\n' + heading + '\n  ' + lines.join('\n  ')
      }
    } catch {
      message = intro
    }
  }
  message += '\n\nPossible fixes\n  - ' + fixes.map(render).join('\n  - ')
  return causes === undefined ? new Type(message) : new AggregateError(causes, message)
}

export function nearKeys(key: Key, keys: Iterable<Key>): string[] {
  if (typeof key !== 'string' || key.length > 64) return []
  const target = key.toLowerCase()
  const limit = key.length < 5 ? 1 : 2
  const ranked: {key: string; distance: number}[] = []
  for (const candidate of keys) {
    if (typeof candidate !== 'string' || Math.abs(candidate.length - key.length) > limit) continue
    const text = candidate.toLowerCase()
    let row = Array.from({length: text.length + 1}, (_, i) => i)
    for (let i = 0; i < target.length; i++) {
      const next = [i + 1]
      for (let j = 0; j < text.length; j++) {
        next.push(Math.min(row[j + 1]! + 1, next[j]! + 1, row[j]! + Number(target[i] !== text[j])))
      }
      row = next
    }
    const distance = row[text.length]!
    if (distance <= limit) ranked.push({key: candidate, distance})
  }
  return ranked.sort((a, b) => a.distance - b.distance || (a.key < b.key ? -1 : 1)).slice(0, 3).map(({key}) => keyText(key))
}

export function asyncOrigin(service: ServiceInfo, labels: DiagnosticLabels): string[] {
  const lines: string[] = []
  let current: ServiceInfo | undefined = service
  while (current !== undefined) {
    while (current.original !== undefined) current = current.original
    lines.push((lines.length === 0 ? '' : '→ ') + labels.service(current) +
      (current.form === 'class' ? ' [inferred async]' : ''))
    current = current.asyncSource
  }
  const positions = service.asyncPositions ?? 1
  if (positions > 1) {
    lines.push('Other async tuple positions: ' + (positions - 1))
  }
  return lines
}
