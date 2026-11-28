import type { GameEvent, Rules } from '../engine'
import { CHANCE_CARDS, CHEST_CARDS } from '../engine/cards'

export interface MoneyChange {
  player: string
  /** Positivo = cobró, negativo = pagó */
  amount: number
}

/** Cambios de plata que produce un evento (para los "+$200 / -$50" flotantes). */
export function moneyChanges(e: GameEvent, rules: Rules): MoneyChange[] {
  const out: MoneyChange[] = []
  const add = (player: string, amount: number) => {
    if (amount !== 0) out.push({ player, amount })
  }
  switch (e.type) {
    case 'paid':
      add(e.from, -e.amount)
      if (e.to !== 'bank' && e.to !== 'pot') add(e.to, e.amount)
      break
    case 'bought':
      add(e.player, -e.price)
      break
    case 'auctionWon':
      add(e.player, -e.amount)
      break
    case 'built':
      add(e.player, -e.cost)
      break
    case 'unmortgaged':
      add(e.player, -e.cost)
      break
    case 'sold-house':
    case 'mortgaged':
      add(e.player, e.amount)
      break
    case 'moved':
      if (e.passedGo) add(e.player, rules.goSalary)
      break
    case 'jackpot':
      add(e.player, e.amount)
      break
    case 'card-drawn': {
      const card = (e.deck === 'chance' ? CHANCE_CARDS : CHEST_CARDS).find((c) => c.id === e.cardId)
      if (card?.effect.kind === 'collectFromBank') add(e.player, card.effect.amount)
      break
    }
    case 'trade-accepted': {
      const { from, to, give, get } = e.trade
      add(from, get.cash - give.cash)
      add(to, give.cash - get.cash)
      break
    }
  }
  return out
}

type Paid = Extract<GameEvent, { type: 'paid' }>

/** Pagos seguidos que comparten `key` (mismo cobrador o mismo pagador), con el índice del primero. */
function paidRun(events: GameEvent[], i: number, key: 'to' | 'from'): { first: number; items: Paid[] } {
  const same = (x: GameEvent | undefined, ref: Paid): x is Paid => x?.type === 'paid' && x[key] === ref[key]
  const ref = events[i] as Paid
  let first = i
  while (same(events[first - 1], ref)) first--
  const items: Paid[] = []
  for (let k = first; same(events[k], ref); k++) items.push(events[k] as Paid)
  return { first, items }
}

/**
 * Igual que `moneyChanges`, pero cuando una carta hace que varios jugadores le paguen a uno (o que uno les pague a varios)
 * junta los pagos seguidos en un solo "+$150" (o "-$150") en vez de mostrar tres "$50" encimados.
 */
export function moneyChangesAt(events: GameEvent[], i: number, rules: Rules): MoneyChange[] {
  const e = events[i]
  if (e.type !== 'paid' || e.to === 'bank' || e.to === 'pot') return moneyChanges(e, rules)
  const toRun = paidRun(events, i, 'to')
  if (toRun.items.length > 1) {
    const out: MoneyChange[] = [{ player: e.from, amount: -e.amount }]
    if (toRun.first === i) out.push({ player: e.to, amount: toRun.items.reduce((n, x) => n + x.amount, 0) })
    return out
  }
  const fromRun = paidRun(events, i, 'from')
  if (fromRun.items.length > 1) {
    const out: MoneyChange[] = [{ player: e.to, amount: e.amount }]
    if (fromRun.first === i) out.push({ player: e.from, amount: -fromRun.items.reduce((n, x) => n + x.amount, 0) })
    return out
  }
  return moneyChanges(e, rules)
}
