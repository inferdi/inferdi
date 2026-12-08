---
description: "Vérifie ton graphe InferDI avec les diagnostics de développement, puis contrôle le choix de l’implémentation dans ton build de production."
---

# Développement et production

Les deux implémentations d’InferDI 7 partagent la même API applicative et se comportent de la même façon sur un graphe valide. Garde le même code pour les services et l’assemblage du conteneur. L’implémentation de développement consacre du temps et de la mémoire à vérifier les opérations de DI. Elle repère par exemple l’enregistrement d’une clé en double ou une lecture depuis une portée fermée. Celle de production assure la résolution, la mise en cache et la libération des ressources avec moins de surcoût.

## Vérifier le graphe en développement

TypeScript vérifie les clés, les dépendances et les durées de vie connues grâce aux types du graphe. Lance les tests d’intégration avec l’implémentation de développement pour vérifier ce qui dépend de l’exécution. Parcours les branches de configuration et les modules que tu déploies, les enregistrements tardifs et les lectures après le démarrage. Pour les services liés à une requête, fournis les entrées de portée et teste la résolution asynchrone, l’accès différé et la libération des ressources là où ton application les utilise. Les diagnostics couvrent les violations des règles de DI que l’implémentation peut observer sur ces parcours. Les continuations asynchrones arbitraires et les attentes indirectes de promesses peuvent limiter cette observation.

L’exemple parcourt les deux branches d’un callback de module. Chaque exécution fournit un identifiant de requête, résout un rapport asynchrone dans la portée et vérifie que la fermeture de la portée a libéré le rapport. Le `finally` extérieur ferme le conteneur racine.

Enregistre l’exemple sous `main.ts`.

<<< ../../../snippets/runtime/main.ts

Dans un dossier vide, avec Node.js 16 ou plus récent et npm, installe InferDI 7 et TypeScript 5.2 ou plus récent. Copie les fichiers de cette page dans ce dossier, puis compile-les et exécute-les.

```bash
npm init -y
npm install '@inferdi/inferdi@^7'
npm install -D 'typescript@^5.2'
```

Enregistre le second fichier sous `collision.ts`. Après le premier enregistrement, l’ancienne référence `base` garde le type du graphe vide. Le second appel compile. L’implémentation de développement signale `KEY_COLLISION` à l’exécution de l’enregistrement en double. Dans ton application, poursuis avec la valeur renvoyée par chaque enregistrement et chaque appel à `.use()`.

<<< ../../../snippets/runtime/collision.ts

```bash
npx tsc --strict --target ES2022 --module Node16 --lib ES2022,DOM --outDir dist main.ts collision.ts
node --conditions=development dist/main.js
node --conditions=development dist/collision.js
```

La première exécution affiche `Summary: req-1` et `Detailed report: req-2`. La seconde échoue avec `KEY_COLLISION`. Pour remplacer des implémentations dans les tests, consulte [Tests et substitutions](../core/testing).

## Sélectionner la production pour le déploiement

Avec le paquet npm, `@inferdi/inferdi` sélectionne l’implémentation de développement lorsque le résolveur active la condition d’export `development`. La production est le choix par défaut en ESM comme en CommonJS. Pour un lancement direct avec Node, active la condition avec `--conditions=development` dans la commande ou dans `NODE_OPTIONS`. Modifier `NODE_ENV` seul laisse les conditions d’export de Node inchangées.

- **Si InferDI reste une dépendance externe**, le chargeur sélectionne l’implémentation au démarrage. Dans cet exemple, TypeScript conserve un import CommonJS du paquet. Exécute l’exemple avec les conditions par défaut de Node et vérifie le chemin résolu depuis le dossier de l’exemple. Retire la condition `development` de la commande de lancement et de `NODE_OPTIONS`.
- **Si le bundle embarque InferDI**, le bundler sélectionne l’implémentation au moment de résoudre l’import. Retire la condition `development` de la résolution pour le build de production. Pour forcer le choix, dirige l’import du conteneur vers `@inferdi/inferdi/production` dans ce build, par exemple avec un alias. Vérifie dans le rapport de dépendances du bundler que le bundle contient l’entrée de production et omet celle de développement. Au démarrage, les options de Node s’appliquent aux imports restés externes.

```bash
node -p "require.resolve('@inferdi/inferdi')"
node dist/main.js
```

Dans cet exemple CommonJS, le chemin se termine par `dist/production.cjs`. Le graphe valide affiche les mêmes deux lignes en production. Fais la même vérification de base sur l’artefact que tu déploies.

Pour choisir une implémentation explicitement, utilise `@inferdi/inferdi/development` ou `@inferdi/inferdi/production`. Sur JSR, l’import racine sélectionne la production et les deux sous-chemins sont disponibles, par exemple `jsr:@inferdi/inferdi/development` dans Deno. Les deux registres proposent `/testing` pour les substitutions dans les tests. [Installation](./installation)
