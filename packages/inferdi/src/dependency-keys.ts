/** Capture indexed arguments without using the source array's copying hooks. */
export function snapshotDependencyKeys<Key>(keys: readonly Key[], length: number): Key[] {
  const snapshot = new Array<Key>(length)
  for (let i = 0; i < length; i++) snapshot[i] = keys[i]!
  return snapshot
}
