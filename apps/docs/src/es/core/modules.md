# Módulos

Usa `.use()` para dividir un constructor de contenedor grande en piezas más pequeñas, manteniendo la inferencia de tipos a lo largo de la cadena fluida.

```ts
const appContainer = new Container()
  .registerValue('config', { env: 'production' as 'production' | 'test' })
  .use((c) => c.registerClass('db', Database, []))
  .use((c) => {
    const { env } = c.get('config')
    return env === 'test'
      ? c.registerClass('mailer', MockMailer, [])
      : c.registerClass('mailer', RealMailer, [])
  })
```

Las lambdas en línea son la forma más ergonómica. El tipo de contenedor de la lambda se infiere del lugar de la llamada, incluidas las claves registradas antes en la cadena.

Todas las ramas de un módulo pasado a `.use()` deben registrar las mismas claves de salida. Los valores y las implementaciones pueden variar. En este ejemplo, `fixture` tiene el tipo `boolean`. Si una rama omite `fixture`, TypeScript señala el error en la llamada a `.use()`.

```ts
const dev = new Container()
  .registerValue('config', {env: 'test' as string})
  .use((c) => c.get('config').env === 'test'
    ? c.registerClass('mailer', MockMailer, []).registerValue('fixture', true)
    : c.registerClass('mailer', RealMailer, []).registerValue('fixture', false))
const fixture: boolean = dev.get('fixture')

const base = new Container().registerValue('config', {env: 'test' as string})
// @ts-expect-error
base.use((c) => c.get('config').env === 'test'
  ? c.registerClass('mailer', MockMailer, []).registerValue('fixture', true)
  : c.registerClass('mailer', RealMailer, []))
```

Registra a través de la vista `ModuleContainer` y devuelve esa misma vista de forma síncrona. Desarrollo informa de `MODULE_RESULT` si la función devuelve otro objeto. Los registros ya realizados permanecen. La función solo puede exigir propiedades disponibles en `ModuleContainer`.

Los requisitos de un módulo pueden ser más generales que el grafo real. El callback recibe un `ModuleContainer` para resolver servicios y añadir registros. Las factorías con clausura registradas en el módulo reciben un resolutor de solo lectura. Usa el contenedor concreto fuera del callback para aplicar sustituciones de prueba, crear scopes y liberar recursos. La vista del módulo y los resolutores solo exponen sus propios métodos en tiempo de ejecución. Una referencia conservada después del callback mantiene esa interfaz.

Si un servicio tiene varias variantes posibles, cada variante real debe satisfacer una variante completa del requisito.

## Módulos con nombre

Los módulos con nombre declaran solo sus requisitos y resultados con `Module<TRequirements, TProvides>`. El grafo real puede contener registros adicionales, que se conservan en el resultado.

```ts
import {
  Container,
  type Module,
  type SpecMap
} from '@inferdi/inferdi'

type Requirements = SpecMap<{ config: { env: string } }>
type Provides = SpecMap<{ mailer: Mailer }>

const addMailer: Module<Requirements, Provides> = (c) => {
  const { env } = c.get('config')
  return env === 'test'
    ? c.registerClass('mailer', MockMailer, [])
    : c.registerClass('mailer', RealMailer, [])
}

const app = new Container()
  .registerValue('config', { env: 'test' })
  .registerValue('metrics', new Metrics())
  .use(addMailer) // keeps config + metrics and adds mailer
```

El callback solo ve `ModuleContainer<TRequirements>`. Los requisitos se comprueban por tipo de servicio, lifetime exacto, modo sync/async, modo managed-lazy y disponibilidad de scope inputs. Los outputs no pueden colisionar con ninguna clave del grafo real; requisitos ausentes, incompatibles y colisiones tienen diagnósticos con nombre.

Usa `satisfies Module<Requirements, Provides>` en el callback para comprobar la interfaz publicada y conservar los tipos inferidos para las sustituciones de prueba. Una anotación explícita de `Module` o una llamada a `.use<Requirements, Provides>()` publica los tipos para leer los servicios proporcionados. Para sustituirlos en pruebas, conserva el contrato inferido. Si el módulo declara una entrada de ámbito, publica el tipo de valor que acepta.

## Importaciones dinámicas

Usa `import()` cuando un módulo opcional o específico de una ruta deba cargarse como un chunk de JavaScript separado.

```ts
const { reportsModule } = await import('./reports.module')
const container = new Container().use(reportsModule)
```

El runtime carga y evalúa `reports.module` antes de ejecutar `.use()`. Después, `.use()` ejecuta el módulo de forma síncrona, añade sus registros y devuelve el contenedor con el tipo inferido. Una importación dinámica no convierte esos servicios en asíncronos; usa `registerAsyncFactory` cuando la inicialización del propio servicio sea asíncrona.

En el navegador, usa este patrón en el límite de una ruta o funcionalidad, y solo si el bundler genera un chunk separado que ningún otro código importa de forma estática. Construye el contenedor de la funcionalidad después de cargar ese chunk. En un backend, prefiere importaciones estáticas durante un inicio normal. Una importación dinámica resulta útil para funcionalidades opcionales elegidas por la configuración del despliegue o para rutas serverless sensibles al cold start, donde el código y las dependencias sin usar deben permanecer sin cargar. En ambos runtimes, monta el contenedor antes de la primera resolución o de llamar a `createScope()`; no modifiques el contenedor de la aplicación en cada petición.

Si la clave se selecciona en runtime, compárala con las claves conocidas antes de resolverla. `.has()` solo devuelve un booleano de registro. Consulta [Claves dinámicas](./type-safety#claves-dinamicas).

## Comprobación del compilador

Un módulo con nombre no se puede instalar hasta que el grafo contenga sus requisitos declarados:

```ts twoslash
// @errors: 2345
import { Container, type Module, type SpecMap } from '@inferdi/inferdi'

type Requirements = SpecMap<{ config: { env: string } }>
type Provides = SpecMap<{ feature: string }>

const addFeature: Module<Requirements, Provides> = (container) =>
  container.registerFactory('feature', (c) => c.get('config').env, ['config'])

new Container().use(addFeature) // [!code error]

const app = new Container()
  .registerValue('config', { env: 'test' })
  .use(addFeature)

const feature = app.get('feature')
//    ^?
```
