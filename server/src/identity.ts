import type { Env } from './env'

/**
 * Quién es el dueño de un token.
 * - Sesión de Gaming Zone (token firmado por el worker, con un punto): se le pregunta al worker de stats por /auth/me
 *   (por el service binding STATS) y el id es el de Discord. Así una persona es la misma en cualquier navegador.
 * - Token de invitado (secreto al azar del navegador): el id sale de su hash, como antes.
 */
export const isSessionToken = (token: string): boolean => token.includes('.')

/** Largo máximo de un token (una sesión firmada es más larga que un secreto de invitado). */
export const TOKEN_MAX = 600
export const TOKEN_MIN = 16

const OK_TTL_MS = 5 * 60_000
const cache = new Map<string, { id: string; at: number }>()

export async function guestId(token: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return 'p' + [...new Uint8Array(buf).slice(0, 6)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** El id del dueño del token, o null si es una sesión inválida/vencida (o no se pudo comprobar). */
export async function resolveIdentity(env: Env, token: string): Promise<string | null> {
  if (token.length < TOKEN_MIN || token.length > TOKEN_MAX) return null
  if (!isSessionToken(token)) return guestId(token)

  const hit = cache.get(token)
  if (hit && Date.now() - hit.at < OK_TTL_MS) return hit.id
  try {
    const url = new URL(env.STATS_URL || 'https://gaming-zone-api.gamingzone.workers.dev/api/members')
    const req = new Request(`${url.origin}/auth/me`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(3000) })
    const res = env.STATS ? await env.STATS.fetch(req) : await fetch(req)
    if (!res.ok) return null
    const me = (await res.json()) as { id?: unknown }
    if (typeof me.id !== 'string' || !/^\d{5,25}$/.test(me.id)) return null
    if (cache.size > 500) cache.clear()
    cache.set(token, { id: me.id, at: Date.now() })
    return me.id
  } catch {
    return null
  }
}
