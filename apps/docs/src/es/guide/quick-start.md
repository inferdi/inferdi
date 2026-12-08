---
description: "Instala InferDI, resuelve tu primer servicio tipado, añade un scope por petición y configura el runtime de desarrollo y producción."
---

# Inicio rápido

Crea un directorio de usuarios, resuélvelo por clave y da un contexto propio a cada petición.

## Instalación

::: code-group

```bash [pnpm]
pnpm add @inferdi/inferdi
```

```bash [npm]
npm install @inferdi/inferdi
```

```bash [yarn]
yarn add @inferdi/inferdi
```

:::

Usa TypeScript 5.2 o posterior. Encontrarás los comandos para Bun y Deno en [Instalación](./installation).

## Construir el grafo

En `quick-start-sync.ts`, registra el mapa de nombres e indica su clave en la tupla de dependencias. InferDI pasa el mapa al constructor de `UserDirectory`.

<<< ../../../snippets/quick-start-sync.ts#graph

## Resolver un servicio tipado {#resolver-servicios}

Añade estas líneas al mismo archivo. TypeScript infiere `UserDirectory` a partir de la clave `'users'`. Al ejecutar el archivo con tus herramientas de TypeScript, la llamada imprime `Ada`.

<<< ../../../snippets/quick-start-sync.ts#resolve

Prueba a cambiar la tupla de dependencias del registro a `['userName']`. TypeScript marca el registro en el editor o al ejecutar `tsc`, porque el grafo contiene `'userNames'`.

```ts twoslash
// @errors: 2554
import { Container } from '@inferdi/inferdi'

class UserDirectory {
  constructor(private readonly names: ReadonlyMap<string, string>) {}
}

new Container()
  .registerValue('userNames', new Map([['u1', 'Ada']]))
  .registerClass('users', UserDirectory, ['userName']) // [!code error]
```

Restaura `['userNames']` antes de continuar.

## Compartir el directorio y aislar cada petición {#elegir-tiempos-de-vida}

Mantén `'users'` como `singleton`, el valor predeterminado. Las lecturas reutilizan el mismo directorio, también desde los scopes hijos. El ID cambia en cada petición. Decláralo como entrada de scope y usa `scoped` para tener una instancia de `RequestUsers` por scope de petición.

Guarda este archivo como `quick-start-scope.ts` junto al primero.

<<< ../../../snippets/quick-start-scope.ts

`await handle('req-1', 'u1')` devuelve `{ requestId: 'req-1', name: 'Ada' }`. El bloque `finally` cierra el scope hijo aunque falle el trabajo de la petición. Los datos devueltos pueden sobrevivir al scope. El directorio compartido pertenece al contenedor raíz, que cierras al apagar la aplicación. Usa `transient` cuando necesites crear el servicio en cada resolución. [Entradas de scope](../core/scope-inputs) · [Scopes y liberación](../core/scopes)

## Activar los diagnósticos de desarrollo

Con el paquete de npm y el import raíz del ejemplo, ejecuta el código compilado con `node --conditions=development dist/main.js` para activar los diagnósticos. En [Desarrollo y producción](./runtime-selection) encontrarás un ejemplo para comprobar el grafo y seleccionar la implementación para el despliegue.

## Continuar en tu aplicación {#siguiente-paso}

Separa las definiciones de servicios de su ensamblado en la [raíz de composición](./composition-root) o incorpora scopes tipados con los [adaptadores de framework](../adapters/). [Por qué InferDI](./why-inferdi) explica la arquitectura de este flujo de trabajo.
