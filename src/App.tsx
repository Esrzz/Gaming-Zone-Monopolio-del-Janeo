import { useEffect, useState } from 'react'
import avatars from './data/avatars.json'
import PasswordModal from './components/PasswordModal'
import AuroraBackground from './components/AuroraBackground'
import Avatar from './components/Avatar'
import DevGame from './components/DevGame'
import OnlineRoom from './components/OnlineRoom'
import Header from './components/Header'
import SettingsModal from './components/SettingsModal'
import type { Seat } from './components/Board'
import { isDevId } from './lib/dev'
import { lastRoom, requestRoomCode } from './lib/net'
import { checkSession, consumeLoginFragment, LOGIN_ERRORS, loginUrl, readToken, sessionFromToken, storeToken } from './lib/auth'
import { useMembers } from './lib/members'
import { pwHasPassword, pwLogin, pwStatus } from './lib/password'
import { findAvatar, NAME_MAX, suggest, validName } from './lib/profile'
import { play as playSfx } from './lib/sfx'
import { reloadProfileSettings } from './lib/settingsStore'
import { useAudio } from './lib/useAudio'

type Screen = 'name' | 'menu' | 'play' | 'join' | 'devgame' | 'online'

interface Profile {
  id: string | null
  name: string
  avatar: string | null
}

function buildSeats(profile: Profile, count: number): Seat[] {
  const self: Seat = { id: profile.id ?? 'dev', name: profile.name, avatar: profile.avatar }
  const others = avatars.filter((m) => m.id !== self.id).slice(0, count - 1)
  return [self, ...others]
}

export default function App() {
  const [screen, setScreen] = useState<Screen>('name')
  const [profile, setProfile] = useState<Profile | null>(null)
  const [draft, setDraft] = useState('')
  const [code, setCode] = useState('')
  const [devMode, setDevMode] = useState(false)
  const [devPlayers, setDevPlayers] = useState(3)
  const [seats, setSeats] = useState<Seat[]>([])
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [room, setRoom] = useState<{ code: string; create: boolean } | null>(null)
  const [onlineWide, setOnlineWide] = useState(false)
  const [hostError, setHostError] = useState<string | null>(null)
  const [hostBusy, setHostBusy] = useState(false)
  // Sesión con Discord (la maneja el Worker de Gaming Zone, igual que en Nonogram Zone); sin sesión se entra con el nombre
  const [token, setToken] = useState<string | null>(() => readToken())
  const [loginError, setLoginError] = useState<string | null>(null)
  const session = sessionFromToken(token)
  // Contraseña de perfil: se pide al entrar con solo el nombre de un perfil protegido; se crea tras el primer login con Discord
  const [pwStep, setPwStep] = useState(false)
  const [pw, setPw] = useState('')
  const [pwError, setPwError] = useState<string | null>(null)
  const [pwBusy, setPwBusy] = useState(false)
  const [pwModal, setPwModal] = useState<'create' | 'change' | null>(null)
  const { members } = useMembers()

  const { prefs, tracks, setMusicVolume, setSfxVolume, setTrack, startMusic } = useAudio()

  // Perfil: trae la configuración guardada en el servidor (si el perfil es nuevo queda la por defecto).
  // Con sesión es la de tu cuenta de Discord (la misma en cualquier navegador); sin sesión, la de este navegador.
  useEffect(() => {
    if (token === readToken()) void reloadProfileSettings()
  }, [token])

  // Al volver de Discord
  useEffect(() => {
    const r = consumeLoginFragment()
    if (!r) return
    if (r.token && sessionFromToken(r.token)) {
      storeToken(r.token)
      setToken(r.token)
    } else setLoginError(LOGIN_ERRORS[r.error ?? ''] ?? LOGIN_ERRORS.exchange)
  }, [])

  // Si el Worker dice que la sesión ya no vale, se cierra
  useEffect(() => {
    if (!token) return
    let off = false
    void checkSession(token).then((ok) => {
      if (!ok && !off) {
        storeToken(null)
        setToken(null)
        setProfile(null)
        setScreen('name')
        setLoginError('Tu sesión venció. Iniciá sesión de nuevo.')
      }
    })
    return () => {
      off = true
    }
  }, [token])

  // Con sesión, el perfil sale de Discord (el avatar llega cuando carga la lista de miembros) y se entra directo al menú
  useEffect(() => {
    if (!session) return
    const m = members.find((x) => x.id === session.id)
    const p = { id: session.id, name: m?.name ?? session.name, avatar: m?.avatar ?? null }
    setProfile((cur) => (cur && cur.id === p.id && cur.name === p.name && cur.avatar === p.avatar ? cur : p))
    setScreen((s) => (s === 'name' ? 'menu' : s))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id, session?.name, members])

  // Si la sesión no tiene contraseña todavía, hay que crearla (obligatorio)
  useEffect(() => {
    if (!token) return
    let off = false
    void pwHasPassword(token).then((set) => {
      if (!off && set === false) setPwModal('create')
    })
    return () => {
      off = true
    }
  }, [token])

  const logout = () => {
    storeToken(null)
    setToken(null)
    setProfile(null)
    setPwModal(null)
    setSettingsOpen(false)
    setDevMode(false)
    setDraft('')
    setRoom(null)
    setScreen('name')
  }

  // Sonido de clic en cualquier botón habilitado (los botones con sonido propio lo evitan con data-nosound)
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('button, a, [role="button"], input[type="checkbox"]')
      if (!el || (el as HTMLButtonElement).disabled || el.hasAttribute('data-nosound')) return
      playSfx('click')
    }
    document.addEventListener('click', onClick)
    return () => document.removeEventListener('click', onClick)
  }, [])

  const match = findAvatar(draft, members)
  const hints = match ? [] : suggest(draft, members)
  const canDev = isDevId(profile?.id)

  const confirmName = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!validName(draft) || pwBusy) return
    setPwBusy(true)
    setPwError(null)
    if (pwStep) {
      // Perfil protegido: nombre + contraseña → sesión del Worker
      const r = await pwLogin(draft.trim(), pw)
      setPwBusy(false)
      if (r.ok) {
        storeToken(r.token)
        setToken(r.token)
        setPw('')
        setPwStep(false)
        setDevMode(false)
        startMusic()
        return
      }
      setPwError(
        r.why === 'locked' ? 'Demasiados intentos. Probá de nuevo en 15 minutos.'
          : r.why === 'wrong' ? `Contraseña incorrecta${r.left !== undefined ? ` (${r.left} intento${r.left === 1 ? '' : 's'} más)` : ''}.`
          : 'No se pudo comprobar ahora. Probá de nuevo en un rato.',
      )
      return
    }
    const st = await pwStatus(draft.trim())
    setPwBusy(false)
    if (st?.protected) {
      setPwStep(true)
      return
    }
    const m = findAvatar(draft, members)
    setProfile({ id: m?.id ?? null, name: m?.name ?? draft.trim(), avatar: m?.avatar ?? null })
    setDevMode(false)
    // Arranca la música en la primera interacción del usuario
    startMusic()
    setScreen('menu')
  }

  const toggleDev = (on: boolean) => {
    setDevMode(on)
    if (!on && screen === 'devgame') setScreen('menu')
  }

  const hostRoom = async () => {
    setHostError(null)
    setHostBusy(true)
    try {
      const c = await requestRoomCode()
      setRoom({ code: c, create: true })
      setScreen('online')
    } catch (e) {
      setHostError(e instanceof Error ? e.message : 'No se pudo crear la sala')
    } finally {
      setHostBusy(false)
    }
  }

  const joinRoom = (c: string, create = false) => {
    setRoom({ code: c, create })
    setScreen('online')
  }

  const leaveOnline = () => {
    setRoom(null)
    setOnlineWide(false)
    setScreen('menu')
  }

  const startDevGame = () => {
    if (!profile) return
    setSeats(buildSeats(profile, devPlayers))
    setScreen('devgame')
  }

  return (
    <>
      <AuroraBackground />
      {profile && screen !== 'name' && (
        <Header
          name={profile.name}
          avatar={profile.avatar}
          canDev={canDev}
          devMode={devMode}
          onToggleDev={toggleDev}
          onSettings={() => setSettingsOpen(true)}
        />
      )}

      {pwModal && token && (
        <PasswordModal
          mode={pwModal}
          token={token}
          onDone={() => setPwModal(null)}
          onCancel={pwModal === 'create' ? logout : () => setPwModal(null)}
          onSessionLost={() => {
            logout()
            setLoginError('Tu sesión venció. Iniciá sesión de nuevo.')
          }}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          canChangePassword={!!token}
          onChangePassword={() => {
            setSettingsOpen(false)
            setPwModal('change')
          }}
          musicVolume={prefs.musicVolume}
          sfxVolume={prefs.sfxVolume}
          tracks={tracks}
          trackFile={prefs.trackFile}
          onMusicVolume={setMusicVolume}
          onSfxVolume={setSfxVolume}
          onTrack={setTrack}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      <main className={`stage ${screen === 'devgame' || (screen === 'online' && onlineWide) ? 'wide' : ''}`}>
        {screen !== 'devgame' && !(screen === 'online' && onlineWide) && (
          <header className="brandline">
            <span className="brand-top">Gaming Zone</span>
            <h1>Monopolio del janeo</h1>
          </header>
        )}

        {screen === 'name' && (
          <form className="card" onSubmit={(e) => void confirmName(e)}>
            <h2>¿Quién sos?</h2>
            <a className="btn primary discord" href={loginUrl()}>Iniciar sesión con Discord</a>
            {loginError && <p className="err" role="alert">{loginError}</p>}
            <div className="or"><span>o entrá como invitado</span></div>
            <p className="muted">Escribí tu nombre de Discord para traer tu avatar, o elegí un nombre nuevo.</p>
            <div className="name-row">
              <Avatar name={draft || '?'} src={match?.avatar} size={56} />
              <input
                className="input"
                value={draft}
                maxLength={NAME_MAX}
                autoFocus
                placeholder="Tu nombre de perfil"
                onChange={(e) => {
                  setDraft(e.target.value)
                  setPwStep(false)
                  setPwError(null)
                }}
                aria-label="Nombre de perfil"
              />
            </div>
            <p className="hint" aria-live="polite">
              {match ? `Perfil de Discord encontrado: ${match.name}` : ' '}
            </p>
            {hints.length > 0 && (
              <ul className="suggest">
                {hints.map((m) => (
                  <li key={m.id}>
                    <button type="button" onClick={() => setDraft(m.name)}>
                      <Avatar name={m.name} src={m.avatar} size={28} />
                      {m.name}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {pwStep && (
              <>
                <p className="muted">Ese perfil tiene contraseña. Escribila para entrar sin Discord.</p>
                <input
                  className="input"
                  type="password"
                  autoComplete="current-password"
                  autoFocus
                  placeholder="Contraseña"
                  value={pw}
                  onChange={(e) => setPw(e.target.value)}
                  aria-label="Contraseña del perfil"
                />
              </>
            )}
            {pwError && <p className="err" role="alert">{pwError}</p>}
            <button className="btn primary" type="submit" disabled={!validName(draft) || pwBusy || (pwStep && !pw)}>
              {pwBusy ? 'Comprobando…' : 'Entrar'}
            </button>
          </form>
        )}

        {profile && screen !== 'name' && screen !== 'devgame' && screen !== 'online' && (
          <div className="card">
            {screen === 'menu' && (
              <div className="stack">
                <button className="btn primary" onClick={() => setScreen('play')}>
                  Jugar
                </button>
                {lastRoom.get() && (
                  <button className="btn ghost" onClick={() => joinRoom(lastRoom.get()!)}>
                    Volver a la sala {lastRoom.get()}
                  </button>
                )}
                <button className="btn ghost" onClick={() => setSettingsOpen(true)}>
                  Configuraciones
                </button>
                <button className="link" onClick={session ? logout : () => setScreen('name')}>
                  {session ? 'Cerrar sesión' : 'Cambiar de perfil'}
                </button>

                {canDev && devMode && (
                  <div className="devbox">
                    <h3>Modo developer</h3>
                    <p className="muted">Partida local donde vos tirás los dados de todos los turnos.</p>
                    <label className="check">
                      Jugadores
                      <select className="input sm" value={devPlayers} onChange={(e) => setDevPlayers(Number(e.target.value))}>
                        {[2, 3, 4, 5, 6].map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button className="btn primary" onClick={startDevGame}>
                      Iniciar partida de prueba
                    </button>
                  </div>
                )}
              </div>
            )}

            {screen === 'play' && (
              <div className="stack">
                {hostError && <p className="err">{hostError}</p>}
                <button className="btn primary" disabled={hostBusy} onClick={() => void hostRoom()}>
                  {hostBusy ? 'Creando sala…' : 'Hostear partida'}
                </button>
                <button className="btn ghost" onClick={() => setScreen('join')}>
                  Unirse con código
                </button>
                <button className="link" onClick={() => setScreen('menu')}>
                  Volver
                </button>
              </div>
            )}

            {screen === 'join' && (
              <div className="stack">
                <input
                  className="input code"
                  value={code}
                  maxLength={6}
                  autoFocus
                  placeholder="CÓDIGO"
                  onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                  aria-label="Código de sala"
                />
                <button className="btn primary" disabled={code.length < 4} onClick={() => joinRoom(code)}>
                  Unirse
                </button>
                <button className="link" onClick={() => setScreen('play')}>
                  Volver
                </button>
              </div>
            )}
          </div>
        )}

        {screen === 'online' && profile && room && (
          <OnlineRoom
            code={room.code}
            create={room.create}
            name={profile.name}
            avatar={profile.avatar}
            onExit={leaveOnline}
            onSettings={() => setSettingsOpen(true)}
            onLayout={setOnlineWide}
          />
        )}

        {screen === 'devgame' && (
          <DevGame
            seats={seats}
            onExit={() => setScreen('menu')}
            onSettings={() => setSettingsOpen(true)}
          />
        )}
      </main>
    </>
  )
}
