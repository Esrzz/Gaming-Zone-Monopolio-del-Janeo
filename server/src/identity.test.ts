import { describe, expect, it, vi } from 'vitest'
import { guestId, isSessionToken, resolveIdentity } from './identity'
import type { Env } from './env'

const session = 'eyJzdWIiOiIxMjM0NTY3ODkwMTIzNDU2NzgifQ.firma-de-prueba-larga'
const envWith = (fetcher: (r: Request) => Promise<Response>) => ({ STATS: { fetch: fetcher } }) as unknown as Env

describe('identidad por token', () => {
  it('un token de invitado da el mismo id de siempre (hash) y no consulta al worker', async () => {
    const f = vi.fn()
    const guest = 'a'.repeat(20)
    expect(isSessionToken(guest)).toBe(false)
    expect(await resolveIdentity(envWith(f), guest)).toBe(await guestId(guest))
    expect(f).not.toHaveBeenCalled()
  })

  it('una sesión válida da el id de Discord (la misma en cualquier navegador)', async () => {
    const f = vi.fn(async (r: Request) => {
      expect(r.url).toBe('https://gaming-zone-api.gamingzone.workers.dev/auth/me')
      expect(r.headers.get('Authorization')).toBe(`Bearer ${session}`)
      return Response.json({ id: '123456789012345678', name: 'Ana' })
    })
    expect(await resolveIdentity(envWith(f), session)).toBe('123456789012345678')
    // la segunda vez sale de la caché
    expect(await resolveIdentity(envWith(f), session)).toBe('123456789012345678')
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('una sesión inválida, vencida o que no se puede comprobar no da identidad', async () => {
    expect(await resolveIdentity(envWith(async () => new Response('no', { status: 401 })), session + 'x')).toBeNull()
    expect(await resolveIdentity(envWith(async () => { throw new Error('red') }), session + 'y')).toBeNull()
    expect(await resolveIdentity(envWith(async () => Response.json({ id: 'p123' })), session + 'z')).toBeNull() // id raro
    expect(await resolveIdentity(envWith(async () => Response.json({})), 'corto')).toBeNull() // token demasiado corto
  })
})
