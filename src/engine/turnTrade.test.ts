import { describe, expect, it } from 'vitest'
import { applyAction, createGame } from './engine'
import type { GameState } from './types'

describe('terminar turno con oferta abierta', () => {
  it('no se puede terminar el turno mientras hay un intercambio abierto', () => {
    const s: GameState = createGame(['a', 'b'].map((id) => ({ id, name: id })), {}, 5)
    s.order = undefined
    s.phase = 'end'
    s.trade = { from: 'a', to: 'b', give: { properties: [], cash: 10, jailCards: 0 }, get: { properties: [], cash: 0, jailCards: 0 } }
    expect(applyAction(s, { type: 'endTurn', player: 'a' }).ok).toBe(false)
    s.trade = null
    expect(applyAction(s, { type: 'endTurn', player: 'a' }).ok).toBe(true)
  })
})
