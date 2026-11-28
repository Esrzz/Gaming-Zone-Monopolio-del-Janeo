import { BOARD } from '../engine'
import type { GameEvent, Tile, TradeSide } from '../engine'

const money = (n: number) => `$${n}`

/** "$200, ROB RUN y una carta de salida" (o "nada" si el lado está vacío) */
export function describeSide(side: TradeSide, board: Tile[] = BOARD): string {
  const parts = [
    ...(side.cash > 0 ? [money(side.cash)] : []),
    ...side.properties.map((p) => board[p].name),
    ...(side.jailCards > 0 ? [side.jailCards === 1 ? 'una carta de salida' : `${side.jailCards} cartas de salida`] : []),
  ]
  if (parts.length === 0) return 'nada'
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} y ${parts[parts.length - 1]}`
}

/** Texto en español para el registro de la partida. Devuelve null si el evento no merece línea. */
export function describeEvent(e: GameEvent, name: (id: string) => string, board: Tile[] = BOARD): string | null {
  switch (e.type) {
    case 'rolled':
      return `${name(e.player)} sacó ${e.dice[0]} y ${e.dice[1]}`
    case 'orderRolled':
      return `${name(e.player)} sacó ${e.dice[0]} y ${e.dice[1]} (${e.dice[0] + e.dice[1]})${e.round > 1 ? ' en el desempate' : ' para el orden de salida'}`
    case 'orderTie':
      return `Empate entre ${e.players.map(name).join(', ')}: vuelven a tirar`
    case 'orderSet':
      return `Orden de salida: ${e.order.map((id, i) => `${i + 1}° ${name(id)}`).join(' · ')}`
    case 'moved':
      return `${name(e.player)} avanzó a ${board[e.to].name}${e.passedGo ? ' y cobró la salida' : ''}`
    case 'bought':
      return `${name(e.player)} compró ${board[e.tile].name} por ${money(e.price)}`
    case 'declined':
      return `${name(e.player)} no compró ${board[e.tile].name}`
    case 'auctionStarted':
      return `🔨 Subasta de ${board[e.tile].name}`
    case 'bid':
      return `${name(e.player)} ofrece ${money(e.amount)}`
    case 'auctionWon':
      return `🔨 ${name(e.player)} ganó ${board[e.tile].name} por ${money(e.amount)}`
    case 'auctionUnsold':
      return `Nadie ofreció por ${board[e.tile].name}: queda libre`
    case 'rent':
      return `${name(e.from)} pagó ${money(e.amount)} de alquiler a ${name(e.to)}`
    case 'paid':
      if (e.to === 'bank') return `${name(e.from)} pagó ${money(e.amount)} al banco`
      if (e.to === 'pot') return `${name(e.from)} puso ${money(e.amount)} en el pozo`
      return null
    case 'debt':
      return `${name(e.from)} no tiene con qué pagar $${e.amount}${e.to === 'bank' ? ' al banco' : ` a ${name(e.to)}`}: tiene que juntar plata o declararse en bancarrota`
    case 'jackpot':
      return `${name(e.player)} se llevó el pozo: ${money(e.amount)}`
    case 'built':
      return e.houses === 5
        ? `${name(e.player)} construyó un hotel en ${board[e.tile].name} (${money(e.cost)})`
        : `${name(e.player)} construyó una casa en ${board[e.tile].name} (${e.houses}/4) por ${money(e.cost)}`
    case 'sold-house':
      return `${name(e.player)} vendió ${e.houses === 4 ? 'el hotel' : 'una casa'} de ${board[e.tile].name} y cobró ${money(e.amount)}`
    case 'mortgaged':
      return `${name(e.player)} hipotecó ${board[e.tile].name} y cobró ${money(e.amount)}`
    case 'unmortgaged':
      return `${name(e.player)} levantó la hipoteca de ${board[e.tile].name} por ${money(e.cost)}`
    case 'jailed':
      return `${name(e.player)} va a la cárcel`
    case 'left-jail': {
      const how = { doubles: 'sacando dobles', fine: 'pagando la multa', card: 'con una carta', forced: 'pagando la multa obligatoria' }
      return `${name(e.player)} salió de la cárcel ${how[e.how]}`
    }
    case 'card-pending':
      return `${name(e.player)} cayó en ${e.deck === 'chance' ? 'Suerte' : 'Arcas del discord'}`
    case 'card-drawn':
      return `🃏 ${name(e.player)}: "${e.text}"`
    case 'trade-proposed':
      return `🤝 ${name(e.trade.from)} le ofrece a ${name(e.trade.to)}: ${describeSide(e.trade.give)} a cambio de ${describeSide(e.trade.get)}`
    case 'trade-countered':
      return `↩️ ${name(e.counter.from)} responde con una contraoferta a ${name(e.counter.to)}: ${describeSide(e.counter.give)} a cambio de ${describeSide(e.counter.get)}`
    case 'trade-accepted':
      return `✅ ${name(e.trade.to)} aceptó el intercambio con ${name(e.trade.from)}`
    case 'trade-rejected':
      return `❌ ${name(e.trade.to)} rechazó la oferta de ${name(e.trade.from)}`
    case 'trade-cancelled':
      return `${name(e.trade.from)} retiró su oferta a ${name(e.trade.to)}`
    case 'bankrupt':
      return `${name(e.player)} quebró${e.creditor ? `: sus bienes pasan a ${name(e.creditor)}` : ''}`
    case 'turn':
      return `Turno de ${name(e.player)}`
    case 'won':
      return `¡${name(e.player)} ganó la partida!`
  }
}
