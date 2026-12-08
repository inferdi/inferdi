---
description: "Por qué elegir InferDI para TypeScript. Comprueba el grafo al compilar, diagnostica su ensamblado en desarrollo y despliega un contenedor compacto."
---

# Por qué InferDI

Elige InferDI si quieres que TypeScript compruebe cómo se ensambla tu aplicación y necesitas gestionar instancias a lo largo de peticiones, tareas u otros ciclos de vida. Escribes el ensamblado en TypeScript, lo ejecutas en desarrollo con diagnósticos detallados y despliegas el mismo código con un runtime de producción más pequeño.

## Comprobar el grafo en el editor {#comprobar-la-composicion-como-un-grafo}

Un contenedor puede devolver un `AuditLog` tipado y saber poco de cómo se construyó. InferDI incorpora al tipo del contenedor cada clave declarada, el tipo del servicio, su tiempo de vida y los requisitos para resolverlo. Así TypeScript puede comprobar el siguiente registro con el grafo que ya has construido.

```ts twoslash
// @errors: 2554
import { Container } from '@inferdi/inferdi'

class RequestContext {
  requestId = ''
}

class AuditLog {
  constructor(readonly context: RequestContext) {}
}

new Container()
  .registerClass('requestContext', RequestContext, [], 'scoped')
  .registerClass('auditLog', AuditLog, ['requestContext']) // [!code error]
```

El argumento encaja con el constructor. El problema es el tiempo de vida. `'auditLog'` es un singleton por defecto y retendría el estado de una petición entre peticiones. TypeScript marca el registro. Si el registro de auditoría necesita ese contexto, decláralo como `scoped`. El compilador también puede detectar claves ausentes o duplicadas, argumentos incompatibles y lecturas que requieren resolución asíncrona o entradas de scope aún pendientes. Al refactorizar un servicio puedes ver el fallo en el editor antes de invocar una ruta. [Seguridad de tipos](../core/type-safety)

## Una API, un contrato, dos runtimes optimizados

TypeScript comprueba lo que puedes expresar en los tipos del grafo. Otros hechos dependen de la ejecución, como qué rama registra una clave o si un scope capturado sigue abierto. Prueba el ensamblado y el ciclo de vida de tu aplicación con el runtime de desarrollo. Si un callback lee un servicio ya en caché a través de un scope cuyo padre ya se ha cerrado, obtienes `CONTAINER_DISPOSED`. El diagnóstico puede indicar la operación, la clave y la ruta de resolución cuando están disponibles.

Desarrollo y producción son implementaciones independientes del mismo contrato de aplicación. En un grafo válido, ambas mantienen la reutilización de instancias, la identidad de las promesas, el orden de inicialización y la propiedad de los recursos. El cargador elige una implementación al resolver la entrada del paquete. En desarrollo se pueden seguir las rutas de resolución e inspeccionar lecturas en caché. Producción incluye el código necesario para resolver y liberar recursos, sin el seguimiento de diagnóstico ni comprobaciones de modo.

Comprueba el mismo grafo con las dos implementaciones y verifica el resultado de la compilación. [Desarrollo y producción](./runtime-selection)

## Reducir el trabajo de resolución en producción {#un-runtime-pequeno-que-hace-trabajo-real}

Cuando `get()` encuentra la clave en la caché local, producción devuelve el valor tras un `Map.get()`. Puede prescindir de la búsqueda en el registro y de la llamada al constructor. Si falla la búsqueda en caché, el contenedor sigue tus registros, resuelve las dependencias declaradas y almacena las instancias según su tiempo de vida. El núcleo tiene cero dependencias de runtime y la resolución prescinde de la reflexión de metadatos y los proxies.

La entrada ESM de producción de InferDI 7.0 ocupa **9.021 bytes minificada y 3.210 bytes con gzip** al empaquetarla con esbuild para Node 16.

Consulta [Rendimiento](./performance) para comparar ambos runtimes y conocer el alcance de las mediciones.

## Mantener el contenedor en la raíz de composición {#la-logica-de-negocio-sigue-siendo-codigo-normal}

<span id="que-anade-al-ensamblado-manual"></span>

La inyección manual por constructor funciona bien en un grafo pequeño. Mantiene visibles las dependencias y TypeScript comprueba cada llamada a `new`. Al crecer el grafo, también tienes que coordinar qué instancias reutilizas, cuándo están listas en un scope y quién las libera. InferDI da un contrato a todo ese ensamblado y permite seguir usando las mismas clases y funciones.

Elige implementaciones y enumera sus dependencias en la raíz de composición. Los servicios reciben argumentos normales y pueden mantenerse independientes de los imports del contenedor, los decoradores y las búsquedas de servicios. Una prueba unitaria puede construir un servicio con una dependencia falsa. Cambiar un registro o un framework afecta al código de composición e integración. [Raíz de composición](./composition-root)

## Dar un tiempo de vida a cada unidad de trabajo {#scopes-y-propiedad-explicita}

Un scope de petición puede heredar un cliente compartido y aportar su propio contexto. Los tipos del grafo indican cuándo está disponible ese contexto. Declara un cliente de inicialización asíncrona para que las clases que lo consumen también se resuelvan de forma asíncrona. Una dependencia lazy aplaza la resolución hasta su uso. Los módulos tipados permiten mover registros a distintos archivos y comprobar sus requisitos al ensamblarlos.

El tiempo de vida también determina quién posee los recursos en caché. Al cerrar el contenedor propietario de la caché, este libera las instancias de clase y factory que tienen un método de liberación. Los valores que suministras y los resultados transitorios quedan a cargo del llamador. Así sabes dónde compartir una instancia y en qué punto liberarla. [Scopes y liberación](../core/scopes) · [Dependencias asíncronas](../core/async-dependencies) · [Inyección lazy](../core/lazy-injection) · [Módulos](../core/modules)

## Usar el ciclo de vida del framework

Los adaptadores de Fastify, Hono, Koa, Express y Elysia exponen un contenedor o scope de petición tipado y pueden liberar los scopes que poseen en el límite de ciclo de vida que admite el framework. En React, un proveedor expone a los hooks tipados un contenedor de la aplicación. Un proveedor de scopes gestionados es opcional y se encarga de los scopes en el cliente. El framework sigue gestionando el enrutado y el renderizado. El mismo ensamblado puede servir a una entrada HTTP o a un worker. [Adaptadores de framework](../adapters/)

## Conocer los límites del contrato de DI {#hasta-donde-llegan-las-garantias}

InferDI comprueba las dependencias declaradas, su disponibilidad y las operaciones de ciclo de vida que puede observar. Los tipos estructurales de TypeScript comprueban la compatibilidad de las formas. Tu aplicación decide qué significan los valores, valida los datos de dominio y establece cuándo empieza y termina el trabajo. Los diagnósticos de desarrollo siguen las operaciones de DI hasta donde lo permite su visibilidad en código asíncrono arbitrario.

Construye un grafo y comprueba dónde aparecen los diagnósticos. [Inicio rápido](./quick-start)
