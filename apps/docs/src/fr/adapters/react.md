# Intégration React

`@inferdi/react` permet à React d’utiliser des conteneurs. `@inferdi/react/scopes` lui permet de gérer la durée de vie des scopes.

## Installation

```bash
pnpm add @inferdi/inferdi @inferdi/react react@^19.2.0
```

React `19.2.0` ou une version plus récente de la branche 19 est requis. L’adaptateur n’importe pas `react-dom` : l’application garde le choix de son moteur de rendu. Node.js 16+ pour le SSR classique et TypeScript 5.2+. Le provider de scopes gérés utilise `useEffectEvent`, disponible depuis React 19.2.

Lors de l’installation depuis JSR, React est une dépendance directe, car [JSR ne prend pas en charge les peer dependencies](https://github.com/jsr-io/jsr/issues/880). Un changement de version peut laisser une seconde copie de React installée et provoquer `Invalid hook call`. Avec pnpm 10, définis `pnpm.overrides` dans le `package.json` racine avec la version de React utilisée par ton application, identique à celle de `react-dom`.

```json
{
  "pnpm": {
    "overrides": {
      "react": "19.2.8"
    }
  }
}
```

Exécute `pnpm install` après avoir modifié cette configuration.

## Lier un type exact de conteneur

Déclare les liaisons au niveau du module. Chaque appel possède son contexte React et un état de graphe InferDI exact.

<<< ../../../snippets/react.tsx#binding

Une liaison pour une racine dont certaines entrées manquent ne peut pas accepter un scope enfant affiné. Crée une liaison distincte à partir du type de retour exact de la fonction qui fournit ces entrées.

## Providers externes

`Provider` expose un conteneur appartenant à l’appelant et ne le libère jamais. Utilise-le pour les racines d’application, scopes de requête créés sur le serveur et fixtures de test.

<<< ../../../snippets/react.tsx#external

Remplacer `container` suit la sémantique habituelle du contexte React. Les providers imbriqués sélectionnent le conteneur le plus proche. Le code de démarrage ou de requête gère la libération après le démontage ou la fin du flux.

## Hooks de services et Suspense

`useService` accepte les clés synchrones prêtes de durée de vie singleton ou scoped. `useAsyncService` et `useAsyncServices` acceptent les clés prêtes asynchrones déclaratives ou mixtes et transmettent des promesses stables en cache à `use` de React.

<<< ../../../snippets/react.tsx#async

Le hook de tuple démarre tous les services avant la première suspension. Les rejets atteignent l’Error Boundary la plus proche. Les clés transient sont refusées : les tentatives de rendu pourraient allouer des instances dont React ne peut pas gérer la responsabilité. Résous-les plutôt dans un événement ou un Effect.

## Rendu serveur

Pour un SSR classique complet, laisse le gestionnaire HTTP posséder un scope de requête affiné exact :

<<< ../../../snippets/react.tsx#ssr

L’intégration HTTP doit interrompre le rendu si nécessaire et libérer le scope après la fin du flux ou une déconnexion. Les conteneurs ne sont pas sérialisés dans le HTML. Les React Server Components et les utilitaires de cycle de vie propres à Next.js ne font pas partie de ce paquet.

Pour exposer le scope seulement après une préparation réussie, crée et prépare-le dans le code de l’application. Passe-le au `Provider` ordinaire et libère-le lorsque l’application a fini de l’utiliser.

## Scopes enfants gérés

Importe `inferdiReactScope` lorsqu’un sous-arbre client doit posséder son scope. Fournis une fabrique synchrone. `ScopeProvider` crée le scope dans un effet après le commit et appelle `scope.dispose()` à son remplacement ou à son démontage.

<<< ../../../snippets/react.tsx#managed

Il n’existe pas d’option pour désactiver cette libération. Si le travail doit survivre au composant, crée et gère le scope hors de React et passe-le à `Provider`.

## Identité et libération

L’objet conteneur parent et `scopeKey` définissent une génération gérée. `input` est un instantané des données lu au démarrage réel de cette génération. Modifier seulement `input` ne recrée ni ne met à jour le scope.

Quand `scopeKey` change, le même provider affiche son fallback pendant la libération de l’ancien scope. La prop React `key` remonte le provider avec une file d’attente distincte.

La libération des descendants gérés se termine avant celle de leur ancêtre. Les générations obsolètes sont ignorées. La génération qui démarre lit la dernière valeur de `input` validée par React.

## Strict Mode et Activity

L’adaptateur ne crée aucun scope pendant le rendu, l’initialisation différée d’un état ou l’évaluation d’un module. La répétition des Effects en Strict Mode crée des générations distinctes et attend la libération de la première avant de créer la seconde.

Masquer avec React `Activity` déconnecte les Effects et termine la génération gérée, même si React conserve l’état du composant. La réapparition crée une nouvelle génération. Place un `Provider` externe hors de cette limite si le scope doit survivre au masquage.

Les Effects gérés ne s’exécutent pas sur le serveur. `ScopeProvider` affiche son fallback côté serveur et pendant le premier rendu d’hydratation, puis crée le scope après le commit client.

Une copie superficielle conserve la fonction `useContainer` et l’ordre de libération. Les scopes enfants gérés terminent leur nettoyage avant le parent. Un `Provider` externe laisse la responsabilité à l’appelant.

## Erreurs

Les erreurs de la fabrique atteignent l’Error Boundary la plus proche. Les erreurs de libération vont au callback synchrone `onDisposeError` ou à `console.error`. Pour lancer une remontée asynchrone, appelle `void reportCleanupError(error)` dans le callback.
