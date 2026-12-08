---
description: "Compare les runtimes de production et de développement d’InferDI sur 13 opérations DI. Consulte les données et reproduis le benchmark public."
---

<script setup>
import BenchmarkResults from '../../../.vitepress/theme/BenchmarkResults.vue'

const labels = ["Singleton en cache", "Résolution transient", "Graphe profond (10 niveaux)", "Graphe large (4 dépendances)", "Graphe large (10 dépendances)", "Enregistrement", "Première résolution", "Création de scope", "Première résolution scoped", "Résolution scoped en cache", "Libération synchrone", "Libération asynchrone", "Résolution différée"]
</script>

# Performances

## Résultat enregistré

Le 7 décembre 2026, la lecture d’un singleton en cache a pris **4,033 ns/op en production** et **27,912 ns/op en développement** en médiane. Les mesures portent sur les entrées ESM compilées d’InferDI 7.0.0. Le runtime de développement contrôle aussi les lectures en cache. En production, un seul `Map.get()` suffit si la valeur est dans le cache local.

## Suite de benchmarks

Avant le chronométrage, les tests vérifient l’identité des singletons et des services scoped, la création des instances transient, la résolution différée et les protocoles de libération. Chacune des huit variantes démarre dans un nouveau processus Node par tour. Sur huit tours, un carré latin équilibré répartit les positions et les prédécesseurs directs. Tinybench 2.9.0 préchauffe chaque scénario 50 ms et mesure pendant 100 ms. La durée médiane du lot est divisée par sa taille. Le tableau agrège ces valeurs par la médiane et l’écart absolu médian (MAD).

Les mesures ont été réalisées avec Node.js 24.22.2 et pnpm 10.34.5 sur un Intel Core i5-10400F sous WSL2 x64 (Linux 6.18.58.1). Le commit `574ea6c38e0d53e50b648a8a9671f1f509f20dfc` comportait des changements locaux. Le JSON conserve les paramètres d’environnement et toutes les mesures.

Le comparatif inclut InversifyJS 8.2.3, Awilix 13.0.5 (PROXY et CLASSIC), TSyringe 4.10.0, TypeDI 0.10.0 et Typed Inject 5.0.0. L’enregistrement mesure la création d’un graphe complet (29 enregistrements de classes dans InferDI). Les définitions de TypeDI s’exécutent à l’import, hors chronométrage. La première résolution crée quatre singletons dans un graphe déjà assemblé. Les cas transient et les graphes larges utilisent des singletons déjà créés. Le graphe profond crée dix objets transient. L’accès différé lit le consommateur en cache et appelle un wrapper existant pour une cible déjà en cache.

InversifyJS et Typed Inject enregistrent leur service scoped durant la création du scope, dans le temps mesuré. La première résolution scoped part d’un scope préparé et d’un logger racine déjà créé. La résolution suivante réutilise le cache. Chaque libération ferme un scope préparé avec un service à libérer, sans E/S. Les API synchrones et asynchrones ont des lignes distinctes. N/A indique une opération exclue pour cette variante dans ces conditions.

<BenchmarkResults
  locale="fr"
  :labels="labels"
  scenario="Scénario"
  caption="Médiane ± MAD (ns/op) et durée relative à la plus petite médiane de la ligne"
  chart="Médiane en ns/op. Plus bas signifie plus rapide."
  download-label="Données brutes"
/>

La production présente la plus petite médiane dans les 13 scénarios. Le runtime de développement est plus lent que plusieurs autres conteneurs. Pour le graphe à dix niveaux, InversifyJS prend 364,82 ns/op, contre 262,15 en production et 1 441,9 en développement pour InferDI. En cache scoped, Typed Inject atteint 7,883 ns/op, près des 6,324 ns/op de la production. L’ordonnancement, le JIT et le ramasse-miettes peuvent faire varier les petits écarts. MAD décrit la dispersion entre les tours.

Un processus de longue durée peut enregistrer une seule fois puis surtout lire des singletons en cache. Une requête peut créer un scope, résoudre un service pour la première fois puis libérer le scope. Sélectionne les mesures qui correspondent à ton usage, puis profile ton application avec son framework, ses services et ses E/S. La suite ne calcule aucun score global.

## Choix du runtime {#fast-true}

L’import racine npm choisit le développement si le chargeur active la condition `development` et la production par défaut. La racine JSR choisit la production. Exerce l’assemblage, les branches dynamiques et la libération en développement, puis déploie le même code en production. Voir [Développement et production](./runtime-selection).

## Détails du chemin fréquent

### Construction transient

Pour les classes synchrones, les tuples explicites donnent l’ordre de résolution. La production appelle directement les constructeurs jusqu’à sept dépendances. Les signatures plus longues passent par `Reflect.construct`. Le propriétaire détermine le cache et le conteneur chargé de libérer l’instance. Les appels concurrents peuvent recevoir la même Promise native d’une initialisation en cache.

### Taille du bundle de production {#representation-des-cles}

L’entrée ESM de production actuelle occupe **9 021 octets minifiés et 3 210 octets avec gzip**. La mesure indépendante utilise esbuild 0.28.1 avec tree shaking, minification et cible Node 16, sans source maps ni commentaires de licence. Node zlib applique gzip au niveau 9. Cette taille correspond au cœur avant le bundling de l’application.

## Reproduire localement

Télécharge les mesures brutes et lance le rapporteur pour reproduire les tableaux. Le benchmark public effectue une nouvelle mesure dans un workspace isolé avec le lockfile gelé. Le checkout mesuré comportait des changements locaux. Les durées dépendent des sources et de la machine. [Méthode de mesure](https://github.com/inferdi/inferdi/blob/main/benchmarks/README.md#measurement-method)

```bash
corepack pnpm run benchmarks:report -- results/public-2026-12-07T12-40-34-447Z.json
corepack pnpm run benchmarks:public
corepack pnpm run test:bundle-size
```
