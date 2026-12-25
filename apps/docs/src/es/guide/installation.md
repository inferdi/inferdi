# Instalación

InferDI se publica en npm y JSR con nombres de paquete y versiones coincidentes. Usa instalaciones compatibles con npm para Node y Bun, o JSR para Deno y runtimes que prefieran las fuentes en TypeScript.

Esta guía se refiere a InferDI 7. Usa versiones 7.x compatibles del núcleo y de sus adaptadores.

## Node.js

```bash
npm install @inferdi/inferdi
pnpm add @inferdi/inferdi
yarn add @inferdi/inferdi
```

```ts
import { Container } from '@inferdi/inferdi'
```

## Bun

```bash
bun add @inferdi/inferdi
bunx jsr add @inferdi/inferdi
```

```ts
import { Container } from '@inferdi/inferdi'
```

Con el paquete npm, usa `bun --conditions=development main.ts` para activar los diagnósticos. La instalación desde JSR usa producción en la raíz.

## Deno

```bash
deno add jsr:@inferdi/inferdi
```

```ts
import { Container } from '@inferdi/inferdi'
```

También puedes importar directamente:

```ts
import { Container } from 'jsr:@inferdi/inferdi'
```

Con un import directo de JSR en Deno, usa `jsr:@inferdi/inferdi/development` para diagnósticos, `jsr:@inferdi/inferdi/production` para producción y `jsr:@inferdi/inferdi/testing` para sustituciones de prueba.

## Requisitos

| Runtime    | Requisito                                    |
|------------|----------------------------------------------|
| Node.js    | 16 o más reciente para el paquete del núcleo |
| Bun        | 1.0 o más reciente                           |
| Deno | 1.42+ para `deno add` con JSR |
| TypeScript | 5.2 o posterior                              |

Versiones mínimas de Node.js para InferDI y las versiones instaladas de los frameworks

| InferDI | Node.js |
| --- | --- |
| `@inferdi/inferdi`, [React](../adapters/react) | 16+ |
| [Hono 4](../adapters/hono) (el host debe proporcionar Fetch) | 16.9+ |
| [Hono 5](../adapters/hono) | 22.12+ |
| [Koa](../adapters/koa), [Express](../adapters/express) | 18+ |
| [Fastify](../adapters/fastify), [Elysia 1](../adapters/elysia) (`^1.4.20`) | 20+ |
| [Elysia 2](../adapters/elysia2) (`^2.0.0-rc.7`) | 22.18+ |

En versiones de Node anteriores a `Symbol.dispose` y `Symbol.asyncDispose` nativos, InferDI instala un polyfill de símbolos al importar para que la interoperabilidad con Explicit Resource Management siga funcionando.

Las declaraciones publicadas referencian por sí mismas la biblioteca de tipos de Explicit Resource Management. Los consumidores que apunten a ES2022 no necesitan añadir `ESNext.Disposable` a la configuración `lib` de TypeScript.

Consulta [Desarrollo y producción](./runtime-selection) para elegir las entradas de aplicación, desarrollo y pruebas.

## Instalación de adaptadores

Cada adaptador tiene una página dedicada con sus reglas de tiempo de vida y su configuración de tipos.

Instala el paquete del núcleo, el paquete del adaptador y el peer del framework:

### React

```bash
pnpm add @inferdi/inferdi @inferdi/react react@^19.2.0
```

### Fastify

```bash
pnpm add @inferdi/inferdi @inferdi/fastify fastify@^5
```

### Hono

```bash
pnpm add @inferdi/inferdi@7 @inferdi/hono@7 hono
```

Para Hono 4, usa `hono@^4` con los mismos paquetes de InferDI. La [guía del adaptador de Hono](../adapters/hono) describe la compatibilidad con TypeScript y JSR.

### Koa

```bash
pnpm add @inferdi/inferdi @inferdi/koa koa@^3
pnpm add -D @types/koa@^3
```

### Express

```bash
pnpm add @inferdi/inferdi @inferdi/express express@^5
pnpm add -D @types/express@^5
```

### Elysia 1

```bash
pnpm add @inferdi/inferdi @inferdi/elysia 'elysia@^1.4.20'
```

### Elysia 2

```bash
pnpm add @inferdi/inferdi@^7.0.2 @inferdi/elysia2@^7.0.2 elysia@^2.0.0-rc.7
```

Para Elysia, ejecuta el comando que corresponda a tu versión. La [guía de Elysia 2](../adapters/elysia2) indica las versiones del adaptador HTTP para Node y de Bun probadas con rc.7.
