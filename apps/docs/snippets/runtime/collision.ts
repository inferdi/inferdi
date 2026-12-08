import { Container } from '@inferdi/inferdi'

const base = new Container()
base.registerValue('port', 8080)
base.registerValue('port', 8081) // KEY_COLLISION in development
