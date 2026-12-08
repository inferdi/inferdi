import type {ScopeInfo, ServiceInfo} from './development-diagnostics.ts'

type Claim = {readonly owner: ScopeInfo | undefined; readonly service: ServiceInfo}
const claims = new WeakMap<object, Claim>()

export function keepExternal(value: unknown, service: ServiceInfo): void {
  if (isReference(value) && !claims.has(value)) claims.set(value, {owner: undefined, service})
}

function isReference(value: unknown): value is object {
  return (value !== null && typeof value === 'object') || typeof value === 'function'
}

export function ownershipOf(value: unknown): Claim | undefined {
  return claims.get(value as object)
}

export function inheritOwnership(value: unknown, source: Claim | undefined): void {
  if (source !== undefined && isReference(value) && !claims.has(value)) claims.set(value, source)
}

// A cache can share ordinary objects with other owners. The teardown protocol
// probe determines whether the original claim must be exclusive.
export function claimOwnership(value: unknown, owner: ScopeInfo, service: ServiceInfo): Claim | undefined {
  if (!isReference(value)) return undefined
  const previous = claims.get(value)
  if (previous === undefined) {
    const claim = {owner, service}
    claims.set(value, claim)
    return claim
  }
  return previous
}
