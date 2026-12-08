---
description: "Installe InferDI, résous ton premier service typé, ajoute un scope par requête et configure les runtimes de développement et de production."
---

# Démarrage rapide

Crée un annuaire d’utilisateurs, résous-le par sa clé, puis donne à chaque requête son propre contexte.

## Installation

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

Utilise TypeScript 5.2 ou une version ultérieure. Les commandes pour Bun et Deno figurent dans [Installation](./installation).

## Construire le graphe

Dans `quick-start-sync.ts`, enregistre la table des noms et indique sa clé dans le tuple de dépendances. InferDI transmet la table au constructeur de `UserDirectory`.

<<< ../../../snippets/quick-start-sync.ts#graph

## Résoudre un service typé {#resoudre-les-services}

Ajoute ces lignes au même fichier. TypeScript déduit `UserDirectory` de la clé `'users'`. Quand tu exécutes le fichier avec ton environnement TypeScript, l’appel affiche `Ada`.

<<< ../../../snippets/quick-start-sync.ts#resolve

Essaie de remplacer le tuple de dépendances par `['userName']`. TypeScript signale l’erreur sur l’enregistrement dans l’éditeur ou à l’exécution de `tsc`, car le graphe contient `'userNames'`.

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

Rétablis `['userNames']` avant de continuer.

## Partager l’annuaire et isoler chaque requête {#choisir-les-durees-de-vie}

Garde `'users'` en `singleton`, la durée de vie par défaut. Les lectures réutilisent le même annuaire, y compris depuis les scopes enfants. L’identifiant change pour chaque requête. Déclare-le comme entrée de scope et utilise `scoped` pour obtenir une instance de `RequestUsers` par scope de requête.

Enregistre cet exemple sous `quick-start-scope.ts` à côté du premier fichier.

<<< ../../../snippets/quick-start-scope.ts

`await handle('req-1', 'u1')` renvoie `{ requestId: 'req-1', name: 'Ada' }`. Le bloc `finally` ferme le scope enfant même si le traitement lève une exception. Les données renvoyées peuvent survivre au scope. L’annuaire partagé appartient au conteneur racine, que tu fermes à l’arrêt de l’application. Utilise `transient` pour créer un service à chaque résolution. [Entrées de scope](../core/scope-inputs) · [Scopes et libération](../core/scopes)

## Activer les diagnostics de développement

Avec le paquet npm et l’import racine de cet exemple, lance le code compilé avec `node --conditions=development dist/main.js` pour activer les diagnostics. Voir [Développement et production](./runtime-selection) pour un exemple de vérification du graphe et le choix de l’implémentation au déploiement.

## Continuer dans ton application {#pour-continuer}

Sépare les définitions de services de leur assemblage dans le [point de composition](./composition-root), ou intègre des scopes typés via les [adaptateurs de framework](../adapters/). [Pourquoi InferDI ?](./why-inferdi) explique l’architecture de ce fonctionnement.
