<script setup lang="ts">
import { computed, ref } from 'vue'
import { data } from './benchmark.data'
import rawResult from '../../../../benchmarks/results/public-2026-12-07T12-40-34-447Z.json?url'

const props = defineProps<{
  locale: string
  labels: string[]
  scenario: string
  caption: string
  chart: string
  downloadLabel: string
}>()

const selected = ref(0)
const format = (value: number, precision: number) => value.toLocaleString(props.locale, {
  minimumFractionDigits: precision,
  maximumFractionDigits: precision
})
const time = (value: number) => format(value, value >= 1000 ? 1 : value >= 100 ? 2 : 3)
const rankings = computed(() => [...data.scenarios[selected.value].rows]
  .sort((a, b) => (a.median ?? Infinity) - (b.median ?? Infinity)))
const maximum = computed(() => Math.max(...rankings.value.map((row) => row.median ?? 0)))
</script>

<template>
  <p><a :href="rawResult" download="public-2026-12-07T12-40-34-447Z.json">{{ downloadLabel }}</a></p>

  <div class="benchmark-chart">
    <label>
      {{ scenario }}
      <select v-model.number="selected">
        <option v-for="(label, index) in labels" :key="label" :value="index">{{ label }}</option>
      </select>
    </label>
    <ul class="benchmark-bars" :aria-label="chart">
      <li v-for="row in rankings" :key="row.subject">
        <span>{{ row.subject }}</span>
        <span class="benchmark-track" aria-hidden="true">
          <span v-if="row.median !== null" :style="{ width: `${100 * row.median / maximum}%` }"></span>
        </span>
        <span>{{ row.median === null ? 'N/A' : time(row.median) }}</span>
      </li>
    </ul>
  </div>

  <p class="benchmark-caption">{{ caption }}</p>
  <div class="benchmark-table" tabindex="0" role="region" :aria-label="caption">
    <table>
      <thead>
        <tr>
          <th scope="col">{{ scenario }}</th>
          <th v-for="subject in data.subjects" :key="subject" scope="col">{{ subject }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(entry, index) in data.scenarios" :key="entry.id">
          <th scope="row">{{ labels[index] }}</th>
          <td v-for="row in entry.rows" :key="row.subject">
            <template v-if="row.median !== null && row.mad !== null && row.relative !== null">
              {{ time(row.median) }} ± {{ time(row.mad) }}<br>
              {{ format(row.relative, 2) }}×
            </template>
            <template v-else>N/A</template>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.benchmark-chart {
  margin: 20px 0;
  scroll-margin-top: calc(var(--vp-nav-height) + 20px);
  padding: 16px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
}

.benchmark-chart select {
  max-width: 100%;
  margin-inline-start: 8px;
  padding: 4px 8px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 4px;
  background: var(--vp-c-bg-soft);
}

.benchmark-bars {
  padding: 0;
  list-style: none;
  font-variant-numeric: tabular-nums;
}

.benchmark-bars li {
  display: grid;
  grid-template-columns: minmax(8.5rem, 1fr) minmax(0, 2fr) 9ch;
  align-items: center;
  gap: 8px;
}

.benchmark-bars li > :last-child {
  text-align: end;
}

.benchmark-track span {
  display: block;
  height: 12px;
  background: var(--vp-c-brand-1);
  border-radius: 2px;
}

.benchmark-table {
  overflow-x: auto;
}

.benchmark-table table {
  width: 100%;
  font-variant-numeric: tabular-nums;
}

.benchmark-caption {
  margin-bottom: 8px;
}

.benchmark-table th[scope="row"] {
  min-width: 10rem;
}

.benchmark-table td {
  text-align: end;
  white-space: nowrap;
}
</style>
