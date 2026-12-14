export const nativeThen = Promise.prototype.then

const ignore = () => {}

/** Observe native Promise rejection across realms without assimilating thenables. */
export function observePromiseRejection(value: unknown): void {
  if (value === null || typeof value !== 'object') return
  try {
    // The intrinsic checks the Promise brand before reading any properties.
    // Consume fulfillment too, so the discarded result cannot adopt a value.
    Reflect.apply(nativeThen, value, [ignore, ignore])
  } catch {
    // Non-Promises and a throwing constructor or species cannot be observed
    // this way. Preserve the original failure.
  }
}

export interface PreflightValues extends Array<unknown> {
  external?: number | number[]
}

/** Record external reads while their registration and scope are still visible. */
export function markExternalPreflightValue(values: PreflightValues | undefined, value: unknown): void {
  if (values === undefined || value === null || typeof value !== 'object') return
  const index = values.length
  const external = values.external
  if (external === undefined) values.external = index
  else if (typeof external === 'number') values.external = [external, index]
  else external.push(index)
}

function position(plan: number | readonly number[] | undefined, index: number) {
  return typeof plan === 'number' ? plan : plan?.[index]
}

/** Observe undelivered results on failure. Joined positions already have handlers. */
export function abortPreflight(
  error: unknown,
  values: PreflightValues,
  keys: readonly (string | symbol)[],
  registeredValues?: number | readonly number[],
  inputs?: readonly (string | symbol)[],
  joined?: number | readonly number[]
): never {
  const external = values.external
  let next = 0
  let asyncIndex = 0
  for (let i = 0; i < values.length; i++) {
    const observed = i === position(joined, asyncIndex)
    if (observed) asyncIndex++
    if (i === position(external, next)) {
      next++
      continue
    }
    if (observed) continue
    const registeredValue = typeof registeredValues === 'number' ? i === registeredValues : registeredValues?.includes(i)
    if (!registeredValue && !inputs?.includes(keys[i]!)) observePromiseRejection(values[i])
  }
  throw error
}
