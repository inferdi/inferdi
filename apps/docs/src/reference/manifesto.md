---
description: "Read the design principles behind InferDI. Learn how TypeScript checks dependency graphs and how the container manages scopes and service lifetimes."
---

<!--@include: ../../../../MANIFESTO.md-->

<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import { withBase } from 'vitepress'
import redirects from '../../scripts/manifesto-anchor-redirects.json'

const anchors: Record<string, string> = redirects.anchors
let initialRedirect: number

function redirectLegacyAnchor() {
  const anchor = location.hash.slice(1)
  if (!Object.hasOwn(anchors, anchor)) return

  const destination = new URL(withBase(anchors[anchor]), location.href)
  destination.search = location.search
  location.replace(destination)
}

onMounted(() => {
  // VitePress scrolls to the original fragment after mounting a new page.
  initialRedirect = requestAnimationFrame(redirectLegacyAnchor)
  window.addEventListener('hashchange', redirectLegacyAnchor)
})
onUnmounted(() => {
  cancelAnimationFrame(initialRedirect)
  window.removeEventListener('hashchange', redirectLegacyAnchor)
})
</script>
