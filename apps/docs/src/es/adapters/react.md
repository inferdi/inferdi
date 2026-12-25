# Adaptador de React

`@inferdi/react` permite a React consumir contenedores. `@inferdi/react/scopes` permite a React asumir la propiedad de los scopes.

## Instalación

```bash
pnpm add @inferdi/inferdi @inferdi/react react@^19.2.0
```

Se requiere React `19.2.0` o posterior dentro de React 19. El adaptador no importa `react-dom`, por lo que la aplicación conserva el control del renderer. Node.js 16+ para SSR clásico y TypeScript 5.2+. El proveedor de scopes gestionados usa `useEffectEvent`, disponible desde React 19.2.

Al instalar desde JSR, React es una dependencia directa porque [JSR no admite peer dependencies](https://github.com/jsr-io/jsr/issues/880). Un cambio de versión puede dejar una segunda copia de React instalada y provocar `Invalid hook call`. Con pnpm 10, configura `pnpm.overrides` en el `package.json` raíz con la versión de React de tu aplicación, que debe coincidir con la de `react-dom`.

```json
{
  "pnpm": {
    "overrides": {
      "react": "19.2.8"
    }
  }
}
```

Ejecuta `pnpm install` después de actualizar el override.

## Vincular un tipo exacto de contenedor

Declara los bindings en el ámbito del módulo. Cada llamada posee un React context para un único type-state exacto del grafo InferDI.

<<< ../../../snippets/react.tsx#binding

Un binding para un root con scope inputs pendientes no acepta un scope secundario refinado. Crea otro binding a partir del return type exacto de la función que proporciona esos inputs.

## Providers externos

`Provider` expone un contenedor propiedad del código llamador y nunca lo libera. Úsalo para roots de aplicación, request scopes creados en el servidor y fixtures de pruebas.

<<< ../../../snippets/react.tsx#external

Reemplazar `container` sigue la semántica habitual de React context. Los providers anidados seleccionan el contenedor más cercano. El código de bootstrap o de petición controla el disposal tras el unmount o el fin del stream.

## Hooks de servicios y Suspense

`useService` acepta claves síncronas singleton y scoped listas. `useAsyncService` y `useAsyncServices` aceptan claves async declarativas o mixtas sync/async listas y entregan Promises estables y almacenadas en caché a React `use`.

<<< ../../../snippets/react.tsx#async

El hook de tuple inicia todos los servicios antes de la primera suspensión. Los servicios rechazados llegan al Error Boundary más cercano. Las claves transient se rechazan porque los reintentos de render podrían crear instancias que React no puede poseer; resuélvelas en un evento o Effect.

## Renderizado del servidor

Para SSR clásico completo, el handler HTTP debe poseer un request scope exacto y refinado:

<<< ../../../snippets/react.tsx#ssr

La integración HTTP debe abortar el render y liberar el scope cuando el stream termine o se desconecte. Los contenedores no se serializan en HTML. React Server Components y los lifecycle helpers específicos de Next.js quedan fuera del paquete.

Si el scope debe quedar oculto hasta que la preparación tenga éxito, créalo y prepáralo desde la aplicación. Pasa el scope listo al `Provider` normal y libéralo cuando la aplicación termine de usarlo.

## Scopes secundarios administrados

Importa `inferdiReactScope` cuando un subárbol cliente deba poseer su scope. Pasa una fábrica síncrona. `ScopeProvider` crea el scope en un efecto tras el commit y llama a `scope.dispose()` al reemplazarlo o desmontarse.

<<< ../../../snippets/react.tsx#managed

No existe una exclusión del disposal para un scope administrado. Si el trabajo debe sobrevivir al componente, crea y controla el scope fuera de React y pásalo a `Provider`.

## Identidad y teardown

El objeto del contenedor padre y `scopeKey` definen una managed generation. `input` es un snapshot de datos leído cuando esa generación comienza realmente. Cambiar solo `input` no recrea ni actualiza el scope.

Al cambiar `scopeKey`, el mismo provider muestra su fallback mientras se libera el scope anterior. La prop `key` de React vuelve a montar el provider con una cola independiente.

Los scopes descendientes terminan de liberarse antes que su ancestro. Se omiten las generaciones obsoletas de la cola. La generación que se inicia lee el último `input` confirmado.

## Strict Mode y Activity

El adaptador no crea scopes durante el render, la inicialización lazy de state ni la evaluación del módulo. El replay de Effect en Strict Mode crea generaciones distintas y espera al disposal de la primera antes de crear la segunda.

Ocultar contenido con React `Activity` desconecta Effects y termina la managed generation aunque React conserve el state del componente. Al mostrarlo se crea una generación nueva. Coloca un `Provider` externo fuera de ese límite cuando el scope deba sobrevivir oculto.

Los managed Effects no se ejecutan en el servidor. `ScopeProvider` muestra solo su fallback en el servidor y durante el primer hydration render, y crea el scope después del client commit.

Una copia superficial conserva la función `useContainer` y el orden de limpieza. Los ámbitos hijos gestionados terminan antes que el padre. Con un `Provider` externo, la responsabilidad sigue siendo de quien lo invoca.

## Errores

Los errores de la fábrica llegan al Error Boundary más cercano. Los errores de liberación llegan al callback síncrono `onDisposeError` o a `console.error`. Para iniciar telemetría asíncrona, usa `void reportCleanupError(error)` dentro del callback.
