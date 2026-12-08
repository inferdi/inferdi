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

/** Observe earlier initializations when a later synchronous lookup fails. */
export function observeAbortedPreflight(
  values: PreflightValues,
  keys: readonly (string | symbol)[],
  registeredValues?: number | readonly number[],
  inputs?: readonly (string | symbol)[]
): void {
  const external = values.external
  let next = 0
  for (let i = 0; i < values.length; i++) {
    if (i === (typeof external === 'number' ? external : external?.[next])) {
      next++
      continue
    }
    const registeredValue = typeof registeredValues === 'number' ? i === registeredValues : registeredValues?.includes(i)
    if (!registeredValue && !inputs?.includes(keys[i]!)) observePromiseRejection(values[i])
  }
}
