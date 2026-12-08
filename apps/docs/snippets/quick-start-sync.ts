// #region graph
import { Container } from '@inferdi/inferdi'

export class UserDirectory {
  constructor(private readonly names: ReadonlyMap<string, string>) {}

  find(id: string) {
    return this.names.get(id)
  }
}

export const root = new Container()
  .registerValue('userNames', new Map([['u1', 'Ada']]))
  .registerClass('users', UserDirectory, ['userNames'])
// #endregion graph

// #region resolve
const users = root.get('users') // UserDirectory
console.log(users.find('u1')) // Ada
// #endregion resolve
