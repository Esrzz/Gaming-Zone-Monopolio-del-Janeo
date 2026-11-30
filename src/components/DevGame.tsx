import { useEffect, useRef, useState } from 'react'
import { boardOf, AUCTION_MS, MAX_COUNTERS, applyAction, createGame, currentPlayer, isBuyable, isManageAction, priceOf, timeoutAction } from '../engine'
import type { Action, GameEvent, GameState, TradeOffer } from '../engine'
import { describeEvent } from '../lib/describe'
import { BoardContext } from '../lib/boardContext'
import { useHotkeys } from '../lib/useHotkeys'
import { useSettings } from '../lib/settingsStore'
import { keyLabel } from '../engine'
import type { HotkeyAction } from '../engine'
import { PLAYER_COLORS } from '../lib/layout'
import Avatar from './Avatar'
import Board from './Board'
import type { Seat } from './Board'
import ManageModal from './ManageModal'
import TradeModal from './TradeModal'
import type { PropertyView } from './PropertyCard'
import { cardPaysPlayer, isNegativeCard, sfxForEvent } from '../lib/sfxEvents'
import { knownDuration, play } from '../lib/sfx'
import { moneyChangesAt } from '../lib/moneyFx'
import type { SfxHandle } from '../lib/sfx'
import type { OnlineLink } from '../lib/onlineLink'
import { tileDot } from '../lib/tileColor'
import TradeOverlay, { TradeResult } from './TradeOverlay'
import EndBanner, { type EndBannerData } from './EndBanner'
import AuctionOverlay from './AuctionOverlay'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const d6 = () => Math.floor(Math.random() * 6) + 1
const clampDie = (n: number) => Math.min(6, Math.max(1, Math.round(n) || 1))

/** Tiempo de cada turno en la partida de prueba local (online lo fija el host en el lobby). Configurable con VITE_TURN_SECONDS. */
const TURN_SECONDS = Number(import.meta.env.VITE_TURN_SECONDS) || 240
/** Tiempo que tiene quien recibe una oferta de intercambio para responderla (si no, se rechaza). */
const TRADE_SECONDS = Number(import.meta.env.VITE_TRADE_SECONDS) || 60
/** Tiempo máximo que se muestra la carta antes de seguir (se puede cerrar antes con un clic) */
const CARD_SECONDS = 8
/** Tiempo para pagar un alquiler en la tarjeta de propiedad (si no, se paga solo) */
const PAY_SECONDS = 10
/** Duración de cada paso de ficha, y tope del recorrido completo (los largos van más rápido) */
const STEP_MS = 220
const MAX_MOVE_MS = 3800
/** Con "acelerar" (clic en los dados) cada paso dura esto */
const FAST_STEP_MS = 35
const FLOAT_MS = 1800
/**
 * Segundos que faltan cuando suena el primer tick de la cuenta regresiva. El audio tiene un tick por segundo
 * (a los 0, 1, 2 y 3 s) y el último segundo en silencio, así que con 3 los ticks caen en 3, 2, 1 y 0 s restantes.
 */
const TIMEROUT_LEAD_S = 3
/** Desde este segundo del audio empieza el último tick (el del 0): una vez ahí se deja terminar aunque el turno ya haya cambiado. */
const TIMEROUT_LAST_TICK_S = 2.95
const TIMEROUT_END_S = 3.6

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

interface Props {
  seats: Seat[]
  onExit: () => void
  onSettings: () => void
  /** Partida online: el servidor decide y esta pantalla solo envía acciones y anima lo que llega */
  online?: OnlineLink
}

interface Floating {
  id: number
  player: string
  amount: number
}

/** Partida local de prueba: el developer tira los dados de todos los turnos. */
export default function DevGame({ seats, onExit, onSettings: _onSettings, online }: Props) {
  const [game, setGame] = useState<GameState>(() => online?.initial ?? createGame(seats.map((s) => ({ id: s.id, name: s.name })), { turnSeconds: TURN_SECONDS }))
  const [shown, setShown] = useState<Record<string, number>>(() =>
    Object.fromEntries(seats.map((s) => [s.id, online?.initial.players.find((p) => p.id === s.id)?.position ?? 0])),
  )
  const [busy, setBusy] = useState(false)
  const [log, setLog] = useState<string[]>([online ? 'Partida iniciada' : 'Partida de prueba iniciada'])
  const [logExpanded, setLogExpanded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [manual, setManual] = useState(false)
  const [dice, setDice] = useState<[number, number]>([1, 1])
  const [timeLeft, setTimeLeft] = useState(game.rules.turnSeconds)
  const [tradeLeft, setTradeLeft] = useState(TRADE_SECONDS)
  const [reveal, setReveal] = useState<{ deck: 'chance' | 'chest'; text: string } | null>(null)
  const [prop, setProp] = useState<PropertyView | null>(null)
  const [floats, setFloats] = useState<Floating[]>([])
  const [tradeOpen, setTradeOpen] = useState(false)
  const [counterOpen, setCounterOpen] = useState(false)
  const [manageOpen, setManageOpen] = useState(false)
  /** Resultado de una oferta (aceptada / rechazada / retirada), unos segundos en el centro del tablero */
  const [tradeFx, setTradeFx] = useState<{ kind: 'accepted' | 'rejected' | 'cancelled'; from: string; to: string } | null>(null)
  const tradeFxTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [moving, setMoving] = useState(false)
  const [stepMs, setStepMs] = useState(STEP_MS)
  /** Clic en los dados mientras anima: acelera el resto de la animación */
  const fast = useRef(false)
  const diceSound = useRef<SfxHandle | null>(null)
  const moveSound = useRef<SfxHandle | null>(null)
  const [rollFaces, setRollFaces] = useState<[number, number] | null>(null)
  /** Dados finales de la tirada que se está animando: se ven apenas dejan de girar, aunque el estado se aplique más tarde (carta, alquiler) */
  const [finalDice, setFinalDice] = useState<[number, number] | null>(null)
  const spin = useRef<{ iv: ReturnType<typeof setInterval>; ended: Promise<void> } | null>(null)
  /** Cuántos resultados se están animando (online pueden llegar varios seguidos) */
  const playing = useRef(0)
  /** Número de seq del resultado que se está animando (para que los gestos de otros jugadores caigan en la animación correcta) */
  const playingSeq = useRef<number | null>(null)
  const pendingUi = useRef<{ ui: 'fast' | 'closeCard'; seq: number }[]>([])
  const queue = useRef<Promise<void>>(Promise.resolve())
  const closeReveal = useRef<(() => void) | null>(null)
  const payDone = useRef<(() => void) | null>(null)
  const alive = useRef(true)
  const logRef = useRef<HTMLOListElement>(null)
  const floatSeq = useRef(0)
  // Temporizadores: restante en ms del turno y de la respuesta a una oferta
  const turnMs = useRef(game.rules.turnSeconds * 1000)
  const tradeMs = useRef(TRADE_SECONDS * 1000)
  const [endBanner, setEndBanner] = useState<EndBannerData | null>(null)
  const [turnBanner, setTurnBanner] = useState<{ id: string; key: number } | null>(null)
  const turnBannerTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const auctionMs = useRef(AUCTION_MS)
  const auctionKey = useRef('')
  const [auctionLeft, setAuctionLeft] = useState(AUCTION_MS / 1000)
  const firing = useRef(false)
  const beep = useRef<{ key: string; h: SfxHandle; t0: number } | null>(null)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      beep.current?.h.stop()
    }
  }, [])

  // Scroll al fondo del log expandido cuando llegan nuevas líneas
  useEffect(() => {
    if (logExpanded) {
      const el = logRef.current
      if (el) el.scrollTop = el.scrollHeight
    }
  }, [log, logExpanded])

  // Cada turno nuevo arranca con el tiempo completo
  useEffect(() => {
    setManageOpen(false)
    if (online) return // online manda el reloj del servidor
    turnMs.current = game.rules.turnSeconds * 1000
    setTimeLeft(game.rules.turnSeconds)
  }, [game.current])

  // Una oferta nueva arranca el reloj de quien la recibe (el del turno queda en pausa)
  const tradeKey = game.trade ? `${game.trade.from}>${game.trade.to}` : ''
  useEffect(() => {
    if (online) return
    tradeMs.current = TRADE_SECONDS * 1000
    setTradeLeft(TRADE_SECONDS)
  }, [tradeKey])

  const colors = Object.fromEntries(seats.map((s, i) => [s.id, s.color ?? PLAYER_COLORS[i % PLAYER_COLORS.length]]))
  const nameOf = (id: string) => seats.find((s) => s.id === id)?.name ?? id
  const me = currentPlayer(game)
  const board = boardOf(game)
  const tile = board[me.position]
  const owing = game.debts.some((d) => d.from === me.id)
  const debt = game.debts.find((d) => d.from === me.id)
  /** En online solo actuás en tu turno; en la partida de prueba el developer maneja a todos */
  const mine = !online || me.id === online.you
  const locked = busy || game.phase === 'over' || !mine || !!game.auction

  const addFloat = (player: string, amount: number) => {
    const id = ++floatSeq.current
    setFloats((l) => [...l, { id, player, amount }])
    setTimeout(() => setFloats((l) => l.filter((f) => f.id !== id)), FLOAT_MS)
  }

  const openProp = (view: PropertyView) => {
    play('cardtaken')
    setProp(view)
  }

  const propInfo = (pos: number, mode: PropertyView['mode'], extra: Partial<PropertyView> = {}): PropertyView => {
    const o = game.owned[pos]
    return { pos, mode, ownerName: o ? nameOf(o.owner) : null, houses: o?.houses, mortgaged: o?.mortgaged, cash: me.cash, ...extra }
  }

  const dispatch = async (action: Action, force = false) => {
    if (busy && !force) return
    if (!force) fast.current = false
    if (online) {
      // El servidor decide: se manda la acción y el resultado llega por `subscribe` (playResult)
      setError(null)
      if (!isManageAction(action)) setProp(null)
      if (!online.send(action)) {
        setError('Sin conexión con el servidor, esperá a que se reconecte')
        return
      }
      setBusy(true)
      return
    }
    const r = applyAction(game, action)
    if (!r.ok) {
      setError(r.error)
      return
    }
    setError(null)
    setBusy(true)
    if (!isManageAction(action)) setProp(null)
    await playResult(r.state, r.events, action.player)
  }

  /** Anima un resultado (local o del servidor): fichas, cartas, alquileres, sonidos, plata y registro. */
  const playResult = async (state: GameState, events: GameEvent[], actor: string, auto = false) => {
    playing.current += 1
    playingSeq.current = state.seq
    // gestos de otros jugadores que llegaron antes de empezar esta animación
    if (pendingUi.current.some((u) => u.ui === 'fast' && u.seq === state.seq)) fast.current = true
    setBusy(true)
    const rollEv = events.find((e) => e.type === 'rolled' || e.type === 'orderRolled')
    if (rollEv && 'dice' in rollEv) setFinalDice(rollEv.dice)
    if (online && rollEv) {
      // la tirada de otro jugador (o la propia, ya girando): los dados giran hasta que termina el sonido
      if (!spin.current) startSpin()
      await spin.current!.ended
      stopSpin()
    }
    // Si sale una carta o hay que pagar un alquiler, el resultado (plata, fase, etc.) se muestra recién después.
    let applied = false
    const apply = () => {
      if (!applied) {
        applied = true
        setGame(state)
      }
    }
    if (!events.some((e) => e.type === 'card-drawn' || e.type === 'rent')) apply()
    for (const [evIndex, e] of events.entries()) {
      if (!alive.current) return
      if (e.type === 'moved') {
        if (e.steps > 0) {
          const step = Math.min(STEP_MS, MAX_MOVE_MS / e.steps)
          const moveMs = e.steps * step
          // El sonido se acelera o frena para que dure lo mismo que el recorrido
          const clip = knownDuration('Slice') * 1000
          const rate = clip > 0 ? Math.min(2.2, Math.max(0.6, clip / moveMs)) : 1
          setStepMs(step)
          setMoving(true)
          const h = (moveSound.current = fast.current ? null : play('Slice', { rate }))
          for (let k = 1; k <= e.steps; k++) {
            if (fast.current) setStepMs(FAST_STEP_MS)
            setShown((p) => ({ ...p, [e.player]: (e.from + k) % 40 }))
            await sleep(fast.current ? FAST_STEP_MS : step)
          }
          setMoving(false)
          h?.stop(120) // si el sonido era más largo que el recorrido, se corta suave al llegar
          moveSound.current = null
        }
      } else if (e.type === 'trade-countered') {
        // sin cartel: la contraoferta reemplaza a la oferta en el centro del tablero
        play('cardtaken')
      } else if (e.type === 'trade-accepted' || e.type === 'trade-rejected' || e.type === 'trade-cancelled') {
        const kind = e.type === 'trade-accepted' ? 'accepted' : e.type === 'trade-rejected' ? 'rejected' : 'cancelled'
        if (tradeFxTimer.current) clearTimeout(tradeFxTimer.current)
        setTradeFx({ kind, from: nameOf(e.trade.from), to: nameOf(e.trade.to) })
        tradeFxTimer.current = setTimeout(() => setTradeFx(null), 2000)
        play(kind === 'accepted' ? 'Cardbought' : 'neg')
      } else if (e.type === 'turn' && !events.some((x) => x.type === 'orderSet') && !events.some((x) => x.type === 'won')) {
        // pasó el turno de forma definitiva (no con dobles): aviso en el centro del tablero
        if (turnBannerTimer.current) clearTimeout(turnBannerTimer.current)
        setTurnBanner({ id: e.player, key: Date.now() })
        turnBannerTimer.current = setTimeout(() => setTurnBanner(null), 1700)
      } else if (e.type === 'jailed') {
        await sleep(250)
        setShown((p) => ({ ...p, [e.player]: 10 }))
      } else if (e.type === 'card-drawn' && auto) {
        // tirada automática por tiempo agotado: no se levanta la carta, solo queda en el registro
        if (cardPaysPlayer(e.deck, e.cardId)) play('moneycollected')
        else if (isNegativeCard(e.deck, e.cardId)) play('neg')
      } else if (e.type === 'card-drawn') {
        play('cardtaken')
        // "neg" suena cuando la carta termina de darse vuelta (la animación de vuelo dura ~1,1 s)
        const negTimer = isNegativeCard(e.deck, e.cardId) ? setTimeout(() => play('neg'), 900) : null
        await showCard(e.deck, e.text)
        if (negTimer) clearTimeout(negTimer)
        apply()
        if (cardPaysPlayer(e.deck, e.cardId)) play('moneycollected')
      } else if (e.type === 'rent' && !auto) {
        await showRent(e.tile, e.amount, nameOf(e.to), actor)
        apply()
      }
      for (const c of moneyChangesAt(events, evIndex, state.rules)) addFloat(c.player, c.amount)
      // Cartel de victoria o derrota: al terminar la partida (se queda hasta cerrarlo) o cuando quebrás vos y la partida sigue
      const seatOf = (id: string) => seats.find((x) => x.id === id)
      if (e.type === 'won') {
        const iWon = !online || e.player === online.you
        const w = seatOf(e.player)
        setEndBanner({
          kind: iWon ? 'win' : 'lose',
          title: iWon ? '¡VICTORIA!' : 'DERROTA',
          sub: !online ? `¡Ganó ${nameOf(e.player)}!` : iWon ? 'Ganaste la partida. ¡Bien jugado!' : `Ganó ${nameOf(e.player)}`,
          name: nameOf(e.player),
          avatar: w?.avatar,
          color: colors[e.player],
          sticky: true,
          key: Date.now(),
        })
      } else if (e.type === 'bankrupt' && online && e.player === online.you && !events.some((x) => x.type === 'won')) {
        const me2 = seatOf(e.player)
        setEndBanner({ kind: 'lose', title: 'DERROTA', sub: 'Quebraste: seguís mirando la partida', name: nameOf(e.player), avatar: me2?.avatar, color: colors[e.player], sticky: false, key: Date.now() })
      }
      const sfx = e.type === 'won' && online && e.player !== online.you ? 'Lose' : sfxForEvent(e, actor)
      if (sfx) {
        play(sfx)
        // Si la partida termina por una quiebra, deja oír "Lose" antes de la victoria
        if (e.type === 'bankrupt' && events.some((x) => x.type === 'won')) await sleep(1100)
      }
      // El registro va al ritmo de la animación (así la carta no se "spoilea")
      const line =
        auto && (e.type === 'rolled' || e.type === 'orderRolled') ? `${nameOf(e.player)} sacó ${e.dice[0]} y ${e.dice[1]} (tirada automática)` : describeEvent(e, nameOf, board)
      if (line) setLog((l) => [...l, line])
    }
    apply()
    setFinalDice(null)
    playing.current -= 1
    playingSeq.current = null
    pendingUi.current = pendingUi.current.filter((u) => u.seq > state.seq)
    if (alive.current) {
      setShown(Object.fromEntries(state.players.map((p) => [p.id, p.position])))
      setBusy(playing.current > 0)
      // hay que juntar plata (online: solo si la deuda es tuya)
      if (state.debts.some((d) => !online || d.from === online.you)) setManageOpen(true)
      // Cayó en una propiedad libre: la tarjeta sale de la casilla con la opción de comprar (online: solo a quien le toca)
      const cur = state.players[state.current]
      if (state.phase === 'buy' && !state.auction && (!online || cur.id === online.you)) {
        const pos = cur.position
        const o = state.owned[pos]
        openProp({ pos, mode: 'buy', ownerName: o ? nameOf(o.owner) : null, cash: cur.cash })
      }
    }
  }

  /** Muestra la carta robada y espera a que pase el tiempo o se cierre con un clic. */
  const showCard = (deck: 'chance' | 'chest', text: string) =>
    new Promise<void>((resolve) => {
      if (pendingUi.current.some((u) => u.ui === 'closeCard' && u.seq === playingSeq.current)) return resolve() // otro jugador ya la cerró
      setReveal({ deck, text })
      const done = () => {
        clearTimeout(timer)
        closeReveal.current = null
        setReveal(null)
        resolve()
      }
      const timer = setTimeout(done, CARD_SECONDS * 1000)
      closeReveal.current = done
    })

  /** Tarjeta de la propiedad donde se cayó, con el botón de pagar el alquiler (se paga sola si pasa el tiempo). */
  const showRent = (pos: number, amount: number, ownerName: string, actor: string) =>
    new Promise<void>((resolve) => {
      // online: solo quien paga confirma; los demás ven la tarjeta un instante
      const watching = !!online && actor !== online.you
      if (watching) openProp(propInfo(pos, 'info', { cash: undefined }))
      else openProp({ pos, mode: 'pay', amount, ownerName, houses: game.owned[pos]?.houses, cash: me.cash })
      const done = () => {
        clearTimeout(timer)
        payDone.current = null
        setProp(null)
        resolve()
      }
      const timer = setTimeout(done, (watching ? 2500 : PAY_SECONDS * 1000))
      payDone.current = done
    })

  const counter = (offer: TradeOffer) => {
    setCounterOpen(false)
    void dispatch({ type: 'counterTrade', player: offer.from, give: offer.give, get: offer.get })
  }

  // Si la oferta se cierra (aceptada, rechazada, vencida) o cambia de manos, la ventana de contraoferta ya no corresponde
  useEffect(() => {
    if (!game.trade) setCounterOpen(false)
  }, [!!game.trade])

  const propose = (offer: TradeOffer) => {
    setTradeOpen(false)
    void dispatch({ type: 'proposeTrade', player: offer.from, to: offer.to, give: offer.give, get: offer.get })
  }

  /** Muestra números al azar en los dados hasta que termina el sonido (o hasta un clic para acelerar). */
  const startSpin = () => {
    // nunca dos giros a la vez: un intervalo huérfano seguiría mostrando números al azar
    if (spin.current) clearInterval(spin.current.iv)
    const iv: ReturnType<typeof setInterval> = setInterval(() => {
      if (spin.current?.iv !== iv) return clearInterval(iv) // ya no es el giro vigente
      setRollFaces([d6(), d6()])
    }, 85)
    setRollFaces([d6(), d6()])
    const started = performance.now()
    // si quien tiró ya aceleró (el gesto llegó antes que el resultado), no se reproduce el sonido de los dados
    const h = fast.current ? null : (diceSound.current = play('Dados'))
    const ended = (async () => {
      await h?.ended // termina con el sonido, o antes si se hace clic en los dados
      diceSound.current = null
      const rest = 700 - (performance.now() - started) // mínimo de animación si no hay audio
      if (rest > 0 && !fast.current) await sleep(rest)
    })()
    spin.current = { iv, ended }
  }
  const stopSpin = () => {
    if (spin.current) clearInterval(spin.current.iv)
    spin.current = null
    setRollFaces(null)
    fast.current = false // acelerar los dados no acelera también la ficha
  }

  const rollDice = async () => {
    if (busy) return
    setBusy(true)
    setProp(null)
    fast.current = false
    if (online) {
      // los dados giran mientras el servidor tira; el resultado llega por `subscribe`
      startSpin()
      if (!online.send({ type: game.phase === 'order' ? 'orderRoll' : 'roll', player: me.id })) {
        diceSound.current?.stop(100)
        stopSpin()
        setBusy(false)
        setError('Sin conexión con el servidor, esperá a que se reconecte')
      }
      return
    }
    const [a, b] = manual ? [clampDie(dice[0]), clampDie(dice[1])] : [d6(), d6()]
    startSpin()
    await spin.current!.ended
    stopSpin()
    if (!alive.current) return
    await dispatch({ type: 'roll', player: me.id, dice: [a, b] }, true)
  }

  const canRoll = game.phase === 'roll' || game.phase === 'order'

  /** Clic en los dados: tira (si toca) o acelera la animación en curso (tirada o movimiento de ficha). */
  const diceClick = () => {
    if (rollFaces || moving) {
      if (!mine) return // acelerar es solo del dueño del turno
      fast.current = true
      online?.sendUi('fast', playingSeq.current ?? game.seq + 1)
      diceSound.current?.stop(150)
      moveSound.current?.stop(100)
    } else if (!busy && mine && !owing && canRoll) void rollDice()
  }
  const diceAction: 'roll' | 'skip' | null = (rollFaces || moving) && mine ? 'skip' : rollFaces || moving ? null : !busy && mine && !owing && canRoll ? 'roll' : null

  /** Atajos de teclado (Configuración › Jugabilidad): hacen lo mismo que los botones y respetan las mismas condiciones. */
  const canAnswerOffer = !!game.trade && game.phase !== 'over' && !busy && !tradeFx && (!online || game.trade.to === online.you)
  const cfg = useSettings().gameplay
  const hk = (a: HotkeyAction) => (cfg.hotkeysEnabled ? <kbd>{keyLabel(cfg.hotkeys[a])}</kbd> : null)
  useHotkeys({
    fast: () => {
      if (!mine) return
      if (rollFaces || moving) { diceClick(); return true }
      if (reveal) { closeReveal.current?.(); online?.sendUi('closeCard', playingSeq.current ?? game.seq); return true }
    },
    roll: () => {
      if (!busy && mine && !owing && canRoll && !rollFaces && !moving) { void rollDice(); return true }
    },
    accept: () => {
      if (!canAnswerOffer) return
      void dispatch({ type: 'acceptTrade', player: game.trade!.to })
      return true
    },
    reject: () => {
      if (!canAnswerOffer) return
      void dispatch({ type: 'rejectTrade', player: game.trade!.to })
      return true
    },
    manage: () => {
      if (locked) return
      setManageOpen(true)
      return true
    },
    trade: () => {
      if (locked || game.trade) return
      setTradeOpen(true)
      return true
    },
    // Mismas condiciones que el botón "Terminar turno": tu turno, fase final, sin deuda, sin intercambio abierto ni animaciones
    endTurn: () => {
      if (locked || owing || game.trade || game.phase !== 'end' || rollFaces || moving || reveal || prop) return
      void dispatch({ type: 'endTurn', player: me.id })
      return true
    },
  })

  /** Consultar una propiedad haciendo clic clic en su casilla (en cualquier momento, también fuera de turno). */
  const inspect = (pos: number) => {
    if (reveal || prop?.mode === 'pay') return
    openProp(propInfo(pos, 'info', { cash: undefined }))
  }

  /** Tiempo agotado: se juega la acción que decide el motor (`timeoutAction`; el servidor hará lo mismo). */
  const autoStep = async () => {
    const act = timeoutAction(live.current.game)
    if (!act) return
    if (act.type === 'roll' || act.type === 'orderRoll') await live.current.rollDice()
    else await live.current.dispatch(act)
  }

  // Siempre las últimas versiones para el reloj (que corre fuera del ciclo de render)
  const live = useRef({ game, busy, dispatch, rollDice, autoStep, playResult })
  live.current = { game, busy, dispatch, rollDice, autoStep, playResult }

  // Online: lo que manda el servidor se anima de a uno, en orden
  useEffect(() => {
    if (!online) return
    const enqueue = (fn: () => Promise<void>) => {
      queue.current = queue.current.then(fn).catch((err) => console.error(err))
    }
    return online.subscribe((u) => {
      if (u.kind === 'clock') {
        if (u.clock?.turnMsLeft != null) turnMs.current = u.clock.turnMsLeft
        if (u.clock?.tradeMsLeft != null) tradeMs.current = u.clock.tradeMsLeft
        if (u.clock?.auctionMsLeft != null) auctionMs.current = u.clock.auctionMsLeft
      } else if (u.kind === 'error') {
        setError(u.error)
        if (spin.current) {
          diceSound.current?.stop(100)
          stopSpin()
        }
        if (playing.current === 0) setBusy(false)
      } else if (u.kind === 'ui') {
        // el gesto de otro jugador: se aplica a la animación que están viendo todos (o queda pendiente si todavía no empezó)
        if (playingSeq.current === u.seq) {
          if (u.ui === 'fast') {
            fast.current = true
            diceSound.current?.stop(150)
            moveSound.current?.stop(100)
          } else closeReveal.current?.()
        } else if (playingSeq.current === null || u.seq > playingSeq.current) pendingUi.current.push({ ui: u.ui, seq: u.seq })
      } else if (u.kind === 'update') {
        enqueue(() => live.current.playResult(u.state, u.events, currentPlayer(live.current.game).id, u.auto))
      } else {
        enqueue(async () => {
          setGame(u.state)
          setShown(Object.fromEntries(u.state.players.map((p) => [p.id, p.position])))
        })
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Reloj: corre durante todo el turno; en pausa mientras hay animaciones. Con una oferta abierta, corre el de quien la recibe.
  useEffect(() => {
    let last = performance.now()
    /** Corta la cuenta regresiva (se reinició el reloj, hay animación…). El último tick, el del 0, no se corta: sigue hasta el final. */
    const stopBeep = () => {
      const b = beep.current
      if (!b) return
      const pos = (performance.now() - b.t0) / 1000
      if (pos >= TIMEROUT_LAST_TICK_S) {
        if (pos > TIMEROUT_END_S) beep.current = null
        return
      }
      b.h.stop()
      beep.current = null
    }
    const iv = setInterval(() => {
      const now = performance.now()
      const dt = now - last
      last = now
      const { game: g, busy: b } = live.current
      if (g.phase === 'over' || (b && !online)) return stopBeep()
      const trade = !!g.trade
      const auction = !!g.auction
      // cada oferta reinicia el tiempo de la subasta (online, el servidor lo corrige con su reloj)
      const aKey = g.auction ? `${g.auction.tile}:${g.auction.bid}:${g.auction.leader ?? ''}` : ''
      if (aKey !== auctionKey.current) {
        auctionKey.current = aKey
        if (aKey) auctionMs.current = AUCTION_MS
      }
      const ref = auction ? auctionMs : trade ? tradeMs : turnMs
      ref.current = Math.max(0, ref.current - dt)
      setAuctionLeft(Math.ceil(auctionMs.current / 1000))
      setTimeLeft(Math.ceil(turnMs.current / 1000))
      setTradeLeft(Math.ceil(tradeMs.current / 1000))

      // Cuenta regresiva: si se interrumpió (animación, otra oferta) retoma desde el punto que corresponde
      const key = `${auction ? 'auction:' + aKey : trade ? 'trade' : 'turn'}:${g.current}:${g.trade?.to ?? ''}`
      const leadMs = TIMEROUT_LEAD_S * 1000
      if (ref.current > 0 && ref.current <= leadMs) {
        if (beep.current?.key !== key) {
          stopBeep()
          const startAt = (leadMs - ref.current) / 1000
          beep.current = { key, t0: performance.now() - startAt * 1000, h: play('timerout', { variant: 0, startAt }) }
        }
      } else if (beep.current && ref.current > leadMs) {
        stopBeep() // el reloj se reinició (acción del jugador, oferta resuelta…)
      }

      if (ref.current <= 0 && !firing.current && !online) {
        firing.current = true
        void live.current.autoStep().finally(() => {
          firing.current = false
        })
      }
    }, 100)
    return () => {
      clearInterval(iv)
      stopBeep()
    }
  }, [])

  const timerUrgent = timeLeft <= 10 && !busy && !game.trade && !game.auction
  const shownLog = logExpanded ? log : log.slice(-4)

  return (
    <BoardContext.Provider value={board}>
    <div className="game">
      <Board
        game={game}
        seats={seats}
        shown={shown}
        stepMs={stepMs}
        diceAction={diceAction}
        onDiceClick={diceClick}
        colors={colors}
        drawable={game.phase === 'card' && !busy && mine ? game.pendingCard?.deck ?? null : null}
        onDraw={() => void dispatch({ type: 'drawCard', player: me.id })}
        rollFaces={rollFaces}
        finalDice={finalDice}
        reveal={reveal}
        onCloseReveal={() => {
          closeReveal.current?.()
          if (mine) online?.sendUi('closeCard', playingSeq.current ?? game.seq) // los demás solo cierran su propia vista
        }}
        actions={
          mine && game.phase !== 'over' && !game.auction && !rollFaces && !moving && !reveal && !prop && !tradeFx ? (
            <div className="turn-bar" data-nosound>
              {game.phase === 'end' && !owing && (
                <button className="btn primary" disabled={locked || !!game.trade} title={game.trade ? 'Hay un intercambio abierto' : undefined} onClick={() => void dispatch({ type: 'endTurn', player: me.id })}>
                  Terminar turno {hk('endTurn')}
                </button>
              )}
              <div className="turn-bar-row">
                <button className="btn ghost" disabled={locked} onClick={() => setManageOpen(true)}>
                  🏗️ Gestionar {hk('manage')}
                </button>
                <button className="btn ghost" disabled={locked || !!game.trade} onClick={() => setTradeOpen(true)}>
                  🤝 Intercambiar {hk('trade')}
                </button>
              </div>
            </div>
          ) : null
        }
        onTileClick={inspect}
        overlay={
          tradeFx ? (
            <TradeResult kind={tradeFx.kind} from={tradeFx.from} to={tradeFx.to} />
          ) : game.auction && game.phase !== 'over' ? (
            <AuctionOverlay
              auction={game.auction}
              players={game.players}
              nameOf={nameOf}
              secondsLeft={auctionLeft}
              you={online ? online.you : null}
              busy={false}
              onBid={(player, amount) => void dispatch({ type: 'bid', player, amount }, true)}
              onPass={(player) => void dispatch({ type: 'passAuction', player }, true)}
            />
          ) : game.trade && game.phase !== 'over' ? (
            <TradeOverlay
              trade={game.trade}
              nameOf={nameOf}
              secondsLeft={tradeLeft}
              role={!online ? 'dev' : game.trade.to === online.you ? 'to' : game.trade.from === online.you ? 'from' : 'watch'}
              busy={busy}
              onAccept={() => void dispatch({ type: 'acceptTrade', player: game.trade!.to })}
              onReject={() => void dispatch({ type: 'rejectTrade', player: game.trade!.to })}
              onCancel={() => void dispatch({ type: 'cancelTrade', player: game.trade!.from })}
              onCounter={(game.trade.round ?? 0) < MAX_COUNTERS ? () => setCounterOpen(true) : undefined}
            />
          ) : turnBanner ? (
            <div className="tradefx" key={turnBanner.key} role="status" aria-live="polite">
              <div className="turn-banner" style={{ ['--pc' as string]: colors[turnBanner.id] }}>
                <small>Empieza el turno de</small>
                <strong>{nameOf(turnBanner.id)}</strong>
              </div>
            </div>
          ) : null
        }
        property={
          prop && {
            ...prop,
            onBuy: () => void dispatch({ type: 'buy', player: me.id }),
            onDecline: () => void dispatch({ type: 'decline', player: me.id }),
            onPay: () => payDone.current?.(),
            onClose: () => setProp(null),
          }
        }
      />

      <aside className="side">
        {online?.status === 'reconnecting' && <div className="net-banner">Reconectando con el servidor…</div>}
        <section className="panel-card">
          <h3>Jugadores</h3>
          <ul className="plist">
            {game.players.map((p, i) => {
              const seat = seats.find((x) => x.id === p.id) ?? seats[i]
              const props = Object.entries(game.owned).filter(([, o]) => o.owner === p.id)
              return (
                <li key={p.id} className={`${i === game.current && game.phase !== 'over' ? 'turn' : ''} ${p.bankrupt ? 'out' : ''}`}>
                  <span className="pdot" style={{ background: colors[p.id] }} />
                  <Avatar name={seat.name} src={seat.avatar} size={34} />
                  <span className="pname">
                                        {p.name}
                    {p.inJail && <em> · cárcel</em>}
                    {p.bankrupt && <em> · quebró</em>}
                    {online?.offline.includes(p.id) && !p.bankrupt && <em> · sin conexión</em>}
                  </span>
                  <span className="pcash">${p.cash}</span>
                  {floats
                    .filter((f) => f.player === p.id)
                    .map((f) => (
                      <span key={f.id} className={`mfloat ${f.amount > 0 ? 'gain' : 'loss'}`}>
                        {f.amount > 0 ? '+' : '-'}${Math.abs(f.amount)} 🪙
                      </span>
                    ))}
                  {props.length > 0 && (
                    <span className="pprops">
                      {props
                        .map(([pos]) => Number(pos))
                        .sort((x, y) => x - y)
                        .map((pos) => (
                          <span key={pos} className="pp">
                            <i className="pdotc" style={{ background: tileDot(pos) }} />
                            <span className="ppn" title={board[pos].name}>{board[pos].name}</span>
                          </span>
                        ))}
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
        </section>

        <section className="panel-card">
          {game.phase === 'over' ? (
            <>
              <h3>¡Ganó {nameOf(game.winner ?? '')}!</h3>
              <button className="btn primary" onClick={onExit}>
                Volver al menú
              </button>
            </>
          ) : (
            <>
              <div className="turn-header">
                <h3>Turno de {me.name}</h3>
                <span className={`timer${timerUrgent ? ' urgent' : ''}${game.trade ? ' paused' : ''}`} title={game.trade ? 'En pausa: responde la oferta' : 'Tiempo del turno'}>
                  {game.trade ? '⏸ ' : ''}
                  {fmt(timeLeft)}
                </span>
              </div>
              <p className="muted">
                {game.phase === 'order' ? 'Definiendo el orden de salida: tirá los dados' : `Estás en ${tile.name}`}
                {game.phase === 'roll' && game.rollAgain ? ' · sacó dobles, tira de nuevo' : ''}
              </p>

              {game.phase === 'order' && game.order && (
                <ul className="order-rolls">
                  {game.order.round > 1 && <li className="muted">Desempate (ronda {game.order.round})</li>}
                  {game.players
                    .filter((p) => game.order!.rolls[p.id] || game.order!.queue.includes(p.id))
                    .map((p) => {
                      const r = game.order!.rolls[p.id]
                      return (
                        <li key={p.id}>
                          {p.name}: {r ? `${r[0]} + ${r[1]} = ${r[0] + r[1]}` : p.id === me.id ? 'tirando…' : 'espera'}
                        </li>
                      )
                    })}
                </ul>
              )}

              {mine && owing && debt && (
                <div className="debt-box">
                  <strong>Tenés una deuda de ${debt.amount}</strong>
                  <span>
                    con {debt.to === 'bank' ? 'el banco' : nameOf(debt.to)}. Juntá plata vendiendo casas o hipotecando (se paga sola) o declarate en bancarrota.
                  </span>
                  <button className="btn primary" disabled={busy} onClick={() => setManageOpen(true)}>
                    🏗️ Gestionar para pagar
                  </button>
                </div>
              )}

              {mine && !owing && canRoll && (
                <div className="stack">
                  <button className="btn primary" disabled={locked} onClick={rollDice}>
                    Tirar dados{online ? '' : ` por ${me.name}`}
                  </button>
                  {me.inJail && (
                    <div className="row2">
                      <button className="btn ghost" disabled={locked} onClick={() => void dispatch({ type: 'payJailFine', player: me.id })}>
                        Pagar ${game.rules.jailFine}
                      </button>
                      <button className="btn ghost" disabled={locked || me.jailCards < 1} onClick={() => void dispatch({ type: 'useJailCard', player: me.id })}>
                        Usar carta
                      </button>
                    </div>
                  )}
                  {!online && <label className="check">
                    <input type="checkbox" checked={manual} onChange={(e) => setManual(e.target.checked)} /> Dados manuales
                  </label>}
                  {!online && manual && (
                    <div className="row2">
                      {[0, 1].map((i) => (
                        <input
                          key={i}
                          className="input"
                          type="number"
                          min={1}
                          max={6}
                          value={dice[i]}
                          onChange={(e) => setDice((d) => (i === 0 ? [Number(e.target.value), d[1]] : [d[0], Number(e.target.value)]))}
                          aria-label={`Dado ${i + 1}`}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}

              {mine && !owing && game.phase === 'buy' && !game.auction && isBuyable(tile) && (
                <div className="stack">
                  <button className="btn primary" disabled={locked || me.cash < priceOf(tile)} onClick={() => void dispatch({ type: 'buy', player: me.id })}>
                    Comprar {tile.name} (${priceOf(tile)})
                  </button>
                  <button className="btn ghost" disabled={locked} onClick={() => void dispatch({ type: 'decline', player: me.id })}>
                    Subastar
                  </button>
                </div>
              )}

              {mine && !owing && game.phase === 'card' && game.pendingCard && (
                <div className="stack">
                  <p className="card-label">{game.pendingCard.deck === 'chance' ? '❓ Suerte' : '📦 Arcas del discord'}</p>
                  <p className="muted">Hacé clic en el mazo del tablero (o en el botón) para sacar una carta.</p>
                  <button className="btn primary" disabled={locked} onClick={() => void dispatch({ type: 'drawCard', player: me.id })}>
                    Sacar carta
                  </button>
                </div>
              )}

              {!mine && <p className="muted">Esperando a {me.name}…</p>}

              {error && <p className="err">{error}</p>}

              <button
                className="link danger"
                disabled={locked}
                onClick={() => window.confirm(`¿${me.name} se declara en bancarrota?`) && void dispatch({ type: 'bankrupt', player: me.id })}
              >
                Declarar bancarrota
              </button>
            </>
          )}
        </section>

        {online?.sidebar}

        <section className="panel-card log-panel">
          <div className="log-header">
            <h3>Registro</h3>
            <button className="link log-toggle" onClick={() => setLogExpanded((v) => !v)}>
              {logExpanded ? 'Colapsar ▲' : `Ver todo (${log.length}) ▼`}
            </button>
          </div>
          <ol className={`log${logExpanded ? ' log-expanded' : ''}`} ref={logRef}>
            {shownLog.map((l, i) => (
              <li key={logExpanded ? i : log.length - shownLog.length + i}>{l}</li>
            ))}
          </ol>
        </section>

        <button className="link" onClick={onExit}>
          {online ? 'Salir de la partida' : 'Salir de la partida de prueba'}
        </button>
      </aside>

      {manageOpen && (
        <ManageModal
          game={game}
          playerId={me.id}
          playerName={me.name}
          disabled={busy}
          debt={debt ? { amount: debt.amount, to: debt.to === 'bank' ? 'el banco' : nameOf(debt.to) } : null}
          onAction={(a) => void dispatch(a)}
          onClose={() => setManageOpen(false)}
        />
      )}

      {endBanner && <EndBanner data={endBanner} onClose={() => setEndBanner(null)} />}

      {counterOpen && game.trade && (
        <TradeModal
          key={`${game.trade.from}-${game.trade.to}-${game.trade.round ?? 0}`}
          game={game}
          seats={seats}
          colors={colors}
          defaultFrom={game.trade.to}
          lockFrom
          counterOf={game.trade}
          onPropose={counter}
          onClose={() => setCounterOpen(false)}
        />
      )}

      {tradeOpen && (
        <TradeModal
          game={game}
          seats={seats}
          colors={colors}
          defaultFrom={me.id}
          lockFrom
          onPropose={propose}
          onClose={() => setTradeOpen(false)}
        />
      )}
    </div>
    </BoardContext.Provider>
  )
}
