import ts from 'typescript'
import {describe, expect, it} from 'vitest'

const modules = {
  direct: `
      const module: Module<Requirements, Provides> = (container) =>
        container.registerValue('service', {run() {}})`,
  aliased: `
      type ServiceModule = Module<Requirements, Provides>
      const module: ServiceModule = (container) =>
        container.registerValue('service', {run() {}})`,
  inferred: `
      const module = (container: ModuleContainer<Requirements>) =>
        container.registerValue('service', {run() {}})`
}

function diagnose(declarations: string) {
  const fixture = `${process.cwd()}/__tests__/module-diagnostics.fixture.ts`
  const source = `
      import {Container, type Module, type ModuleContainer, type Spec} from '../src/index'
      import type {Container as Testing} from '../src/testing'

      type Requirements = {config: Spec<{env: string}>}
      type Provides = {service: Spec<{run(): void}>}
      ${declarations}
    `
  const options = {
    target: ts.ScriptTarget.ES2022,
    lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts'],
    types: [],
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    noEmit: true,
    allowImportingTsExtensions: true,
    noErrorTruncation: true,
    skipLibCheck: true
  } satisfies ts.CompilerOptions
  const host = ts.createCompilerHost(options)
  const getSourceFile = host.getSourceFile.bind(host)
  const fileExists = host.fileExists.bind(host)

  host.fileExists = (fileName) => fileName === fixture || fileExists(fileName)
  host.getSourceFile = (fileName, languageVersion, onError, shouldCreateNewSourceFile) =>
    fileName === fixture
      ? ts.createSourceFile(fileName, source, languageVersion, true)
      : getSourceFile(fileName, languageVersion, onError, shouldCreateNewSourceFile)

  const program = ts.createProgram([fixture], options, host)
  const diagnostics = ts.getPreEmitDiagnostics(program)

  expect(diagnostics.every((diagnostic) => diagnostic.file?.fileName === fixture)).toBe(true)

  return diagnostics.map((diagnostic) =>
    ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')
  )
}

describe('type-level module diagnostics', () => {
  // The first fixture pays for a cold TypeScript program on coverage runners.
  it('distinguishes an index signature from a guaranteed module output', {timeout: 15_000}, () => {
    const messages = diagnose(`
      const broad = (c: ModuleContainer<{}>): ModuleContainer<Record<string, Spec<number>>> => c
      new Container().use(broad)
    `)

    expect(messages).toEqual([
      expect.stringContaining('Use key reservations for dynamic module outputs')
    ])
  })

  it.each(Object.entries(modules))('includes stable requirement and collision properties for %s modules', (_, declaration) => {
    const messages = diagnose(`
      ${declaration}

      new Container().use(module)
      new Container()
        .registerFactory('config', () => ({env: 'test'}), 'transient')
        .use(module)
      new Container()
        .registerValue('config', {env: 'test'})
        .registerValue('service', {run() {}})
        .use(module)
    `)

    expect(messages).toEqual([
      expect.stringContaining('Missing module requirements'),
      expect.stringContaining('Incompatible module requirements'),
      expect.stringContaining('Module output keys collide with the container graph')
    ])
  })

  it('includes stable requirement and collision properties for explicit type arguments', () => {
    const messages = diagnose(`
      ${modules.direct}

      new Container().use<Requirements, Provides>(module)
      new Container()
        .registerFactory('config', () => ({env: 'test'}), 'transient')
        .use<Requirements, Provides>(module)
      new Container()
        .registerValue('config', {env: 'test'})
        .registerValue('service', {run() {}})
        .use<Requirements, Provides>(module)
    `)

    expect(messages).toEqual([
      expect.stringContaining('Missing module requirements'),
      expect.stringContaining('Incompatible module requirements'),
      expect.stringContaining('Module output keys collide with the container graph')
    ])
  })

  it('reports the incompatible key for inferred modules on mixed graphs', () => {
    const messages = diagnose(`
      const mixed = new Container().use((c) => Math.random() > 0.5
        ? c.registerFactory('x', () => 1)
        : c.registerAsyncFactory('x', async () => 2, []))
      const sync = (c: ModuleContainer<{x: Spec<number>}>): any => c

      mixed.use(sync)
    `)

    expect(messages).toEqual([
      expect.stringContaining("'Incompatible module requirements': \"x\"")
    ])
  })

  it('asks for one call signature when an overloaded module can expose different outputs', () => {
    const messages = diagnose(`
      declare function configure(c: ModuleContainer<{}>): ModuleContainer<{service: Spec<number>}>
      declare function configure(c: ModuleContainer<{}>): ModuleContainer<{service: Spec<string>}>
      new Container().use(configure)
    `)

    expect(messages).toEqual([
      expect.stringContaining('Pass a module callback with one call signature')
    ])
  })

  it('accepts optional extra methods and rejects required capabilities in both use forms', () => {
    const messages = diagnose(`
      const optional = (container: ModuleContainer<Requirements> &
        Partial<Pick<Testing<Requirements>, 'override'>>) => container
      const required = (container: ModuleContainer<Requirements> &
        Pick<Testing<Requirements>, 'override'>) => container

      const root = new Container().registerValue('config', {env: 'test'})
      root.use(optional)
      root.use<Requirements, {}>(optional)
      root.use(required)
      root.use<Requirements, {}>(required)
    `)

    expect(messages).toEqual([
      expect.stringContaining('Modules must accept a ModuleContainer'),
      expect.stringContaining('override')
    ])
  })

  it('checks every module in a union, every returned graph and every branch', () => {
    const messages = diagnose(`
      const dropping = (_container: ModuleContainer<Requirements>) =>
        null! as ModuleContainer<Provides>
      const first = (container: ModuleContainer<Requirements>) =>
        container.registerValue('service', {run() {}})
      const second = (container: ModuleContainer<{other: Spec<string>}>) =>
        container.registerValue('service', {run() {}})
      const branching = (container: ModuleContainer<Requirements>) =>
        container.get('config').env === 'test'
          ? container.registerValue('service', {run() {}}).registerValue('fixture', true)
          : container.registerValue('service', {run() {}})
      const base = new Container().registerValue('config', {env: 'test'})

      base.use(dropping)
      base.use(Math.random() > 0.5 ? first : second)
      base.registerValue('fixture', false).use(branching)
    `)

    expect(messages).toEqual([
      expect.stringContaining('Module result drops requirements'),
      expect.stringContaining('Missing module requirements'),
      expect.stringContaining('Module output keys collide with the container graph')
    ])
  })

  it('rejects output keys only some modules or branches register', () => {
    const messages = diagnose(`
      const first = (container: ModuleContainer<Requirements>) =>
        container.get('config').env === 'test'
          ? container.registerValue('fixture', true)
          : container
      const second = (container: ModuleContainer<Requirements>) =>
        container.registerValue('fixture', false)
      const plain = (container: ModuleContainer<Requirements>) => container
      const base = new Container()
        .registerValue('config', {env: 'test'})
        .registerValue('extra', 42)

      base.use(first)
      base.use(Math.random() > 0.5 ? plain : second)
      base.use((container) =>
        container.get('config').env === 'test'
          ? container.registerValue('fixture', true)
          : container)
    `)

    expect(messages).toEqual([
      expect.stringContaining('Module output keys are not registered by every branch'),
      expect.stringContaining('Module output keys are not registered by every branch'),
      expect.stringContaining('Module output keys are not registered by every branch')
    ])
  })

  it('distinguishes possible outputs from known requirements', () => {
    const messages = diagnose(`
      declare const key: 'a' | 'b'
      const selected: Module<{}, {}, typeof key> = (c) => c.registerValue(key, 42)
      const requiresB: Module<{b: Spec<number>}, {}> = (c) => c
      const base = new Container()

      base.use(selected).use(requiresB)
      base.registerValue('b', 0).use(selected)
    `)

    expect(messages).toEqual([
      expect.stringContaining('Missing module requirements'),
      expect.stringContaining('Module output keys collide with the container graph')
    ])
  })

  it('explains inaccessible scope entries, duplicate keys and async reads', () => {
    const messages = diagnose(`
      const needsRootAccess: Module<{derived: Spec<number, 'transient'>}, {}> = c => c
      const root = new Container()
        .registerFactory('request', () => 1, 'scoped')
        .registerFactory('derived', r => r.get('request'), ['request'], 'transient')
        .registerAsyncFactory('remote', () => 2, [])
      root.use(needsRootAccess)
      root.registerValue('remote', 0)
      root.get('remote')
    `)

    expect(messages).toEqual([
      expect.stringContaining("'Incompatible module requirements': \"derived\""),
      expect.stringContaining("'Registration keys already in use': \"remote\""),
      expect.stringContaining("'Use getAsync() for asynchronous services': \"remote\"")
    ])
  })

  it('suggests keys ready for the call and keys available to async factories', () => {
    const fixture = `${process.cwd()}/__tests__/graph-completion.fixture.ts`
    const source = `
      import {Container} from '../src/production'
      const root = new Container()
        .registerValue('config', {port: 80})
        .registerFactory('request', () => 1, 'scoped')
        .registerAsyncFactory('remote', () => 2, [])
      root.get('')
      root.createScope().get('')
      root.registerAsyncFactory('derived', value => value, [''])
    `
    const language = ts.createLanguageService({
      fileExists: file => file === fixture || ts.sys.fileExists(file),
      readFile: file => file === fixture ? source : ts.sys.readFile(file),
      getCompilationSettings: () => ({
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        strict: true
      }),
      getScriptFileNames: () => [fixture],
      getScriptVersion: () => '0',
      getScriptSnapshot(file) {
        const text = file === fixture ? source : ts.sys.readFile(file)
        return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text)
      },
      getCurrentDirectory: ts.sys.getCurrentDirectory,
      getDefaultLibFileName: ts.getDefaultLibFilePath
    })
    try {
      const completions = [...source.matchAll(/''/g)].map(({index}) =>
        language.getCompletionsAtPosition(fixture, index + 1, {})?.entries.map(entry => entry.name).sort()
      )
      expect(completions).toEqual([
        ['config'],
        ['config', 'request'],
        ['config', 'remote']
      ])
    } finally {
      language.dispose()
    }
  })
})
