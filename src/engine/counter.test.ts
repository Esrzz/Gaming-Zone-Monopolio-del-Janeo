import { describe, expect, it } from 'vitest'
import { advanceClock, DEFAULT_CLOCK, emptyClock } from './clock'
import { MAX_COUNTERS } from './trade'
import { applyAction, createGame, timeoutAction } from './engine'
import { parseClientMessage } from './protocol'
import type { Action, GameState, TradeSide } from './types'

const side = (cash = 0, properties: number[] = []): TradeSide => ({ cash, properties, jailCards: 0 })
const run = (s: GameState, a: Action) => {
  const r = applyAction(s, a)
  if (!r.ok) throw new Error(r.error)
  return r
}
/** a (turno) ofrece $100 por la propiedad 1 de b */
const setup = () => {
  const s = createGame(['a', 'b', 'c'].map((id) => ({ id, name: id })), {}, 5)
  s.order = undefined
  s.phase = 'end'
  s.owned[1] = { owner: 'b', mortgaged: false, houses: 0 }
  s.owned[3] = { owner: 'a', mortgaged: false, houses: 0 }
  return run(s, { type: 'proposeTrade', player: 'a', to: 'b', give: side(100), get: side(0, [1]) }).state
}

describe('contraoferta', () => {
  it('quien recibe responde con otra oferta: reemplaza a la original y ahora responde quien ofreció', () => {
    const s = setup()
    const r = run(s, { type: 'counterTrade', player: 'b', give: side(0, [1]), get: side(200) })
    expect(r.state.trade).toMatchObject({ from: 'b', to: 'a', round: 1, give: side(0, [1]), get: side(200) })
    expect(r.events.map((e) => e.type)).toEqual(['trade-countered'])
    // el turno no cambia
    expect(r.state.current).toBe(0)
    expect(r.state.phase).toBe('end')
  })

  it('solo el destinatario puede contraofertar, y no se puede sin oferta abierta', () => {
    const s = setup()
    expect(applyAction(s, { type: 'counterTrade', player: 'a', give: side(1), get: side(0) }).ok).toBe(false)
    expect(applyAction(s, { type: 'counterTrade', player: 'c', give: side(1), get: side(0) }).ok).toBe(false)
    const none = { ...s, trade: null }
    expect(applyAction(none, { type: 'counterTrade', player: 'b', give: side(1), get: side(0) }).ok).toBe(false)
  })

  it('la contraoferta se valida como cualquier oferta (plata, propiedades, vacía)', () => {
    const s = setup()
    expect(applyAction(s, { type: 'counterTrade', player: 'b', give: side(0), get: side(0) }).ok).toBe(false) // vacía
    expect(applyAction(s, { type: 'counterTrade', player: 'b', give: side(99999), get: side(0) }).ok).toBe(false) // no tiene esa plata
    expect(applyAction(s, { type: 'counterTrade', player: 'b', give: side(0, [3]), get: side(0) }).ok).toBe(false) // la 3 es de a
    expect(applyAction(s, { type: 'counterTrade', player: 'b', give: side(0, [1]), get: side(0, [1]) }).ok).toBe(false) // propiedad de b pedida a a
  })

  it('el que ofreció originalmente puede aceptarla: se ejecuta y el turno sigue siendo suyo', () => {
    let s = setup()
    s = run(s, { type: 'counterTrade', player: 'b', give: side(0, [1]), get: side(200) }).state
    expect(applyAction(s, { type: 'acceptTrade', player: 'b' }).ok).toBe(false) // b ya no es el destinatario
    s = run(s, { type: 'acceptTrade', player: 'a' }).state
    expect(s.trade).toBeNull()
    expect(s.owned[1].owner).toBe('a')
    expect(s.players[0].cash).toBe(1500 - 200)
    expect(s.players[1].cash).toBe(1500 + 200)
    expect(s.current).toBe(0)
    expect(run(s, { type: 'endTurn', player: 'a' }).state.current).toBe(1)
  })

  it('mientras hay contraoferta abierta no se puede terminar el turno ni ofrecer otra', () => {
    let s = setup()
    s = run(s, { type: 'counterTrade', player: 'b', give: side(0, [1]), get: side(200) }).state
    expect(applyAction(s, { type: 'endTurn', player: 'a' }).ok).toBe(false)
    expect(applyAction(s, { type: 'proposeTrade', player: 'a', to: 'c', give: side(10), get: side(0) }).ok).toBe(false)
  })

  it('el que ofreció puede contraofertar de vuelta, hasta el máximo', () => {
    let s = setup()
    let who: 'a' | 'b' = 'b'
    for (let i = 1; i <= MAX_COUNTERS; i++) {
      s = run(s, { type: 'counterTrade', player: who, give: side(i), get: side(0) }).state
      expect(s.trade!.round).toBe(i)
      who = who === 'b' ? 'a' : 'b'
    }
    const r = applyAction(s, { type: 'counterTrade', player: who, give: side(1), get: side(0) })
    expect(r.ok).toBe(false)
    // aceptar o rechazar siempre se puede
    expect(applyAction(s, { type: 'rejectTrade', player: who }).ok).toBe(true)
  })

  it('al vencer el tiempo se rechaza la contraoferta y el turno sigue; el reloj de respuesta pasa a quien debe responder', () => {
    let s = setup()
    let clock = advanceClock(emptyClock(), s, 0, DEFAULT_CLOCK)
    expect(clock.tradeTo).toBe('b')
    s = run(s, { type: 'counterTrade', player: 'b', give: side(0, [1]), get: side(200) }).state
    clock = advanceClock(clock, s, 30_000, DEFAULT_CLOCK)
    expect(clock.tradeTo).toBe('a')
    expect(clock.tradeEndsAt).toBe(30_000 + DEFAULT_CLOCK.tradeMs)
    expect(clock.turnEndsAt).toBeNull() // el reloj del turno sigue en pausa
    expect(timeoutAction(s)).toEqual({ type: 'rejectTrade', player: 'a' })
    s = run(s, { type: 'rejectTrade', player: 'a' }).state
    clock = advanceClock(clock, s, 40_000, DEFAULT_CLOCK)
    expect(clock.tradeEndsAt).toBeNull()
    expect(clock.turnEndsAt).not.toBeNull()
  })

  it('si quien contraoferta quiebra o abandona, la oferta se cierra', () => {
    let s = setup()
    s = run(s, { type: 'counterTrade', player: 'b', give: side(0, [1]), get: side(200) }).state
    const r = run(s, { type: 'bankrupt', player: 'b' })
    expect(r.state.trade).toBeNull()
  })

  it('el protocolo acepta counterTrade bien formada y rechaza la mal formada', () => {
    const ok = parseClientMessage({ t: 'action', action: { type: 'counterTrade', player: 'x', give: side(1), get: side(0) } })
    expect(ok).not.toBeNull()
    expect(parseClientMessage({ t: 'action', action: { type: 'counterTrade', player: 'x', give: 5, get: side(0) } })).toBeNull()
  })
})
