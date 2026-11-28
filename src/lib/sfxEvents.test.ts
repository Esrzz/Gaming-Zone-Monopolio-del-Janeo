import { describe, expect, it } from 'vitest'
import { sfxForEvent } from './sfxEvents'
import { moneyChanges } from './moneyFx'
import { DEFAULT_RULES } from '../engine'

describe('subasta: sonido y plata gastada', () => {
  const won = { type: 'auctionWon', player: 'a', tile: 3, amount: 120 } as const
  it('al ganar suena como una compra', () => {
    expect(sfxForEvent(won, 'a')).toBe('Cardbought')
    expect(sfxForEvent(won, 'b')).toBe('Cardbought')
  })
  it('muestra el gasto flotante del ganador', () => {
    expect(moneyChanges(won, DEFAULT_RULES)).toEqual([{ player: 'a', amount: -120 }])
  })
  it('si nadie ofrece no suena nada', () => {
    expect(sfxForEvent({ type: 'auctionUnsold', tile: 3 }, 'a')).toBeNull()
  })
})

describe('plata flotante agrupada', () => {
  it('junta los pagos de una carta en un solo cobro', async () => {
    const { moneyChangesAt } = await import('./moneyFx')
    const ev = [
      { type: 'paid', from: 'b', to: 'a', amount: 50 },
      { type: 'paid', from: 'c', to: 'a', amount: 50 },
      { type: 'paid', from: 'd', to: 'a', amount: 50 },
    ] as never[]
    expect(moneyChangesAt(ev, 0, DEFAULT_RULES)).toEqual([{ player: 'b', amount: -50 }, { player: 'a', amount: 150 }])
    expect(moneyChangesAt(ev, 1, DEFAULT_RULES)).toEqual([{ player: 'c', amount: -50 }])
  })
})
