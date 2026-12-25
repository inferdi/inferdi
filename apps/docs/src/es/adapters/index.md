# Adaptadores de frameworks

Los adaptadores de InferDI conectan tipos exactos de contenedor con los límites del lifecycle del framework. Los adaptadores HTTP crean un request scope y lo exponen en la ubicación nativa. El adaptador de React proporciona un context tipado y también puede poseer un scope secundario creado en el cliente.

Ese es todo el trabajo. Los adaptadores son una fina capa de pegamento del ciclo de vida: el mismo diseño que mantiene a [`@inferdi/inferdi`](https://github.com/inferdi/inferdi/tree/main/packages/inferdi) sin dependencias también mantiene los decoradores, el escaneo de controladores, la inyección de parámetros de handlers y el descubrimiento de rutas fuera del núcleo. Optas por el ciclo de vida de las peticiones de un framework, no por la idea que ese framework tenga de la inyección de dependencias.

## Paquetes

| Paquete                                                                             | Framework  | Ubicación del scope | Modo solo raíz |
|-------------------------------------------------------------------------------------|------------|---------------------|----------------|
| [`@inferdi/fastify`](https://github.com/inferdi/inferdi/tree/main/packages/fastify) | Fastify v5 | `request.di`        | sí             |
| [`@inferdi/hono`](https://github.com/inferdi/inferdi/tree/main/packages/hono)       | Hono v4/v5    | `c.var.di`          | no             |
| [`@inferdi/koa`](https://github.com/inferdi/inferdi/tree/main/packages/koa)         | Koa v3     | `ctx.state.di`      | no             |
| [`@inferdi/express`](https://github.com/inferdi/inferdi/tree/main/packages/express) | Express 5  | `req.di`            | no             |
| [`@inferdi/elysia`](https://github.com/inferdi/inferdi/tree/main/packages/elysia) | [Elysia 1](./elysia) `^1.4.20` | `context.di` | sí |
| `@inferdi/elysia2` | [Elysia 2](./elysia2) `^2.0.0-rc.7` | `context.di.scope` | sí |
| [`@inferdi/react`](https://github.com/inferdi/inferdi/tree/main/packages/react)     | React 19.2+   | React context       | `Provider` externo |

React usa el lifecycle del componente en vez del lifecycle de petición descrito abajo. Su `Provider` externo nunca libera el contenedor; su managed `ScopeProvider` crea el scope tras el commit y siempre lo libera. Consulta el [adaptador de React](./react).

## Contrato común del ciclo de vida

En modo con scope, una petición suele pasar por cuatro etapas.

1. **Crea** el scope a partir del contenedor raíz (`createScope`, por defecto `root.createScope()`). Elysia 2 lo crea tras validar la entrada.
2. **Configura** el scope con `setupScope` si hace falta inicialización adicional antes de los handlers. Puede ser asíncrono. Hono, Koa y Express asignan el campo de contexto antes de `setupScope`. Ambos adaptadores de Elysia exponen el scope tras `setupScope`. Elysia 1 lo ejecuta antes de validar y Elysia 2, después. Fastify asigna `request.di` tras completar la configuración y lo habilita temporalmente para los hooks de limpieza si esta falla.
3. **Atiende** la petición. Los handlers de ruta usan el scope expuesto. Los manejadores de errores pueden usarlo si el framework se lo proporciona.
4. **Libera** el scope en el punto de finalización seguro del framework (`disposeScope`, por defecto `scope.dispose()`), salvo que se haya transferido la propiedad.

El tipo predeterminado corresponde a `root.createScope()` sin entradas. Si un contenedor estructural tiene sobrecargas ambiguas, usa `createScope: root => root.createScope()` o pasa las entradas en esa función. En opciones con nombre, `key` es obligatorio si su tipo excluye `di`. Envuelve una fábrica sobrecargada en una llamada como `createScope: (root, ctx) => open(root, ctx)` antes de anotar las opciones. La anotación puede ocultar las sobrecargas.

Si la configuración necesita entradas que aporta la fábrica, declara `createScope` como obligatorio en las opciones. Una fábrica opcional permite llamar a `root.createScope()` sin esas entradas.

### Opciones compartidas

| Opción                    | Por defecto            | Propósito                                                                                                                                   |
|---------------------------|------------------------|---------------------------------------------------------------------------------------------------------------------------------------------|
| `container`               | requerido              | Contenedor raíz expuesto a la aplicación. Los adaptadores nunca lo liberan (excepto el `disposeRootOnClose` opcional de Fastify).           |
| `createScope`             | `root.createScope()`   | Construye el scope y recibe aquí las entradas declaradas de la petición. Puede ser asíncrono.                                               |
| `setupScope`              | ninguno                | Ejecuta inicialización adicional antes de los handlers. Puede ser asíncrono.                                                                |
| `disposeScope`            | `scope.dispose()`      | Limpieza personalizada. Puede ser síncrona o asíncrona.                                                                                     |
| `autoDispose`             | `true`                 | `false`, o un predicado que devuelve `false`, cede la liberación a tu código.                                                               |
| `onDisposeError`          | sumidero por adaptador | Recibe los fallos de liberación del scope de petición: Fastify `request.log.error`, Koa `ctx.app.emit('error')`, los demás `console.error`. |
| `skipInferdiDispose(...)` | —                      | Marca una petición como propiedad de la aplicación para streaming o trabajo en segundo plano.                                               |

### Reglas de errores y de propiedad

- **Un fallo de configuración expone solo el error original.** Si `setupScope` lanza una excepción, el adaptador libera el scope a medio construir y vuelve a lanzar ese error. Un fallo de limpieza durante esta operación va a `onDisposeError` (o al sumidero) y nunca se agrega al error expuesto.
- **Un error de ruta observado anula la omisión.** `autoDispose` sigue aplicándose. Express no ve los errores de ruta ya tratados. En ambas versiones de Elysia, un `onError` anterior que devuelva una respuesta también puede impedir que el adaptador observe el error. En esos casos la omisión sigue vigente.
- **La aplicación puede hacerse cargo del scope tras el traspaso.** Con `autoDispose: false`, un predicado que devuelve `false` o un `skipInferdiDispose` efectivo, la aplicación libera el scope cuando termina su trabajo. Elysia 2 libera un scope ya creado si detecta una cancelación antes del traspaso, incluso en modo manual.
- **Los errores de limpieza después de que se produce una respuesta se enrutan al sumidero y se descartan.** La respuesta ya se envió, por lo que un fallo tardío de limpieza nunca podrá corromperla.

## Diferencias importantes

| Adaptador | Diferencia                                                                                                                                                                                        |
|-----------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Fastify | Tras el envío, la limpieza automática requiere que la cadena llegue al [hook `onResponse` de InferDI](./fastify#response-hook-errors). Una interrupción también puede bloquear el cierre si se activa la liberación de la raíz. |
| Hono      | Libera después de `await next()`; los helpers de streaming pueden devolver antes de que termine el trabajo del stream, por lo que las rutas de streaming a menudo necesitan `skipInferdiDispose`. |
| Koa       | Espera al `finish` o `close` de la respuesta de Node, por lo que los cuerpos de stream normales no necesitan un skip.                                                                             |
| Express   | No puede detectar un error de ruta gestionado aguas abajo desde un middleware basado en callbacks; una petición fallida omitida permanece como propiedad de la aplicación.                        |
| Elysia 1    | La limpieza está vinculada a `onAfterResponse`; si ese hook nunca se alcanza, el adaptador no puede liberar los recursos retenidos por el scope.                                                  |
| Elysia 2 | Usa `defer` tras el traspaso. Algunos streams envueltos pueden durar más que el scope, y una desconexión puede adelantar la limpieza a la reanudación del generador. Consulta [streams y liberación manual](./elysia2#streaming). |
