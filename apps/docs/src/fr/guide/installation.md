# Installer InferDI

InferDI est publié sur npm et JSR avec les mêmes noms de paquets et les mêmes versions. Utilise une installation compatible npm pour Node et Bun, ou JSR pour Deno et les environnements qui privilégient les sources TypeScript.

Ce guide concerne InferDI 7. Utilise des versions 7.x correspondantes du cœur et des adaptateurs.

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

Avec le paquet npm, `bun --conditions=development main.ts` active les diagnostics. Une installation depuis JSR utilise la production à la racine.

## Deno

```bash
deno add jsr:@inferdi/inferdi
```

```ts
import { Container } from '@inferdi/inferdi'
```

L’import direct est également possible :

```ts
import { Container } from 'jsr:@inferdi/inferdi'
```

Pour les imports directs depuis JSR dans Deno, utilise `jsr:@inferdi/inferdi/development` pour les diagnostics, `jsr:@inferdi/inferdi/production` pour la production et `jsr:@inferdi/inferdi/testing` pour les substitutions de test.

## Prérequis

| Environnement | Version minimale |
|---|---|
| Node.js | 16 pour le cœur |
| Bun | 1.0 |
| Deno | 1.42+ pour `deno add` avec JSR |
| TypeScript | 5.2 |

Versions minimales de Node.js pour InferDI et les versions installées des frameworks

| InferDI | Node.js |
| --- | --- |
| `@inferdi/inferdi`, [React](../adapters/react) | 16+ |
| [Hono 4](../adapters/hono) (l’hôte fournit les API Fetch) | 16.9+ |
| [Hono 5](../adapters/hono) | 22.12+ |
| [Koa](../adapters/koa), [Express](../adapters/express) | 18+ |
| [Fastify](../adapters/fastify), [Elysia 1](../adapters/elysia) (`^1.4.20`) | 20+ |
| [Elysia 2](../adapters/elysia2) (`^2.0.0-rc.7`) | 22.18+ |

Sur les versions de Node dépourvues de `Symbol.dispose` et `Symbol.asyncDispose` natifs, InferDI ajoute ces symboles à l’import grâce à un polyfill, afin de rester compatible avec Explicit Resource Management.

Les déclarations publiées référencent elles-mêmes la bibliothèque de gestion explicite des ressources. Une application ciblant ES2022 n’a donc pas besoin d’ajouter `ESNext.Disposable` à sa configuration TypeScript `lib`.

Voir [Développement et production](./runtime-selection) pour les entrées d’application, de développement et de test.

## Installer les adaptateurs

Chaque adaptateur dispose d’une page dédiée à son cycle de vie et à sa configuration des types.

Installe le cœur, le paquet de l’adaptateur et le framework requis comme dépendance pair :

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

Pour Hono 4, utilisez `hono@^4` avec les mêmes paquets InferDI. Le [guide de l’adaptateur Hono](../adapters/hono) décrit la compatibilité avec TypeScript et JSR.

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

Pour Elysia, exécute la commande correspondant à ta version. Le [guide Elysia 2](../adapters/elysia2) indique les versions de l’adaptateur HTTP pour Node et de Bun testées avec rc.7.
