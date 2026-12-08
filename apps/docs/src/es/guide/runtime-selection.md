---
description: "Comprueba el grafo de InferDI con los diagnósticos de desarrollo y verifica la implementación incluida en tu compilación de producción."
---

# Desarrollo y producción

Las dos implementaciones de InferDI 7 comparten la misma API de aplicación y se comportan igual con un grafo válido. Usa el mismo código de servicios y de composición. La implementación de desarrollo dedica más tiempo y memoria a comprobar operaciones de DI, como registrar una clave dos veces o leer desde un scope cerrado. La de producción mantiene la resolución, la caché y la limpieza con menos sobrecarga.

## Comprueba el grafo en desarrollo

TypeScript comprueba las claves, las dependencias y los tiempos de vida que conoce por los tipos del grafo. Ejecuta las pruebas de integración con la implementación de desarrollo para comprobar lo que depende de la ejecución. Recorre las ramas de configuración y los módulos que despliegas, los registros tardíos y las lecturas después del arranque. Para los servicios ligados a una petición, proporciona las entradas del scope y prueba la resolución asíncrona, las lecturas diferidas y la limpieza donde las use la aplicación. Los diagnósticos cubren las operaciones de DI que la implementación puede observar en esos recorridos. Las continuaciones asíncronas arbitrarias y la espera indirecta de promesas pueden limitar esa observación.

El ejemplo recorre las dos ramas de un callback de módulo. Cada ejecución aporta un identificador de petición, resuelve un informe asíncrono con tiempo de vida `scoped` y comprueba que el informe se haya cerrado al cerrar el scope. El `finally` exterior cierra el contenedor raíz.

Guarda el ejemplo como `main.ts`.

<<< ../../../snippets/runtime/main.ts

En un directorio vacío con Node.js 16 o posterior y npm, instala InferDI 7 y TypeScript 5.2 o posterior. Copia los archivos de esta página en ese directorio, compílalos y ejecútalos.

```bash
npm init -y
npm install '@inferdi/inferdi@^7'
npm install -D 'typescript@^5.2'
```

Guarda el segundo archivo como `collision.ts`. Tras el primer registro, la referencia anterior `base` conserva el tipo del grafo vacío. La segunda llamada compila y la implementación de desarrollo señala `KEY_COLLISION` al ejecutar el registro duplicado. En la aplicación, continúa con el valor que devuelve cada registro y cada llamada a `.use()`.

<<< ../../../snippets/runtime/collision.ts

```bash
npx tsc --strict --target ES2022 --module Node16 --lib ES2022,DOM --outDir dist main.ts collision.ts
node --conditions=development dist/main.js
node --conditions=development dist/collision.js
```

La primera ejecución imprime `Summary: req-1` y `Detailed report: req-2`. La segunda falla con `KEY_COLLISION`. Para sustituir implementaciones en las pruebas, consulta [Pruebas y overrides](../core/testing).

## Selecciona producción para el despliegue

En el paquete de npm, `@inferdi/inferdi` selecciona la implementación de desarrollo cuando el resolver activa la condición de exportación `development`. Por defecto, tanto ESM como CommonJS seleccionan producción. Al ejecutar Node directamente, activa la condición con `--conditions=development` en la línea de comandos o en `NODE_OPTIONS`. Cambiar solo `NODE_ENV` deja intactas las condiciones de exportación de Node.

- **Si InferDI queda como dependencia externa**, el cargador selecciona la implementación al arrancar. En este ejemplo, TypeScript conserva una importación CommonJS del paquete. Ejecuta el ejemplo con las condiciones predeterminadas de Node y comprueba la ruta resuelta desde el directorio del ejemplo. Omite la condición `development` tanto en el comando de inicio como en `NODE_OPTIONS`.
- **Si el bundle incluye el código de InferDI**, el empaquetador selecciona la implementación cuando resuelve el import. Excluye la condición `development` en la compilación de producción. Para seleccionar la entrada de forma explícita, dirige el import del contenedor a `@inferdi/inferdi/production` en esa compilación, por ejemplo con un alias. Comprueba en el informe de dependencias del empaquetador que el bundle incluye la entrada de producción y omite la de desarrollo. Las opciones de Node al arrancar solo afectan a los imports que quedan externos.

```bash
node -p "require.resolve('@inferdi/inferdi')"
node dist/main.js
```

En este ejemplo CommonJS, la ruta termina en `dist/production.cjs`. El grafo válido imprime las mismas dos líneas en producción. Ejecuta la misma comprobación básica con el artefacto que vayas a desplegar.

Para seleccionar una implementación de forma explícita, usa `@inferdi/inferdi/development` o `@inferdi/inferdi/production`. En JSR, la importación raíz selecciona producción y también están disponibles las dos rutas explícitas. Por ejemplo, en Deno puedes usar `jsr:@inferdi/inferdi/development`. Ambos registros ofrecen `/testing` para las sustituciones en las pruebas. [Instalación](./installation)
