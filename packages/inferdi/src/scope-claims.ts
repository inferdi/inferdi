import type {Key, ScopeInfo, ServiceInfo} from './development-diagnostics.ts'

export type DependencyReads = Map<ScopeClaims, Set<Key>>
export interface ConsumerInfo {
  readonly service: ServiceInfo
  readonly cache: ScopeInfo
  readonly access?: 'resolver' | 'scoped cache'
}

const abandonedScopes = new FinalizationRegistry<ScopeClaims>((claims) => claims.release())

// The index holds keys and inert descriptions. It never references a container.
export class ScopeClaims {
  #released = false
  private local: Map<Key, ServiceInfo> | undefined
  private children: Set<ScopeClaims> | undefined
  private descendants: Map<Key, number> | undefined
  private reads: Map<Key, Map<ScopeClaims, Map<Key, ConsumerInfo>>> | undefined
  private dependencies: DependencyReads | undefined

  constructor(private parent: ScopeClaims | undefined, owner: object) {
    if (parent !== undefined) (parent.children ??= new Set()).add(this)
    abandonedScopes.register(owner, this, this)
  }

  has(key: Key): boolean {
    return this.descendants?.has(key) === true
  }

  add(service: ServiceInfo): void {
    (this.local ??= new Map()).set(service.key, service)
    this.#addToAncestors(service.key)
  }

  descendantRegistrations(key: Key): ServiceInfo[] {
    if (!this.has(key)) return []
    const found: ServiceInfo[] = []
    // A descendant reservation can only exist once a child claim is linked.
    const pending = [...this.children!]
    while (pending.length !== 0) {
      const current = pending.pop()!
      const local = current.local?.get(key)
      if (local !== undefined) found.push(local)
      if (current.has(key)) {
        for (const child of current.children!) pending.push(child)
      }
    }
    return found
  }

  hasRead(key: Key): boolean {
    return this.readers(key).length !== 0
  }

  readers(key: Key): ConsumerInfo[] {
    const owners = this.reads?.get(key)
    if (owners === undefined) return []
    const consumers: ConsumerInfo[] = []
    for (const [owner, entries] of owners) {
      for (const consumer of entries.values()) {
        // Closing an intermediate scope detaches its descendants from this
        // branch, even if a descendant still owns its cached resource.
        if (consumer.access !== 'scoped cache' || owner.#inheritsFrom(this)) consumers.push(consumer)
      }
    }
    return consumers
  }

  observedDependents(key: Key): ConsumerInfo[] {
    const pending: [ScopeClaims, Key][] = [[this, key]]
    const seen = new Map<ScopeClaims, Set<Key>>()
    const consumers: ConsumerInfo[] = []
    for (let i = 0; i < pending.length; i++) {
      const [scope, dependency] = pending[i]!
      for (const [owner, entries] of scope.reads?.get(dependency) ?? []) {
        let keys = seen.get(owner)
        if (keys === undefined) seen.set(owner, keys = new Set())
        for (const [consumer, info] of entries) {
          if (info.access === 'scoped cache' || keys.has(consumer)) continue
          keys.add(consumer)
          consumers.push(info)
          pending.push([owner, consumer])
        }
      }
    }
    return consumers
  }

  keepReads(reads: DependencyReads, consumer: ConsumerInfo): void {
    // Keep these reads for the lifetime of the cached consumer. A request
    // through a captured scope can outlive that consumer or belong to another tree.
    for (const [scope, keys] of reads) {
      for (const key of keys) this.keepRead(scope, key, consumer)
    }
  }

  keepRead(scope: ScopeClaims, key: Key, consumer: ConsumerInfo): void {
    // A resolution can finish after a scope in its lookup path was released.
    if (this.#released || scope.#released) return
    this.#keepRead(key, consumer, this.#keysReadIn(scope), scope.reads ??= new Map())
  }

  #keysReadIn(scope: ScopeClaims): Set<Key> {
    const dependencies = this.dependencies ??= new Map()
    let keys = dependencies.get(scope)
    if (keys === undefined) dependencies.set(scope, keys = new Set())
    return keys
  }

  #keepRead(
    key: Key, consumer: ConsumerInfo, existing: Set<Key>, counts: NonNullable<ScopeClaims['reads']>
  ): void {
    existing.add(key)
    let owners = counts.get(key)
    if (owners === undefined) counts.set(key, owners = new Map())
    let entries = owners.get(this)
    if (entries === undefined) owners.set(this, entries = new Map())
    // Keep an observed dependency if the same cache also binds this key.
    if (consumer.access !== 'scoped cache' || !entries.has(consumer.service.key)) {
      entries.set(consumer.service.key, consumer)
    }
  }

  #inheritsFrom(ancestor: ScopeClaims): boolean {
    for (let scope = this.parent; scope !== undefined; scope = scope.parent) {
      if (scope === ancestor) return true
    }
    return false
  }

  #addToAncestors(key: Key): void {
    for (let ancestor = this.parent; ancestor !== undefined; ancestor = ancestor.parent) {
      const counts = ancestor.descendants ??= new Map()
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }

  close(): void {
    abandonedScopes.unregister(this)
    this.release()
  }

  release(): void {
    if (this.#released) return
    this.#released = true
    const parent = this.parent
    if (parent !== undefined) {
      parent.children?.delete(this)
      if (this.local !== undefined) {
        for (const key of this.local.keys()) parent.#remove(key, 1)
      }
      if (this.descendants !== undefined) {
        for (const [key, count] of this.descendants) parent.#remove(key, count)
      }
    }
    // The branch was removed from its ancestors as one unit. Live descendants
    // release their own claims independently from this point on.
    if (this.children !== undefined) {
      for (const child of this.children) child.parent = undefined
    }
    if (this.dependencies !== undefined) {
      for (const [scope, keys] of this.dependencies) {
        const counts = scope.reads!
        for (const key of keys) {
          const owners = counts.get(key)!
          owners.delete(this)
          if (owners.size === 0) counts.delete(key)
        }
      }
    }
    if (this.reads !== undefined) {
      for (const owners of this.reads.values()) {
        for (const owner of owners.keys()) owner.dependencies!.delete(this)
      }
    }
    this.parent = undefined
    this.local = undefined
    this.children = undefined
    this.descendants = undefined
    this.reads = undefined
    this.dependencies = undefined
  }

  #remove(key: Key, count: number): void {
    for (let ancestor: ScopeClaims | undefined = this; ancestor !== undefined; ancestor = ancestor.parent) {
      const counts = ancestor.descendants!
      const remaining = counts.get(key)! - count
      if (remaining === 0) counts.delete(key)
      else counts.set(key, remaining)
    }
  }

}
