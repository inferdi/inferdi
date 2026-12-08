---
description: "Vergleiche die Produktions- und Entwicklungslaufzeit von InferDI in 13 DI-Szenarien. Mit Rohdaten, Messverfahren und Befehlen zur Reproduktion."
---

<script setup>
import BenchmarkResults from '../../../.vitepress/theme/BenchmarkResults.vue'

const labels = ["Singleton aus dem Cache", "Transiente Auflösung", "Tiefer Graph (10 Ebenen)", "Breiter Graph (4 Abhängigkeiten)", "Breiter Graph (10 Abhängigkeiten)", "Registrierung", "Erste Auflösung", "Scope-Erstellung", "Erste Scoped-Auflösung", "Scoped-Auflösung aus dem Cache", "Synchrone Freigabe", "Asynchrone Freigabe", "Lazy-Auflösung"]
</script>

# Performance von InferDI

## Aufgezeichnetes Ergebnis

Am 7. Dezember 2026 dauerte ein Singleton-Zugriff aus dem Cache im Median **4,033 ns/op in Produktion** und **27,912 ns/op in Entwicklung**. Gemessen wurden die gebauten ESM-Einstiege von InferDI 7.0.0. Die Entwicklungslaufzeit prüft auch Cache-Zugriffe. Die Produktionslaufzeit gibt einen lokalen Cache-Treffer nach einem `Map.get()` zurück.

## Benchmark-Suite

Vor der Zeitmessung prüft die Suite die Identität von Singleton- und Scoped-Instanzen, neue transiente Instanzen, verzögerte Auflösung und die Freigabeprotokolle. Jede der acht Varianten startet pro Runde in einem frischen Node-Prozess. Ein balanciertes lateinisches Quadrat verteilt die Positionen und direkten Vorgänger über acht Runden. Tinybench 2.9.0 wärmt jedes Szenario 50 ms auf und misst 100 ms. Der Median der Batch-Dauer wird durch die Batch-Größe geteilt. Die Tabelle zeigt Median und mediane absolute Abweichung (MAD) dieser Werte über alle Runden.

Gemessen wurde mit Node.js 24.22.2 und pnpm 10.34.5 auf einem Intel Core i5-10400F unter x64 WSL2 (Linux 6.18.58.1). Der Stand war Commit `574ea6c38e0d53e50b648a8a9671f1f509f20dfc` mit lokalen Änderungen. Die JSON-Datei enthält die Umgebung und sämtliche Messdaten.

Der Vergleich umfasst InversifyJS 8.2.3, Awilix 13.0.5 (PROXY und CLASSIC), TSyringe 4.10.0, TypeDI 0.10.0 und Typed Inject 5.0.0. Die Registrierung misst einen vollständigen neuen Graphen (29 Klassenregistrierungen in InferDI). TypeDI führt seine Dekorator-Definitionen beim Import außerhalb der Messung aus. Die erste Auflösung erzeugt vier Singletons im vorbereiteten Graphen. Transiente und breite Graphen verwenden bereits erzeugte Singleton-Abhängigkeiten. Der tiefe Graph erzeugt zehn transiente Objekte. Beim Lazy-Zugriff liegen Consumer und Ziel im Cache und der Wrapper existiert bereits.

InversifyJS und Typed Inject registrieren den Scoped-Dienst während der gemessenen Scope-Erstellung. Die erste Scoped-Auflösung nutzt einen vorbereiteten Scope und einen bereits erzeugten Root-Logger. Die nächste Auflösung greift auf den Cache zu. Jede Freigabe schließt einen vorbereiteten Scope mit einem freizugebenden Dienst ohne E/A. Synchrone und asynchrone APIs stehen getrennt. N/A kennzeichnet einen für diese Variante ausgeschlossenen Vorgang.

<BenchmarkResults
  locale="de"
  :labels="labels"
  scenario="Szenario"
  caption="Median ± MAD (ns/op) und Zeit relativ zum kleinsten Median der Zeile"
  chart="Median in ns/op. Kleinere Werte sind besser."
  download-label="Rohdaten"
/>

Die Produktionslaufzeit hat hier in allen 13 Szenarien den niedrigsten Median. Die Entwicklungslaufzeit liegt in mehreren Szenarien hinter anderen Containern. Im zehnstufigen Graphen braucht InversifyJS 364,82 ns/op, InferDI 262,15 in Produktion und 1.441,9 in Entwicklung. Beim Scoped-Cache-Zugriff liegt Typed Inject mit 7,883 ns/op nahe an den 6,324 ns/op der Produktionslaufzeit. Kleine Abstände können sich durch Scheduling, JIT oder Garbage Collection verschieben. MAD beschreibt die Streuung über die Runden.

Ein langlebiger Prozess registriert womöglich nur einmal und liest vor allem Singletons aus dem Cache. Eine Anfrage kann Scope-Erstellung, erste Auflösung und Freigabe benötigen. Wähle die passenden Messwerte und profiliere dann deine Anwendung inklusive Framework, Diensten und E/A. Die Suite berechnet keine Gesamtnote.

## Laufzeit auswählen {#fast-true}

Der npm-Hauptimport wählt bei aktiver `development`-Bedingung die Entwicklungslaufzeit und standardmäßig die Produktionslaufzeit. Der JSR-Hauptimport wählt Produktion. Prüfe Aufbau, dynamische Zweige und Freigabe in Entwicklung und deploye denselben Code mit der Produktionslaufzeit. Siehe [Entwicklung und Produktion](./runtime-selection).

## Details des häufig ausgeführten Pfads

### Transiente Konstruktion

Bei synchronen Klassen geben explizite Abhängigkeitstupel geben die Reihenfolge der Auflösung vor. Für bis zu sieben Abhängigkeiten ist der Konstruktoraufruf direkt, größere Signaturen nutzen `Reflect.construct`. Der Eigentümer bestimmt Cache und Freigabe. Gleichzeitige Aufrufer können dieselbe native Promise einer gecachten Initialisierung erhalten.

### Größe des Produktionsbundles {#darstellung-von-schlusseln}

Der aktuelle ESM-Produktionseinstieg belegt **9.021 B minifiziert und 3.210 B mit gzip**. Die separate Größenmessung verwendet esbuild 0.28.1 mit Tree Shaking, Minifizierung und Ziel Node 16, ohne Source Maps und Lizenzkommentare. Node zlib komprimiert mit gzip-Stufe 9. Die Größe gilt für den Core vor dem Bundling deiner Anwendung.

## Lokal reproduzieren

Mit den Rohdaten und dem Reporter kannst du die Tabellen reproduzieren. Der öffentliche Benchmark erhebt neue Messwerte im isolierten Workspace mit eingefrorenem Lockfile. Im aufgezeichneten Lauf lagen lokale Änderungen vor. Die Zeiten hängen vom Quellstand und vom Rechner ab. [Benchmark-Methodik](https://github.com/inferdi/inferdi/blob/main/benchmarks/README.md#measurement-method)

```bash
corepack pnpm run benchmarks:report -- results/public-2026-12-07T12-40-34-447Z.json
corepack pnpm run benchmarks:public
corepack pnpm run test:bundle-size
```
