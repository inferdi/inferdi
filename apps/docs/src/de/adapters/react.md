# React-Integration

`@inferdi/react` stellt React vorhandene Container zur Verfügung. Mit `@inferdi/react/scopes` übernimmt React die Verantwortung für Scopes.

## Installation

```bash
pnpm add @inferdi/inferdi @inferdi/react react@^19.2.0
```

Erforderlich ist React `19.2.0` oder neuer innerhalb der React-19-Reihe. Der Adapter importiert `react-dom` nicht; die Anwendung wählt ihren Renderer selbst. Für klassisches SSR wird Node.js 16+ unterstützt. TypeScript benötigt Version 5.2 oder neuer. Der Provider für verwaltete Scopes nutzt `useEffectEvent`, verfügbar seit React 19.2.

Bei einer Installation aus JSR ist React eine reguläre Abhängigkeit, da [JSR keine Peer-Abhängigkeiten unterstützt](https://github.com/jsr-io/jsr/issues/880). Ein Versionswechsel kann eine zweite React-Kopie hinterlassen und `Invalid hook call` auslösen. Setze bei pnpm 10 `pnpm.overrides` in der `package.json` des Projekts auf die in deiner Anwendung und von `react-dom` verwendete React-Version.

```json
{
  "pnpm": {
    "overrides": {
      "react": "19.2.8"
    }
  }
}
```

Führe nach der Änderung `pnpm install` aus.

## Einen exakten Containertyp binden

Deklariere Bindings auf Modulebene. Jeder Aufruf erzeugt einen eigenen React-Kontext für genau einen InferDI-Graphenzustand.

<<< ../../../snippets/react.tsx#binding

Ein Binding für einen Root mit fehlenden Scope-Eingaben akzeptiert keinen verfeinerten Kind-Scope. Erzeuge dafür ein eigenes Binding aus dem exakten Rückgabetyp der Funktion, die diese Eingaben bereitstellt.

## Externe Provider

`Provider` stellt einen vom Aufrufer verwalteten Container bereit und gibt ihn nie frei. Nutze ihn für Anwendungsroots, serverseitig erstellte Request-Scopes und Test-Fixtures.

<<< ../../../snippets/react.tsx#external

Ein Austausch von `container` folgt der normalen React-Kontextsemantik. Verschachtelte Provider wählen den nächstgelegenen Container. Bootstrap- oder Request-Code ist nach Unmount oder Stream-Ende für die Freigabe zuständig.

## Service-Hooks und Suspense

`useService` akzeptiert bereite synchrone Singleton- und scoped Schlüssel. `useAsyncService` und `useAsyncServices` akzeptieren bereite deklarativ asynchrone oder gemischte Sync-/Async-Schlüssel und übergeben stabile gecachte Promises an React `use`.

<<< ../../../snippets/react.tsx#async

Der Tupel-Hook startet alle Services vor der ersten Suspendierung. Abgelehnte Services erreichen die nächste Error Boundary. Transiente Schlüssel sind ausgeschlossen, da Render-Wiederholungen Instanzen anlegen könnten, die React nicht verwalten kann. Löse sie stattdessen in einem Event oder Effect auf.

## Server-Rendering

Für vollständiges klassisches SSR sollte der HTTP-Handler einen exakt verfeinerten Request-Scope verwalten:

<<< ../../../snippets/react.tsx#ssr

Die HTTP-Integration muss das Rendering bei Bedarf abbrechen und den Scope nach Stream-Ende oder Verbindungsabbruch freigeben. Container werden nicht in HTML serialisiert. React Server Components und Next.js-spezifische Lebenszyklushilfen gehören nicht zu diesem Paket.

Soll der Scope erst nach erfolgreicher Vorbereitung sichtbar werden, erstelle und initialisiere ihn im Anwendungscode. Übergib den fertigen Scope an den normalen `Provider` und gib ihn nach der Nutzung selbst frei.

## Verwaltete Kind-Scopes

Importiere `inferdiReactScope`, wenn ein Client-Teilbaum seinen Scope besitzen soll. Übergib eine synchrone Factory. `ScopeProvider` erstellt den Scope in einem Effect nach dem Commit und ruft beim Wechsel oder Unmount `scope.dispose()` auf.

<<< ../../../snippets/react.tsx#managed

Die Freigabe lässt sich nicht abschalten. Muss Arbeit die Komponente überleben, erstelle und verwalte den Scope außerhalb von React und übergib ihn an `Provider`.

## Identität und Freigabe

Das Elterncontainer-Objekt und `scopeKey` bestimmen eine verwaltete Generation. `input` wird als Nutzdaten-Momentaufnahme gelesen, wenn diese Generation tatsächlich startet. Eine Änderung nur an `input` aktualisiert oder erneuert den Scope nicht.

Wechselt `scopeKey`, zeigt derselbe Provider seinen Fallback, bis der alte Scope freigegeben ist. Reacts `key` mountet den Provider mit einer eigenen Warteschlange neu.

Verwaltete Nachfahren werden vor ihrem Vorfahren freigegeben. Überholte Generationen in der Warteschlange werden übersprungen. Die startende Generation liest den zuletzt bestätigten `input`.

## Strict Mode und Activity

Der Adapter erstellt keine Scopes beim Rendern, in verzögerter State-Initialisierung oder bei Modulevaluierung. Das Wiederholen von Effects im Strict Mode erzeugt getrennte Generationen und wartet auf die Freigabe der ersten, bevor die zweite entsteht.

Das Verbergen über React `Activity` trennt Effects und beendet die verwaltete Generation, obwohl React den Komponentenzustand behält. Beim Anzeigen entsteht eine neue Generation. Soll der Scope das Verbergen überleben, platziere einen externen `Provider` außerhalb dieser Grenze.

Verwaltete Effects laufen auf dem Server nicht. `ScopeProvider` zeigt serverseitig und beim ersten Hydrationsrender den Fallback und erstellt den Scope erst nach dem Client-Commit.

Eine flache Kopie der Bindung behält dieselbe Funktion `useContainer` und die Freigabereihenfolge. Verwaltete Kinder werden vor dem Eltern-Scope freigegeben. Bei einem externen `Provider` bleibt der Aufrufer verantwortlich.

## Fehler

Factory-Fehler erreichen die nächste Error Boundary. Freigabefehler gehen an den synchronen Callback `onDisposeError` oder an `console.error`. Asynchrone Telemetrie lässt sich im Callback mit `void reportCleanupError(error)` starten.
