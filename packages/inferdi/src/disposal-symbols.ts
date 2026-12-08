/*
 * Keep the well-known protocols available on Node 16 and in realms that use
 * the registry fallbacks. Both exports are used as class method keys so
 * bundlers retain initialization when tree shaking the package.
 */
export const dispose: typeof Symbol.dispose =
  ((Symbol as {dispose?: symbol}).dispose ??= Symbol.for('Symbol.dispose')) as typeof Symbol.dispose
export const asyncDispose: typeof Symbol.asyncDispose =
  ((Symbol as {asyncDispose?: symbol}).asyncDispose ??= Symbol.for('Symbol.asyncDispose')) as typeof Symbol.asyncDispose
