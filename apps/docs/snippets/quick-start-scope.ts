import { root, type UserDirectory } from './quick-start-sync.js'

class RequestUsers {
  constructor(private readonly users: UserDirectory, private readonly requestId: string) {}

  find(id: string) {
    return { requestId: this.requestId, name: this.users.find(id) }
  }
}

const app = root
  .declareScopeInputs<{ requestId: string }>()
  .registerClass('requestUsers', RequestUsers, ['users', 'requestId'], 'scoped')

export async function handle(requestId: string, userId: string) {
  const scope = app.createScope({ requestId })
  try {
    return scope.get('requestUsers').find(userId)
  } finally {
    await scope.dispose()
  }
}
