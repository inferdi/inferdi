import {nativeThen} from './promise-observation.ts'

/** Observe a cleanup thenable using its original method and receiver. */
export function disposalPromise<T>(
  value: unknown, then: Function, guard: (call: () => void) => void,
  checkResolution: (value: T) => Error | undefined
): Promise<T> {
  if (then === nativeThen && Object.getPrototypeOf(value) === Promise.prototype &&
      !Object.prototype.hasOwnProperty.call(value, 'then')) return Promise.resolve(value as Promise<T>)

  // Let Promise.resolve schedule the call and normalize throws and nested results.
  return Promise.resolve({
    then(resolve: (result: T) => void, reject: (error: unknown) => void) {
      guard(() => {
        // The first resolution commits even when it adopts a pending thenable.
        let settled = false
        const resolveOnce = (result: T): void => {
          if (settled) return
          settled = true
          const error = checkResolution(result)
          if (error !== undefined) reject(error)
          else resolve(result)
        }
        const rejectOnce = (error: unknown): void => {
          if (settled) return
          settled = true
          reject(error)
        }
        try {
          Reflect.apply(then, value, [resolveOnce, rejectOnce])
        } catch (error) {
          rejectOnce(error)
        }
      })
    }
  })
}
