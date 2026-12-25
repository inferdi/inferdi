# Adaptador para Elysia 2

`@inferdi/elysia2` conecta InferDI con Elysia `^2.0.0-rc.7`. Crea un scope tras validar la entrada, lo expone como `di.scope` y lo libera mediante el hook `defer` de Elysia. Para Elysia `^1.4.20`, usa el [adaptador para Elysia 1 (`@inferdi/elysia`)](./elysia).

## Instalación

Requiere InferDI `^7.0.0`, la dependencia peer `elysia@^2.0.0-rc.7` y TypeScript 5.7 o posterior. La versión mínima de Node.js es 22.18. Para un servidor HTTP en Node, usa `@elysia/node@2.0.0-rc.2`, que es la versión probada. El plugin también se probó en Bun 1.4.5. Verificado con RC.7, RC.9–RC.13.

```bash
pnpm add @inferdi/inferdi@^7.0.2 @inferdi/elysia2@^7.0.2 elysia@^2.0.0-rc.7
# Para un servidor HTTP en Node
pnpm add @elysia/node@2.0.0-rc.2
```

## Scope de petición

Registra las rutas después de `.use(inferdiElysia(...))`. En este ejemplo, la ruta valida la cabecera `x-user-id` y el cuerpo JSON antes de que el plugin cree el scope de petición o ejecute `setupScope`. Si la validación rechaza la petición, se omiten ambos callbacks.

<<< ../../../snippets/elysia2.ts#request-scope

`createScope(parent, context)` obtiene de la cabecera el valor de la entrada declarada. Los callbacks reciben el contexto general de petición de Elysia. Elysia infiere los tipos del esquema de la ruta en el handler, incluido `body.quantity`. El valor de `di.scope` es la misma instancia devuelta por `createScope`, con el servicio preparado en `setupScope`. El hook separado `setupValidatedScope` pertenece al adaptador para Elysia 1.

El plugin se ejecuta tras la validación. Un esquema puede sustituir campos enteros. Acota los tipos de `body`, `query`, `params` y `headers` desde `unknown` en los hooks. Los manejadores de ruta conservan los tipos inferidos del esquema.

## Modo raíz y claves personalizadas

Con `scopePerRequest: false`, `di.scope` contiene el mismo contenedor raíz que se pasó al plugin. La aplicación es su propietaria y lo libera al apagarse. En este modo, el plugin prescinde de los hooks del ciclo de vida de la petición y las opciones de scope de petición quedan deshabilitadas.

<<< ../../../snippets/elysia2.ts#root-only

Configura `key: 'appDI'` para acceder a `appDI.scope` en cualquiera de los dos modos. Este ejemplo reutiliza el contenedor raíz anterior.

<<< ../../../snippets/elysia2.ts#custom-key

Un literal de cadena da lugar a una propiedad obligatoria. Una unión finita de literales ofrece una propiedad opcional para cada clave posible. Comprueba que la propiedad exista antes de acceder a `.scope`. La API tipada rechaza el tipo amplio `string`, los patrones abiertos de literales de plantilla, los símbolos y los nombres reservados. Entre los nombres reservados están campos nativos como `body`, `defer` y `contentType`, los campos de limpieza `phase` y `error`, nombres internos como `_arf`, claves del prototipo y nombres que comienzan por `~`.

## Opciones

| Opción | Valor por defecto | Finalidad |
| --- | --- | --- |
| `container` | Obligatoria | Contenedor raíz propiedad de la aplicación. |
| `key` | `'di'` | Propiedad del contexto que contiene `.scope`. |
| `scopePerRequest` | `true` | Usa `false` para activar el modo raíz. |
| `createScope` | `root.createScope()` | Crea el scope tras la validación. |
| `setupScope` | Ninguna | Inicializa el nuevo scope antes de ejecutar los handlers. |
| `disposeScope` | `scope.dispose()` | Libera el scope de petición. |
| `autoDispose` | `true` | Booleano o predicado de limpieza. Si vale o devuelve `false`, la aplicación se ocupa de la liberación tras el traspaso. |
| `onDisposeError` | `console.error` | Gestiona los fallos de limpieza. |

`createScope(parent, context)`, `setupScope(scope, context)`, `disposeScope(scope, context)`, el predicado `autoDispose(context)` y `onDisposeError(error, context)` pueden ejecutarse de forma síncrona o devolver una Promise. Los tres últimos reciben un contexto de limpieza con `request`, `phase` (`'setup'`, `'error'` o `'afterResponse'`), el error original o el motivo de cancelación cuando esté disponible, y la propiedad de esa instancia del plugin bajo la clave configurada.

Si el predicado falla, el adaptador informa del fallo e intenta liberar el scope. Los fallos de limpieza se envían a `onDisposeError` o, si no hay ningún manejador configurado, a `console.error`. Si el manejador también falla, se registran ambos fallos. Se conservan el error original de la petición y la respuesta.

## Ciclo de vida y responsabilidad de liberación

El adaptador usa `defer` para liberar el scope de petición. Si falla la inicialización o el adaptador detecta una cancelación antes del traspaso, libera cualquier scope ya creado, incluso en modo manual. Tras el traspaso, la liberación se rige por `autoDispose` y `skipInferdiDispose(context)`. La marca de omisión se aplica a todas las instancias de este adaptador dentro de la misma invocación de Elysia.

Si el `onError` del adaptador observa un error, la marca de omisión pierde efecto y `autoDispose` sigue aplicándose. Un `onError` anterior puede devolver una respuesta antes de que el adaptador observe el error. En ese caso, la marca sigue vigente.

## Streams y liberación manual {#streaming}

En rc.7, `defer` espera a que terminen normalmente los generadores, los eventos enviados por el servidor (SSE) y los `ReadableStream` devueltos directamente. Puede ejecutarse antes con `Response(stream)`, `bytes()` o streams introducidos por `mapResponse`. Si el cliente se desconecta, la limpieza también puede adelantarse a la reanudación de un generador suspendido en un `await`. Hazte cargo del scope si el trabajo que lo usa puede continuar después de la limpieza de Elysia. Consulta [Elysia #2065](https://github.com/elysiajs/elysia/issues/2065) para ver el comportamiento de un stream envuelto en una respuesta.

Este ejemplo construye la respuesta antes de llamar a `skipInferdiDispose(context)`. Una sola operación de liberación cubre el fin del stream, los errores de lectura, la cancelación del lector y la señal de cancelación de la petición. La fuente del ejemplo es síncrona. Con una fuente asíncrona, detenla y espera a que concluyan las operaciones en curso antes de liberar el scope por cualquiera de esas vías.

<<< ../../../snippets/elysia2-stream.ts#manual-stream
