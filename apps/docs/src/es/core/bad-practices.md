# Malas prácticas

Conserva el contenedor devuelto por cada registro y cada llamada a `.use()`. Una referencia anterior apunta al mismo objeto en ejecución, pero conserva un tipo de grafo anterior. Ejecuta la composición y la limpieza con `@inferdi/inferdi/development` para detectar los errores que el contenedor puede observar.

<h6 id="stale-builder-references" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

## Reutilizar una referencia anterior

Cada registro actualiza el objeto y lo devuelve con un tipo de grafo más preciso. Aquí `base` conserva el tipo de un grafo vacío, así que el registro duplicado compila. El runtime de desarrollo lanza `KEY_COLLISION` antes de modificar el registro.

```ts
import { Container } from '@inferdi/inferdi/development'

const base = new Container()
const app = base.registerValue('port', 8080)
base.registerValue('port', 8081) // [!code error]
```

## Por qué el compilador permite este código

TypeScript comprueba las claves a partir del tipo de grafo del receptor. El mismo registro duplicado en `app` daría un error de tipos porque el tipo ya incluye `port`. Cuando cambia un objeto mutable, TypeScript no actualiza los tipos de grafo de las demás referencias. Producción presupone un grafo válido, así que el resultado de un registro duplicado queda sin especificar.

## Conserva la última referencia devuelta

```ts twoslash
import { Container } from '@inferdi/inferdi'

const app = new Container()
  .registerValue('port', 8080)
  .registerFactory('serverUrl', (c) => `http://localhost:${c.get('port')}`, ['port'])

app.get('serverUrl')
```

Usa el resultado de cada registro y de cada llamada a `.use()`. Dentro de un módulo, registra a través del `ModuleContainer` recibido y devuelve el resultado del último registro. Todas las ramas deben añadir las mismas claves de salida. Consulta [Módulos](./modules).

Los scopes hijos existentes ven en ejecución las claves libres añadidas a un ancestro. Sus tipos siguen describiendo el grafo con el que se crearon y `.has()` solo devuelve un booleano de registro. Si el código necesita acceso tipado a la clave nueva, crea un scope desde la referencia refinada al padre.

## No uses `register*` como API de reemplazo

Elige las implementaciones durante la composición y registra cada clave una vez por rama. En desarrollo, las claves principales, las compañeras lazy y las entradas de scope ya suministradas pueden causar colisiones. Esto incluye un registro tardío en un ancestro si la clave ya está ocupada en un descendiente activo.

Para fixtures de prueba, importa `Container` desde `@inferdi/inferdi/testing` y aplica `.override()` antes de resolver el grafo. Usa un valor compatible con el tipo original del servicio, incluida su envoltura lazy si corresponde. Una entrada local de `registerValue()` ya está en caché, así que pasa otro valor al construir el fixture. Consulta [Pruebas y sustituciones](./testing).

## Tratar un valor Promise como un registro asíncrono

Una Promise devuelta por una fábrica registrada con `registerFactory()` es el valor de un servicio síncrono. Un constructor que depende de él recibe la Promise misma. Para que InferDI espere a la inicialización antes de pasar el resultado a los dependientes, usa `registerAsyncFactory()` con dependencias explícitas y resuelve con `getAsync()`. Consulta [Dependencias asíncronas](./async-dependencies).

## Service locator en la lógica de negocio

Pasar el contenedor a un servicio de dominio oculta sus dependencias reales y aplaza los fallos por claves ausentes. Pasa el servicio directamente:

```ts
class UserController {
  constructor(
    private readonly container: AppContainer // [!code --]
    private readonly users: UserRepo // [!code ++]
  ) {}

  show(id: string) {
    return this.container.get('users').find(id) // [!code --]
    return this.users.find(id) // [!code ++]
  }
}
```

Declara las dependencias en las tuplas del constructor o de la fábrica. Si la composición necesita una fábrica con resolver, usa el que recibe el callback. Un contenedor capturado desde fuera puede resolver un servicio en otro scope de petición y oculta la dependencia al tipo de grafo.

## Scope de petición global

Un scope global mutable puede filtrar valores entre peticiones concurrentes. Créalo y ciérralo dentro del límite de la petición:

```ts
let currentScope = root.createScope({ request }) // [!code warning]

async function handle(request: Request) {
  const scope = root.createScope({ request }) // [!code focus]
  try {
    const handler = await scope.getAsync('handler')
    return await handler.run()
  } finally {
    await scope.dispose()
  }
}
```

Si un stream o una tarea en segundo plano usa servicios del scope después de que retorne el handler, mantén el scope abierto hasta que termine ese trabajo. Sigue el [ciclo de vida del adaptador](../adapters/) al transferir la limpieza a la aplicación.

## Borrar el tipo concreto del contenedor

Una anotación `Container` descarta el estado acumulado del grafo. Deja que se infiera el retorno del builder y deriva los aliases desde él:

```ts
const buildContainer = (): Container => new Container() // [!code --]
const buildContainer = () => new Container() // [!code ++]
  .registerClass('users', UserRepo, [])

type AppContainer = ReturnType<typeof buildContainer>
```

Aplica `ReturnType` a una función concreta de construcción o apertura de scopes. En un módulo con nombre, `satisfies Module<Requirements, Provides>` comprueba la interfaz pública y conserva los tipos inferidos necesarios para las sustituciones de prueba. Consulta [Módulos](./modules).

## Perder la propiedad

Crear un scope sin una ruta de limpieza deja vivos sus servicios scoped. Limpia en el mismo límite del ciclo de vida donde lo creas:

```ts
async function handle(request: Request) {
  const scope = root.createScope({ request }) // [!code --]
  await using scope = root.createScope({ request }) // [!code ++]
  const handler = await scope.getAsync('handler')
  return await handler.run()
}
```

Si los servicios que posee el scope pueden inicializarse o liberarse de forma asíncrona, usa `await using` o `try/finally` con `await scope.dispose()`. El código que abrió el scope inicia la liberación al terminar el trabajo. Una fábrica o un método de liberación que espere el cierre de su propio contenedor puede provocar un interbloqueo.

Al apagar la aplicación, cierra cada scope hijo antes que sus ancestros. Cerrar el padre deja a cada hijo a cargo de sus propios recursos. Iniciar una resolución en esa rama incumple el contrato, incluso para servicios del hijo ya en caché. Un recurso desechable creado por una fábrica o clase solo puede tener un propietario de caché. Los valores, sustituciones, entradas de scope y resultados transient siguen siendo propiedad del llamante. Consulta [Scopes y liberación](./scopes).
