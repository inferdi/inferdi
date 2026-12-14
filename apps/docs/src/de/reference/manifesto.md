---
description: "Lies die Entwurfsprinzipien von InferDI. Erfahre, wie TypeScript Abhängigkeitsgraphen prüft und wie der Container Scopes und Lebensdauern verwaltet."
---

# InferDI-Manifest

<!-- Preserve fragments from the previous manifesto. -->
<h6 id="architekturmanifest-des-inferdi-kerns" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_1-philosophie-und-versprechen" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="mission" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="nutzen" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-nicht-verhandelbare-grundsatze" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

**Der Abhängigkeitsgraph steckt im Typ.**

InferDI prüft die Anwendungsverdrahtung mit TypeScript und verwaltet die Lebensdauer von Instanzen. Die Abhängigkeiten stehen im Code. Die Anwendung kann den Graphen zur Laufzeit zusammensetzen.

## 1. Den Graphen per TypeScript prüfen

<h6 id="_2-1-durchgehende-typsicherheit" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="typsystem" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

Die API erfasst Schlüssel, Diensttypen, Abhängigkeiten, Lebensdauer, asynchrone Initialisierung und Scope-Bereitschaft im Containertyp. Soweit TypeScript die Regel zuverlässig ausdrücken kann, meldet es fehlende Abhängigkeiten, kollidierende Registrierungen, unpassende Argumente und unzulässige Lebensdauerbeziehungen dort, wo sie entstehen.

Typinferenz und Reaktionszeit des Editors bleiben wichtig. Was der Compiler nicht bestimmen kann, bleibt in der API als ungewiss erkennbar.

## 2. Verdrahtung explizit beschreiben

<h6 id="_2-2-keine-dekoratoren-keine-reflect-metadaten" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-3-1-async-modus-als-typzustand" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-3-2-scope-bereitschaft-als-typzustand" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-3-3-module-als-anforderungsvertrage" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

Konstruktoren, Factorys, Schlüssel und Tupel aus TypeScript beschreiben die Abhängigkeiten. Module legen Anforderungen und Ausgaben fest. Scopes erhalten ihre Eingaben ausdrücklich. Der Typ verspricht nur die Schlüssel, deren Verfügbarkeit feststeht.

Deklarative asynchrone Initialisierung gehört zum Graphen. `get()` bleibt synchron, während `getAsync()` synchrone und deklarativ asynchrone Dienste auflöst. Verzögerte Abhängigkeiten behalten die Regeln für Lebensdauer und Bereitschaft.

## 3. Ein Vertrag und zwei Laufzeiten

Die Entwicklungslaufzeit meldet beobachtbare Verstöße gegen den DI-Vertrag möglichst früh, auch bei Cache-Zugriffen. Die Produktionslaufzeit führt den geprüften Graphen aus und enthält die Mechanismen, die Auflösung und Freigabe benötigen.

Bei einem gültigen Graphen stimmen Instanzen, Promise-Identität, Initialisierungsreihenfolge und Eigentümerschaft überein. Prüfe Aufbau, dynamische Zweige und Freigabe in Entwicklung. Verwende denselben Aufbaucode in Produktion.

## 4. Die Architektur bestimmt den Aufwand

<h6 id="_2-4-der-auflosungspfad-bleibt-klein" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-5-keine-laufzeitabhangigkeiten" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="auflosungspfad-und-laufzeitstruktur" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="abhangigkeiten-und-build" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

Ein lokaler Cache-Treffer in Produktion benötigt genau einen `Map.get()`-Aufruf. Gecachte Initialisierung behält ihre Promise-Identität. Der Kern hat keine Laufzeitabhängigkeiten. CPU, Speicher, Allokationen, Startzeit, Bundle-Größe und Compiler-Reaktionszeit zählen bei Optimierungen. Messungen helfen, die Auswirkungen bei korrektem und vorhersehbarem Verhalten zu bewerten.

## 5. Die Lebensdauer bestimmt den Eigentümer

<h6 id="_2-3-lebensdauer-ist-teil-des-typs" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-6-freigabe-setzt-verantwortung-durch" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="lebenszyklus-und-freigabe" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

Ein Singleton darf nicht direkt von einem Scoped- oder Transient-Dienst abhängen. Gecachte Klassen- und Factory-Ergebnisse gehören dem Cache-Eigentümer. Übergebene Werte, Test-Overrides und Transient-Ergebnisse bleiben beim Aufrufer. Eine freizugebende Ressource hat nur einen Cache-Eigentümer.

Jeder Container gibt seine eigenen Ressourcen frei. Die asynchrone Freigabe wartet auf Initialisierungen im eigenen Cache. Die synchrone Freigabe ist für synchrone Ressourcen vorgesehen. Die Anwendung bestimmt die Lebenszyklusgrenzen und überlässt dem Container die Freigabe der ihm anvertrauten Ressourcen.

## 6. Grenzen des DI-Vertrags

<h6 id="_3-pr-pruffragen" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_4-checkliste-fur-besonders-sensible-anderungen" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="ausnahmen-und-dynamische-nutzung" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_5-bewusste-kompromisse" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_6-keine-projektziele" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

Die Anwendung bestimmt die Bedeutung ihrer Abhängigkeiten und validiert Fachdaten. TypeScript prüft strukturelle Kompatibilität. Für `any`, unsichere Typzusicherungen und erfundene Graphtypen ist der Aufrufer verantwortlich. Die Entwicklungslaufzeit diagnostiziert beobachtbare DI-Verstöße.

Indirekte Promise-Wartebeziehungen, beliebige asynchrone Fortsetzungen und manche Eigentumsübertragungen sind nur teilweise beobachtbar. Diagnosen stützen sich auf beobachtbare DI-Vorgänge. Framework-Integration und Spezialwerkzeuge liegen außerhalb des Kerns.
