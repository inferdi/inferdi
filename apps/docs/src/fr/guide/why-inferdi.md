---
description: "Pourquoi choisir InferDI pour TypeScript ? Vérifie le graphe à la compilation, diagnostique l’assemblage en développement et déploie un conteneur compact."
---

# Pourquoi InferDI ?

Choisis InferDI si tu veux que TypeScript vérifie l’assemblage de ton application et que tu dois gérer des instances sur la durée d’une requête, d’une tâche ou d’un autre cycle de vie. Tu écris l’assemblage en TypeScript, tu l’exerces avec des diagnostics détaillés en développement, puis tu déploies le même code avec un runtime de production plus léger.

## Vérifier le graphe de dépendances dans l’éditeur {#verifier-l-assemblage-comme-un-seul-graphe}

Un conteneur peut renvoyer un `AuditLog` typé et savoir peu de choses sur son assemblage. InferDI conserve dans le type du conteneur les clés déclarées, les types de services, leur durée de vie et les conditions de résolution. TypeScript peut vérifier chaque nouvel enregistrement à partir du graphe déjà construit.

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

L’argument convient au constructeur. Le problème vient de la durée de vie. Par défaut, `auditLog` est un singleton et conserverait l’état d’une requête d’une requête à l’autre. TypeScript signale l’erreur sur l’enregistrement. Si le journal d’audit dépend du contexte de requête, donne-lui la durée `scoped`. Le compilateur peut aussi repérer des clés manquantes ou en double, des arguments incompatibles et des lectures qui exigent une résolution asynchrone ou des entrées de scope encore absentes. Quand tu modifies un service, l’erreur d’assemblage peut apparaître dans l’éditeur avant le premier appel à une route. [Sûreté des types](../core/type-safety)

## Une API, un contrat, deux runtimes optimisés

TypeScript vérifie les relations que tu peux exprimer dans les types. D’autres faits dépendent de l’exécution, comme la branche qui enregistre une clé ou l’état d’un scope capturé. Exerce l’assemblage et le cycle de vie de ton application avec le runtime de développement. Si un callback lit un service déjà en cache depuis un scope dont le parent est fermé, tu obtiens `CONTAINER_DISPOSED`. Le diagnostic peut préciser l’opération, la clé et le chemin de résolution quand ces informations sont disponibles.

Développement et production sont deux implémentations du même contrat applicatif. Sur un graphe valide, les deux préservent la réutilisation des instances, l’identité des promesses, l’ordre d’initialisation et la responsabilité des ressources. Le chargeur choisit une implémentation en résolvant le point d’entrée du paquet. En développement, le runtime peut suivre les chemins de résolution et inspecter les lectures en cache. En production, il embarque le code de résolution et de libération, sans suivi de diagnostic ni sélection de mode à l’exécution.

Teste le même graphe avec les deux implémentations et vérifie ton build. [Développement et production](./runtime-selection)

## Réduire le travail de résolution en production {#un-runtime-compact-avec-des-taches-precises}

Si `get()` trouve la clé dans le cache local, le runtime de production renvoie la valeur après un `Map.get()`. Il évite la recherche dans le registre et l’appel au constructeur. Si la clé manque dans le cache, le conteneur suit les enregistrements, résout les dépendances déclarées et met les instances en cache selon leur durée de vie. Le cœur n’a aucune dépendance d’exécution. La résolution se passe de réflexion sur les métadonnées et de proxys.

Le bundle de l’entrée ESM de production d’InferDI 7.0 pèse **9 021 octets minifiés et 3 210 octets gzip** (esbuild, cible Node 16).

La page [Performances](./performance) compare les deux runtimes et décrit le périmètre des mesures.

## Garder le conteneur au point de composition {#la-logique-metier-reste-du-typescript-ordinaire}

<span id="ce-que-cela-apporte-a-l-assemblage-manuel"></span>

L’injection manuelle par constructeur convient à un petit graphe. Les dépendances restent visibles et TypeScript vérifie chaque appel à `new`. Quand le graphe grandit, il faut aussi coordonner la réutilisation des instances, leur disponibilité dans chaque scope et leur libération. InferDI donne un contrat à l’ensemble de cet assemblage et te laisse garder tes classes et fonctions ordinaires.

Choisis les implémentations et indique leurs dépendances au point de composition. Tes services reçoivent des arguments ordinaires et peuvent rester indépendants des imports du conteneur, des décorateurs et des recherches de services. Un test unitaire peut construire un service avec une dépendance factice. Modifier un enregistrement ou changer de framework relève du code d’assemblage et d’intégration. [Point de composition](./composition-root)

## Donner une durée de vie à chaque unité de travail {#scopes-explicites-et-responsabilite-des-ressources}

Un scope de requête peut hériter d’un client partagé et fournir son propre contexte. Les types du graphe indiquent quand ce contexte est disponible. La déclaration d’un client à initialisation asynchrone rend aussi asynchrone la résolution des classes qui en dépendent. Une dépendance lazy diffère la résolution jusqu’à l’utilisation. Les modules typés permettent de répartir les enregistrements entre plusieurs fichiers et de vérifier les prérequis à l’assemblage.

La durée de vie détermine aussi qui possède les ressources mises en cache. Le conteneur propriétaire libère les instances de classes et de factories dont il est responsable lorsqu’on le ferme. Les valeurs fournies et les résultats transitoires restent à la charge de l’appelant. Tu sais ainsi où partager une instance et quand la libérer. [Scopes et libération](../core/scopes) · [Dépendances asynchrones](../core/async-dependencies) · [Injection lazy](../core/lazy-injection) · [Modules](../core/modules)

## Suivre le cycle de vie proposé par le framework

Les adaptateurs Fastify, Hono, Koa, Express et Elysia exposent un conteneur ou un scope de requête typé. Ils peuvent libérer les scopes dont ils ont la charge aux limites du cycle de vie prises en charge par le framework. En React, un provider expose aux hooks typés le conteneur fourni par l’application. Un provider optionnel prend en charge les scopes gérés côté client. Le framework continue de gérer le routage et le rendu. Le même assemblage peut servir à une entrée HTTP ou à un worker. [Adaptateurs de framework](../adapters/)

## Connaître les limites du contrat d’injection {#ou-s-arretent-les-garanties}

InferDI vérifie les dépendances déclarées, leur disponibilité et les opérations de cycle de vie qu’il peut observer. Les types structurels de TypeScript établissent la compatibilité des formes. À ton application de choisir le sens des valeurs, de valider les entrées métier et de décider quand le travail commence et se termine. Les diagnostics de développement suivent les opérations d’injection dans la mesure où elles restent observables dans du code asynchrone arbitraire.

Construis un graphe pour voir à quel moment interviennent ces vérifications. [Démarrage rapide](./quick-start)
