# Errores

La tabla muestra ejemplos de mensajes de diagnóstico de desarrollo. Cada mensaje comienza con un código como `InferDI [KEY_COLLISION]` y puede incluir la operación, la clave y la ruta de resolución. Producción mantiene los errores necesarios para ejecutar el grafo, como una clave ausente. Usa desarrollo para diagnosticar infracciones del contrato de DI.

| Disparador                                                  | Forma del mensaje                                                                            |
|-------------------------------------------------------------|----------------------------------------------------------------------------------------------|
| `.get(k)` sobre una clave inexistente                       | `Key "k" not found`                                                                          |
| Resolver en un contenedor liberado                          | `Container is disposed (key: "k")`                                                           |
| Resolver con un ancestro liberado                           | `Ancestor container is disposed (key: "k")`                                                  |
| `createScope()` después de liberar                          | `Cannot create scope from a disposed container`                                              |
| Registro después de liberar                                 | `Cannot register on a disposed container (key: "k")`                                         |
| Registro con clave duplicada | `Key "k" is already registered or supplied as a scope input` |
| El registro y su acceso diferido usan la misma clave | `Registration key and lazy key both use "k"` |
| La resolución heredada entra en conflicto con un registro hijo | `Inherited resolution conflicts with local key "k"` |
| La resolución heredada entra en conflicto con una entrada del scope | `Inherited resolution conflicts with scope input "k"` |
| Clave scoped resuelta desde la raíz     | `Scoped "k" cannot be resolved from the root container. Use createScope().`                  |
| Violación del tiempo de vida singleton                      | `Singleton "x" cannot depend on scoped "y"...`                                               |
| Ciclo síncrono                                              | `Circular dependency detected: a -> b -> a...`                                               |
| Liberación síncrona sobre un recurso asíncrono              | `Sync [Symbol.dispose] called on a resource whose .dispose() returned a Promise...`          |
| Liberación síncrona sobre una inicialización async en caché | `Sync [Symbol.dispose] called on a container that cached a Promise from an async factory...` |
| Override tardío                                             | `Cannot override "k" because it has already been resolved...`                                |
| Override en un contenedor liberado                          | `Cannot override on a disposed container (key: "k")`                                         |

Durante la liberación síncrona, InferDI intenta observar los rechazos de las promesas nativas en caché y de las devueltas por un método de liberación que ya se ha llamado. Los thenables personalizados no se inician.

Durante la liberación asíncrona, una dependencia fallida y sus registros dependientes pueden rechazar con el mismo objeto `Error`. InferDI informa de ese objeto una vez. Los objetos distintos siguen siendo causas distintas de `AggregateError`, aunque sus mensajes coincidan.

## Ciclos entre factorías asíncronas

Desarrollo detecta ciclos síncronos durante la resolución previa y puede informar de ciclos de espera que se establezcan mediante adopción observable de Promises. Las esperas indirectas en continuaciones asíncronas pueden quedar fuera de su alcance, incluso si la inicialización nunca termina. Extrae la inicialización compartida a una dependencia anterior.

## Errores de limpieza en los adaptadores

Los errores de limpieza de un adaptador que ocurren después de producir una respuesta nunca se exponen al cliente. Se enrutan a `onDisposeError` o al sink de respaldo del adaptador.

Los fallos de configuración (setup) son distintos: se expone el error de setup original, y cualquier fallo de limpieza durante la liberación del setup se enruta al sink sin agregarse al error expuesto.

Desarrollo detecta ciclos síncronos y problemas de tiempo de vida dentro del mismo árbol, incluso si el servicio de vida corta está en caché. Usa `getAsync()` para resolver registros asíncronos declarativos.

El resolver de una fábrica con tupla comprueba las lecturas contra su propio registro, incluso después de `await`. Una lectura desde un contenedor capturado por separado aún se puede comprobar como operación de DI. Desarrollo puede desconocer qué inicialización asíncrona la solicitó.
