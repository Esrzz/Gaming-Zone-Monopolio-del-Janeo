import { useEffect } from 'react'
import Avatar from './Avatar'

export interface EndBannerData {
  kind: 'win' | 'lose'
  title: string
  sub: string
  /** Jugador que se muestra en el cartel (el ganador, o quien quebró) */
  name: string
  avatar?: string | null
  color?: string
  /** Si es true se queda hasta que lo cierren (fin de la partida); si no, se va solo */
  sticky: boolean
  key: number
}

const PIECES = 36

/** Cartel grande de victoria o derrota: ganaste / ganó otro / quebraste. */
export default function EndBanner({ data, onClose }: { data: EndBannerData; onClose: () => void }) {
  useEffect(() => {
    if (data.sticky) return
    const t = setTimeout(onClose, 4200)
    return () => clearTimeout(t)
  }, [data.key, data.sticky, onClose])

  return (
    <div className={`end-banner ${data.kind}`} role="alertdialog" aria-live="assertive" aria-label={data.title} onClick={onClose} style={{ ['--pc' as string]: data.color ?? undefined }}>
      {data.kind === 'win' && (
        <div className="confetti" aria-hidden="true">
          {Array.from({ length: PIECES }, (_, i) => (
            <i key={i} style={{ ['--x' as string]: `${(i * 97) % 100}%`, ['--d' as string]: `${(i % 9) * 0.25}s`, ['--r' as string]: `${(i * 53) % 360}deg`, ['--h' as string]: `${(i * 47) % 360}` }} />
          ))}
        </div>
      )}
      <div className="end-card" onClick={(e) => e.stopPropagation()}>
        <Avatar name={data.name} src={data.avatar} size={84} />
        <h2>{data.title}</h2>
        <p>{data.sub}</p>
        <button className="btn primary" onClick={onClose} autoFocus>
          Continuar
        </button>
      </div>
    </div>
  )
}
