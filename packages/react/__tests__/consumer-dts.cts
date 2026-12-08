import {Container} from '@inferdi/inferdi'
import {inferdiReact} from '@inferdi/react'
import {inferdiReactScope, type InferdiReactScopeBinding} from '@inferdi/react/scopes'

const root = new Container().registerValue('answer', 42)
const binding = inferdiReact<typeof root>()
const scope: InferdiReactScopeBinding<ReturnType<typeof root.createScope>, void> = inferdiReactScope(binding, {
  createScope: (parent) => parent.createScope()
})
const answer: 42 = scope.useService('answer')
void answer
