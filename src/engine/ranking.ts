import { DEFAULT_GAMES, STREET_COUNT } from './board'
import type { GameInfo } from './types'

/** Hosts desde los que se aceptan íconos de juegos (los que devuelve el worker de stats). */
const ICON_HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net'])

function cleanIcon(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 300) return null
  try {
    const u = new URL(v)
    return u.protocol === 'https:' && ICON_HOSTS.has(u.hostname) ? u.toString() : null
  } catch {
    return null
  }
}

/**
 * Ranking de juegos a partir de los datos del worker de stats. Acepta dos formatos:
 * - el público (`/api/members`): `members` es una lista y `games`/`ranchoGames` ya vienen en HORAS; los juegos que cuentan
 *   son los que tienen ícono (`gameIcons`).
 * - el interno del bot (`stats.json`): `members` es un objeto, los valores vienen en SEGUNDOS y los juegos son `gameApps`.
 * En los dos, horas = suma de `games` + `ranchoGames` de todos los miembros (igual que "Más jugados" de la página).
 */
export function rankingFromStats(stats: unknown): GameInfo[] {
  const st = stats as { members?: unknown; gameApps?: Record<string, unknown>; gameIcons?: Record<string, unknown> }
  if (!st || typeof st !== 'object') return []
  const hasApps = !!st.gameApps && typeof st.gameApps === 'object'
  const hasIcons = !!st.gameIcons && typeof st.gameIcons === 'object'
  if (!hasApps && !hasIcons) return []
  const unit = hasApps ? 3600 : 1 // segundos → horas, o ya en horas
  const members = Array.isArray(st.members) ? st.members : st.members && typeof st.members === 'object' ? Object.values(st.members) : []
  const total: Record<string, number> = {}
  for (const m of members as Record<string, Record<string, number>>[]) {
    for (const key of ['games', 'ranchoGames']) {
      for (const [game, v] of Object.entries(m?.[key] ?? {})) {
        if (typeof v === 'number' && Number.isFinite(v)) total[game] = (total[game] ?? 0) + v / unit
      }
    }
  }
  const names = hasApps ? Object.keys(st.gameApps!) : Object.keys(st.gameIcons!)
  return names
    .map((name) => ({
      name,
      hours: Math.round((total[name] ?? 0) * 10) / 10,
      icon: cleanIcon(st.gameIcons?.[name]),
    }))
    .sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name))
}

/**
 * Deja exactamente los 22 juegos que usa el tablero: valida nombres y horas, saca repetidos y, si faltan,
 * completa con el ranking de respaldo del build. Con basura o vacío devuelve el ranking de respaldo.
 */
export function sanitizeGames(input: unknown): GameInfo[] {
  const out: GameInfo[] = []
  const seen = new Set<string>()
  if (Array.isArray(input)) {
    for (const g of input) {
      const name = typeof g?.name === 'string' ? g.name.replace(/\s+/g, ' ').trim().slice(0, 60) : ''
      if (!name || seen.has(name)) continue
      seen.add(name)
      const hours = typeof g.hours === 'number' && Number.isFinite(g.hours) && g.hours >= 0 ? Math.min(g.hours, 1e6) : 0
      out.push({ name, hours, icon: cleanIcon(g.icon) })
    }
  }
  for (const d of DEFAULT_GAMES) {
    if (out.length >= STREET_COUNT) break
    if (!seen.has(d.name)) { seen.add(d.name); out.push(d) }
  }
  return out.slice(0, STREET_COUNT)
}
