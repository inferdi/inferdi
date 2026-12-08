---
description: "Compara los runtimes de producción y desarrollo de InferDI en 13 operaciones de DI. Consulta los datos y reproduce el benchmark público."
---

<script setup>
import BenchmarkResults from '../../../.vitepress/theme/BenchmarkResults.vue'

const labels = ["Singleton en caché", "Resolución transient", "Grafo profundo (10 niveles)", "Grafo ancho (4 dependencias)", "Grafo ancho (10 dependencias)", "Registro", "Primera resolución", "Creación de scope", "Primera resolución scoped", "Resolución scoped en caché", "Liberación síncrona", "Liberación asíncrona", "Resolución diferida"]
</script>

# Rendimiento

## Resultado registrado

El 7 de diciembre de 2026, la lectura de un singleton en caché tardó una mediana de **4,033 ns/op en producción** y **27,912 ns/op en desarrollo**. Se midieron las entradas ESM compiladas de InferDI 7.0.0. El runtime de desarrollo diagnostica infracciones incluso en lecturas de caché. El de producción devuelve un acierto local con un solo `Map.get()`.

## Conjunto de benchmarks

Antes de medir, las pruebas verifican la identidad de singletons e instancias scoped, la creación de instancias transient, la resolución diferida y los protocolos de liberación. Cada una de las ocho variantes se ejecuta en un proceso Node nuevo por ronda. Ocho rondas forman un cuadrado latino balanceado que rota las posiciones y los predecesores inmediatos. Tinybench 2.9.0 calienta cada escenario durante 50 ms y mide durante 100 ms. La mediana por lote se divide por su tamaño. La tabla resume esos valores por ronda con la mediana y la desviación absoluta mediana (MAD).

La ejecución usó Node.js 24.22.2, pnpm 10.34.5 y un Intel Core i5-10400F bajo WSL2 x64 (Linux 6.18.58.1), en el commit `574ea6c38e0d53e50b648a8a9671f1f509f20dfc` con cambios locales. El JSON registra esos datos y las mediciones completas.

Participan InversifyJS 8.2.3, Awilix 13.0.5 (PROXY y CLASSIC), TSyringe 4.10.0, TypeDI 0.10.0 y Typed Inject 5.0.0. El registro mide un grafo nuevo completo (29 registros de clase en InferDI). Las definiciones de TypeDI se ejecutan al importar, fuera del cronómetro. La primera resolución construye cuatro singletons en un grafo ya configurado. Los casos transient y anchos usan dependencias singleton ya creadas. El grafo profundo crea diez objetos transient. La resolución diferida lee el consumidor en caché y llama a un wrapper existente para un objetivo en caché.

InversifyJS y Typed Inject registran el servicio scoped al crear el scope hijo, dentro de la medición. La primera resolución scoped usa un scope preparado y el logger raíz ya creado. La lectura posterior usa la caché. Cada liberación cierra un scope preparado con un único servicio desechable y sin E/S. Las APIs síncronas y asíncronas tienen filas separadas. N/A indica que esa operación se excluyó para la variante en estas condiciones.

<BenchmarkResults
  locale="es"
  :labels="labels"
  scenario="Escenario"
  caption="Mediana ± MAD (ns/op) y tiempo relativo a la mediana más baja de la fila"
  chart="Mediana en ns/op. Menor es mejor."
  download-label="Datos originales"
/>

Producción obtuvo la mediana más baja en los 13 escenarios. Desarrollo tarda más que otros contenedores en varias filas. En el grafo de diez niveles, InversifyJS marca 364,82 ns/op, frente a 262,15 en producción y 1.441,9 en desarrollo. En la lectura scoped en caché, Typed Inject registra 7,883 ns/op, cerca de los 6,324 ns/op de producción. Las diferencias pequeñas pueden variar con la planificación de procesos, el JIT o la recolección de basura. MAD describe la dispersión entre rondas.

Un proceso de larga duración puede registrar una vez y leer sobre todo singletons en caché. Una petición puede crear un scope, resolver el primer servicio scoped y liberar el scope. Relaciona cada medición con tu uso y perfila la aplicación con su framework, servicios y E/S. La suite no calcula una puntuación global.

## Selección del runtime {#fast-true}

La raíz npm elige desarrollo si el cargador activa la condición `development` y producción por defecto. La raíz JSR usa producción. Prueba el ensamblaje, las ramas dinámicas y la liberación en desarrollo, y despliega el mismo código con producción seleccionado. Consulta [Desarrollo y producción](./runtime-selection).

## Pequeños detalles de la ruta caliente

### Construcción de servicios transient

En las clases síncronas, las tuplas explícitas permiten resolver claves en orden y llamar directamente a constructores con hasta siete dependencias. Las firmas mayores usan `Reflect.construct`. El propietario determina dónde se guarda la instancia y qué contenedor la libera. Las llamadas concurrentes pueden recibir la misma Promise nativa de una inicialización en caché.

### Tamaño del bundle de producción {#representacion-de-las-claves}

La entrada ESM de producción actual ocupa **9.021 B minificados y 3.210 B con gzip**. La prueba independiente usa esbuild 0.28.1, tree shaking, minificación, objetivo Node 16 y omite mapas de código y comentarios legales. Node zlib comprime la salida con gzip a nivel 9. El tamaño corresponde al núcleo antes de pasar por el empaquetador de tu aplicación.

## Reproducir localmente

Descarga los datos originales y ejecuta el generador de informes para reproducir las tablas. El benchmark público toma una muestra nueva en el workspace aislado y usa el lockfile congelado. La ejecución registrada tenía cambios locales. Los tiempos dependen del código y del entorno. [Metodología del benchmark](https://github.com/inferdi/inferdi/blob/main/benchmarks/README.md#measurement-method)

```bash
corepack pnpm run benchmarks:report -- results/public-2026-12-07T12-40-34-447Z.json
corepack pnpm run benchmarks:public
corepack pnpm run test:bundle-size
```
