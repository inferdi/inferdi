---
description: "Conoce los principios de diseño de InferDI. TypeScript comprueba el grafo de dependencias y el contenedor gestiona los scopes y el ciclo de vida."
---

# Manifiesto de InferDI

<!-- Preserve fragments from the previous manifesto. -->
<h6 id="manifiesto-arquitectonico-del-core-de-inferdi" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_1-filosofia-y-promesa" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="mision" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="propuesta-de-valor" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-pilares-innegociables" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

**El grafo de dependencias está en el tipo.**

InferDI verifica el ensamblaje con TypeScript y gestiona el ciclo de vida de las instancias. Las dependencias se leen en el código y la aplicación puede componer el grafo en tiempo de ejecución.

## 1. Comprueba el grafo con TypeScript

<h6 id="_2-1-seguridad-de-tipos-de-extremo-a-extremo" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="sistema-de-tipos" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

La API lleva al tipo del contenedor las claves, los tipos de servicio, las dependencias, los tiempos de vida, la inicialización asíncrona y la disponibilidad de los scopes. Cuando TypeScript puede expresar la regla con fiabilidad, marca dependencias ausentes, registros en conflicto, argumentos incompatibles y tiempos de vida inválidos donde se introducen.

La inferencia debe seguir siendo práctica y el editor debe responder bien. La API refleja la incertidumbre cuando el compilador carece de información para comprobar un hecho.

## 2. Haz explícito el ensamblaje

<h6 id="_2-2-cero-decoradores-cero-reflexion-de-metadatos" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-3-1-el-modo-async-es-estado-de-tipo" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-3-2-la-disponibilidad-del-scope-es-estado-de-tipo" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-3-3-los-modulos-son-contratos-de-requisitos" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

Declara las dependencias con constructores, fábricas, claves y tuplas de TypeScript. Los módulos describen requisitos y resultados. Los scopes reciben sus entradas de forma explícita. Si eliges una clave en tiempo de ejecución, el tipo solo da por disponibles las claves que puede establecer.

La inicialización asíncrona declarativa forma parte del grafo. `get()` sigue siendo síncrono y `getAsync()` resuelve servicios síncronos y declarativamente asíncronos. La resolución diferida respeta los requisitos de tiempo de vida y disponibilidad.

## 3. Un contrato y dos runtimes

Desarrollo diagnostica las infracciones observables del contrato de DI lo antes posible, incluso en lecturas desde la caché. Producción ejecuta el grafo validado con los mecanismos que necesita para resolver dependencias y liberar recursos.

Un grafo válido reutiliza las mismas instancias y conserva la identidad de las promesas, el orden de inicialización y la propiedad de los recursos en ambos runtimes. Prueba el ensamblaje, las ramas dinámicas y la liberación en desarrollo. Despliega el mismo código con el runtime de producción.

## 4. La arquitectura determina el coste

<h6 id="_2-4-la-ruta-caliente-de-resolucion-se-mantiene-pequena" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-5-cero-dependencias-en-runtime" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="ruta-caliente-y-forma-en-runtime" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="dependencias-y-build" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

Un acierto de caché local en producción requiere un único `Map.get()`. Una inicialización asíncrona en caché conserva la identidad de su Promise. El núcleo tiene cero dependencias de runtime. Medimos CPU, memoria, asignaciones, arranque, tamaño del bundle y respuesta del compilador para evaluar las optimizaciones y preservar un comportamiento predecible.

## 5. El tiempo de vida define al propietario

<h6 id="_2-3-el-tiempo-de-vida-es-un-tipo" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-6-la-liberacion-hace-cumplir-la-propiedad" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="ciclo-de-vida-y-liberacion" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

Un singleton no puede depender directamente de un servicio scoped o transient. Los resultados de clase o fábrica en caché pertenecen al propietario de esa caché. Los valores suministrados, las sustituciones de prueba y los resultados transient siguen siendo responsabilidad de quien llama. Cada recurso desechable tiene un solo propietario de caché.

Cada contenedor libera sus propios recursos. La liberación asíncrona espera sus inicializaciones. La síncrona se usa con recursos síncronos. La aplicación decide dónde termina el ciclo de vida y el contenedor libera los recursos que recibió en propiedad.

## 6. Límites del contrato de DI

<h6 id="_3-filtro-de-pr" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_4-checklist-de-control-estricto" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="vias-de-escape-y-uso-dinamico" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_5-compromisos-conscientes" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_6-no-objetivos" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

La aplicación decide el significado de sus dependencias y valida los datos del dominio. TypeScript comprueba la compatibilidad estructural. Quien llama responde por `any`, las aserciones inseguras y los tipos de grafo fabricados. Desarrollo diagnostica las infracciones observables del contrato.

Las esperas indirectas, las continuaciones asíncronas arbitrarias y algunas transferencias de propiedad solo son observables en parte. El diagnóstico se basa en operaciones de DI observables. Las integraciones con frameworks y las herramientas especializadas viven fuera del núcleo.
