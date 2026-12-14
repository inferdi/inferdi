---
description: "Découvre les principes d’InferDI. TypeScript vérifie les graphes de dépendances et le conteneur gère les scopes et la durée de vie des services."
---

# Manifeste d’InferDI

<!-- Preserve fragments from the previous manifesto. -->
<h6 id="manifeste-architectural-du-cœur-inferdi" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_1-philosophie-et-engagements" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="mission" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="apport" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-principes-non-negociables" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

**Le graphe de dépendances se lit dans le type.**

InferDI vérifie l’assemblage avec TypeScript et gère le cycle de vie des instances. Les dépendances restent lisibles dans le code et l’application peut composer le graphe à l’exécution.

## 1. Vérifier le graphe avec TypeScript

<h6 id="_2-1-surete-des-types-de-bout-en-bout" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="systeme-de-types" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

L’API encode dans le type du conteneur les clés, les types de service, les dépendances, les durées de vie, l’initialisation asynchrone et la disponibilité des scopes. Lorsque TypeScript peut exprimer la règle avec fiabilité, il signale les dépendances manquantes, les collisions, les arguments incompatibles et les durées de vie incompatibles au point où le problème apparaît.

L’inférence doit rester pratique et l’éditeur réactif. L’API reflète l’incertitude si le compilateur ne peut pas vérifier un fait.

## 2. Rendre l’assemblage explicite

<h6 id="_2-2-aucun-decorateur-ni-metadonnee-reflect" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-3-1-le-mode-asynchrone-appartient-a-l-etat-des-types" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-3-2-la-disponibilite-du-scope-appartient-aux-types" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-3-3-les-modules-sont-des-contrats-d-exigences" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

Les dépendances se déclarent avec des constructeurs, des fabriques, des clés et des tuples TypeScript. Les modules décrivent leurs exigences et leurs sorties. Chaque scope reçoit explicitement ses entrées. Le type garantit la présence des seules clés qu’il peut établir.

L’initialisation asynchrone déclarative fait partie du graphe. `get()` reste synchrone. `getAsync()` résout les services synchrones et déclarativement asynchrones. Une dépendance différée conserve les règles de durée de vie et de disponibilité.

## 3. Un contrat et deux runtimes

Le développement signale les violations observables du contrat DI au plus tôt, y compris lors des lectures en cache. La production exécute un graphe validé et conserve les mécanismes nécessaires à la résolution et à la libération des ressources.

Pour un graphe valide, les instances, l’identité des promesses, l’ordre d’initialisation et la propriété des ressources sont identiques. Exerce l’assemblage, les branches dynamiques et la libération en développement. Déploie le même code d’assemblage avec le runtime de production.

## 4. L’architecture détermine le coût

<h6 id="_2-4-le-chemin-de-resolution-reste-court" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-5-aucune-dependance-a-l-execution" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="chemin-frequent-et-structure-a-l-execution" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="dependances-et-compilation" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

En production, un seul `Map.get()` suffit si la valeur est dans le cache local. Une initialisation asynchrone en cache conserve l’identité de sa Promise. Le cœur n’a aucune dépendance à l’exécution. Les optimisations s’appuient sur des mesures de CPU, de mémoire, d’allocations, de démarrage, de taille de bundle et de réactivité du compilateur.

## 5. La durée de vie définit le propriétaire

<h6 id="_2-3-la-duree-de-vie-est-un-type" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-6-la-liberation-fait-respecter-la-responsabilite" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="cycle-de-vie-et-liberation" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

Un singleton ne peut pas dépendre directement d’un service scoped ou transient. Le cache possède les résultats des classes et fabriques qu’il conserve. Les valeurs fournies, les substitutions de test et les résultats transient restent à la charge de l’appelant. Une ressource à libérer a un seul propriétaire de cache.

Chaque conteneur libère ses propres ressources. La libération asynchrone attend ses initialisations. La libération synchrone convient aux ressources synchrones. L’application choisit ses frontières de cycle de vie et le conteneur libère les ressources qui lui ont été confiées.

## 6. Les limites du contrat DI

<h6 id="_3-questions-de-revue-des-pr" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_4-liste-des-changements-sous-controle-strict" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="exceptions-et-usages-dynamiques" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_5-compromis-assumes" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_6-hors-perimetre" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

L’application décide du sens des dépendances et valide les données métier. TypeScript contrôle la compatibilité structurelle. L’appelant assume `any`, les assertions dangereuses et les types de graphe fabriqués. Le développement peut diagnostiquer les violations de DI qu’il observe.

Les attentes indirectes de promesses, les continuations asynchrones arbitraires et certains transferts de responsabilité restent partiellement visibles. Les diagnostics s’appuient sur les opérations observables. Les intégrations de frameworks et les outils spécialisés restent en dehors du cœur.
