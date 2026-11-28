import { rankingFromStats, sanitizeGames } from '../../src/engine'
import type { GameInfo } from '../../src/engine'
import type { Env } from './env'

const DEFAULT_STATS_URL = 'https://gaming-zone-api.gamingzone.workers.dev/api/members'
const TIMEOUT_MS = 3000
const CACHE_MS = 5 * 60_000

let cache: { at: number; games: GameInfo[] } | null = null

/** Resultado de la última consulta (para ver desde /api/ranking por qué se usa el ranking en vivo o el del build). */
export interface RankingStatus {
  source: 'live' | 'build'
  error: string | null
  at: number
  url: string
  top: { name: string; hours: number }[]
}
let last: RankingStatus | null = null

/**
 * Ranking actualizado de juegos (horas jugadas en el server) para armar el tablero de una sala nueva.
 * Si el worker de stats no responde, tarda o devuelve algo raro, devuelve undefined y la sala usa el ranking del build.
 * Se guarda en memoria 5 minutos para no consultarlo en cada sala (`fresh` se salta esa caché).
 */
export async function fetchGames(env: Env, fresh = false): Promise<GameInfo[] | undefined> {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.games
  const url = env.STATS_URL || DEFAULT_STATS_URL
  try {
    const init = { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json' } }
    // Con un service binding (STATS) se llama al otro worker directo, sin pasar por internet (evita el bloqueo entre workers.dev)
    const res = env.STATS ? await env.STATS.fetch(new Request(url, init)) : await fetch(url, init)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const ranked = rankingFromStats(await res.json())
    if (ranked.length < 5) throw new Error(`ranking inválido (${ranked.length} juegos)`)
    const games = sanitizeGames(ranked)
    cache = { at: Date.now(), games }
    last = { source: 'live', error: null, at: Date.now(), url, top: games.slice(0, 5).map((g) => ({ name: g.name, hours: g.hours })) }
    console.log(`ranking en vivo OK: #1 ${games[0].name}`)
    return games
  } catch (err) {
    console.warn('No se pudo traer el ranking, se usa el del build:', String(err))
    last = { source: 'build', error: String(err), at: Date.now(), url, top: [] }
    return undefined
  }
}

export const rankingStatus = (): RankingStatus | null => last
