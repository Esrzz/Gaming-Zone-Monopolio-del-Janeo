// Genera src/data/ranking.json con los juegos del server ordenados por horas jugadas.
// Uso:
//   node scripts/ranking.mjs ruta/al/stats.json
//   node scripts/ranking.mjs https://<tu-worker>/api/members
// Horas por juego = suma de `games` + `ranchoGames` de todos los miembros.
import { readFile, writeFile } from 'node:fs/promises'

const [src, out = 'src/data/ranking.json'] = process.argv.slice(2)
if (!src) {
  console.error('Falta el origen: una ruta a stats.json o la URL del worker')
  process.exit(1)
}

const raw = /^https?:\/\//.test(src) ? await (await fetch(src)).text() : await readFile(src, 'utf8')
const stats = JSON.parse(raw)

// Acepta el formato público del worker (/api/members: miembros en lista, horas, juegos con ícono)
// y el interno del bot (stats.json: miembros en objeto, segundos, gameApps).
const hasApps = !!stats.gameApps
const unit = hasApps ? 3600 : 1
const members = Array.isArray(stats.members) ? stats.members : Object.values(stats.members ?? {})
const total = {}
for (const m of members) {
  for (const key of ['games', 'ranchoGames']) {
    for (const [game, v] of Object.entries(m[key] ?? {})) total[game] = (total[game] ?? 0) + v / unit
  }
}

// Solo juegos con ícono
const ranking = Object.keys(hasApps ? stats.gameApps : stats.gameIcons ?? {})
  .map((name) => ({
    name,
    hours: Math.round((total[name] ?? 0) * 10) / 10,
    icon: stats.gameIcons?.[name] ?? null,
  }))
  .sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name))

await writeFile(out, JSON.stringify(ranking, null, 2) + '\n')
console.log(`${ranking.length} juegos -> ${out}`)
ranking.slice(0, 5).forEach((g, i) => console.log(`${i + 1}. ${g.name} (${g.hours} h)`))
