---
description: "Сравните типизированные DI-скоупы в React, React Native, Vue и Svelte. Примеры показывают, где создавать скоуп, как передавать его и когда освобождать ресурсы."
---

# Фронтенд-фреймворки

Фронтенд-примеры создают скоуп на границе страницы, маршрута, экрана или фичи. Они используют свои небольшие сборщики, а не общий серверный модуль.

Сравните, где создаётся скоуп, как его получают дочерние компоненты и когда освобождаются ресурсы при размонтировании.

| Пример | Что показывает |
| --- | --- |
| [`react.tsx`](https://github.com/inferdi/inferdi/blob/main/examples/frontend/react.tsx) | скоуп отдельной части приложения в React под управлением `@inferdi/react/scopes` |
| [`react-native.tsx`](https://github.com/inferdi/inferdi/blob/main/examples/frontend/react-native.tsx) | скоуп экрана в React Native |
| [`vue.ts`](https://github.com/inferdi/inferdi/blob/main/examples/frontend/vue.ts) | граница скоупа через provide/inject во Vue 3 |
| [`svelte.ts`](https://github.com/inferdi/inferdi/blob/main/examples/frontend/svelte.ts) | граница скоупа через контекст в Svelte |

## React

<<< ../../../../../../examples/frontend/react.tsx

Файл в репозитории: [`examples/frontend/react.tsx`](https://github.com/inferdi/inferdi/blob/main/examples/frontend/react.tsx)

## React Native

<<< ../../../../../../examples/frontend/react-native.tsx

Файл в репозитории: [`examples/frontend/react-native.tsx`](https://github.com/inferdi/inferdi/blob/main/examples/frontend/react-native.tsx)

## Vue

<<< ../../../../../../examples/frontend/vue.ts

Файл в репозитории: [`examples/frontend/vue.ts`](https://github.com/inferdi/inferdi/blob/main/examples/frontend/vue.ts)

## Svelte

<<< ../../../../../../examples/frontend/svelte.ts

Файл в репозитории: [`examples/frontend/svelte.ts`](https://github.com/inferdi/inferdi/blob/main/examples/frontend/svelte.ts)
