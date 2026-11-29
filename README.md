# Gaming Zone: Monopolio del janeo

Juego tipo Monopoly online para la comunidad de Gaming Zone. Estética tomada de
[Esrzz/gaming-zone](https://github.com/Esrzz/gaming-zone).

## Estado actual

- Pantalla inicial: nombre de perfil, con avatar automático si coincide con un miembro del server
  (`src/data/avatars.json`, comparación sin mayúsculas, acentos ni símbolos).
- Menú: Jugar (Hostear / Unirse con código) y Configuraciones. Hostear y unirse todavía son maquetas.
- Modo developer (solo perfiles Criatura y Misunder): interruptor en el header y, en el menú, "Iniciar partida de
  prueba": partida local de 2 a 6 jugadores donde el dev tira los dados de todos los turnos (con opción de dados manuales).
  Usa el motor real y un tablero provisorio (`src/components/Board.tsx`).
- Casillas: las 22 calles son los juegos más jugados del server (más horas = más cara). Las 4 plataformas son
  YouTube, Spotify, Twitch y Steam; los 2 servicios son Mute y Deafen. Los íconos de plataformas y servicios
  son genéricos: se reemplazan por los oficiales en `public/icons/` (mismo nombre de archivo).
- Para actualizar el ranking de horas: `node scripts/ranking.mjs ruta/al/stats.json` o con la URL del worker
  (`node scripts/ranking.mjs https://<worker>/api/members`). Escribe `src/data/ranking.json`.

## Comandos

```
npm install
npm run dev      # http://localhost:5173
npm test         # tests del motor y de utilidades
npm run build
```

## Plan

1. Motor de reglas en `src/engine/` (hecho: turnos, compra, alquiler, impuestos, cárcel, bancarrota; falta: casas, hipotecas, subasta, cartas) (TypeScript puro, con tests): tablero, turnos, compra, alquiler,
   cartas, cárcel, hipotecas, casas y hoteles, bancarrota, reglas configurables.
2. Comercio entre jugadores.
3. Salas online (Cloudflare Durable Objects + WebSockets) con código de sala.
4. Tablero con fichas animadas y chat.
5. Login con Discord, historial, medallas y récords (al final).

## Despliegue

Cloudflare Pages (front) y Workers/Durable Objects (salas).

## Intercambios

Cualquier jugador puede proponer un intercambio en cualquier momento (aunque no sea su turno) con otro jugador vivo.
Hay una sola oferta abierta a la vez. Cada lado puede dar plata, propiedades y cartas de salida.

- Solo acepta o rechaza quien recibe la oferta; solo cancela quien la hizo. Al aceptar se vuelve a validar todo.
- No se intercambian propiedades de un grupo de color que tenga casas u hoteles (hay que venderlos antes).
- Quien recibe una propiedad hipotecada paga el 10% del valor de la hipoteca al banco (sigue hipotecada).
- Si un jugador quiebra, se cancela su oferta abierta.
- Código: `src/engine/trade.ts` (reglas) y `src/components/TradeModal.tsx` (interfaz).

## Cartas

Al caer en Suerte o Arcas del discord hay que hacer clic en el mazo del tablero: la carta sale, se da vuelta y muestra
su texto (se cierra con un clic o a los 4,5 s) y recién ahí se aplica el efecto.

## Audio

- **Música**: cualquier `.mp3/.ogg/.wav/.m4a` en `public/audio/Music/` aparece sola en Configuraciones → Audio.
- **Efectos**: una carpeta por efecto en `public/audio/Efectos/<Nombre>/`; si hay varias variantes se elige una al azar.
  Nombres usados: `Cardbought`, `Dados`, `Jail`, `Lose`, `Slice`, `Victory`, `cardtaken`, `click`, `moneycollected`, `moneypaid`, `neg`, `timerout`.
- La lista se genera con el plugin `vite-plugins/audioManifest.ts` (`/audio/manifest.json`), sin tocar código.
- Los dados giran con números al azar hasta que termina el sonido `Dados`; `timerout` arranca cuando faltan tantos segundos como dura el audio (termina junto con el turno) y se corta si el turno acaba antes.

## Turno, tarjetas de propiedad y descripciones

- **Timer**: un único reloj por turno (240 s, `VITE_TURN_SECONDS`) que corre durante todo el turno, no solo antes de tirar. Al agotarse se juega solo lo que falte (tirar, no comprar, sacar carta, terminar turno).
- **Intercambios**: solo se pueden proponer en tu turno (antes o después de tirar). Al proponer, el reloj del turno queda en pausa y corre el de quien recibe la oferta (60 s, `VITE_TRADE_SECONDS`); si se agota, se rechaza.
- **Tarjeta de propiedad**: al caer en una propiedad sale de la casilla con su info; libre → Comprar / No comprar, ajena → Pagar. Cualquier casilla comprable se puede consultar con un clic, también fuera de turno.
- **Descripciones**: en `src/engine/board.ts`, cada elemento de `STREET_SLOTS` acepta `description: '...'` (y `platform(nombre, icono, descripcion)` / `utility(...)`); la tarjeta la muestra.
- **Mazos**: se barajan al crear la partida (el orden queda guardado en el estado, así que el motor sigue siendo determinista). `createGame(jugadores, reglas, random)` acepta un `random` propio para que el servidor decida el orden.

## Gestionar propiedades y dados

- **Gestionar** (en tu turno, antes o después de tirar): construir casas/hotel, venderlas (a la mitad) e hipotecar (el banco paga la mitad del precio; levantar la hipoteca cuesta el valor + 10%). Reglas del Monopoly original: hace falta el barrio completo sin hipotecas, se construye y vende parejo, y hay 32 casas y 12 hoteles (`housesTotal` / `hotelsTotal` en las reglas). Para hipotecar hay que vender antes las casas del barrio.
- Casas, hoteles e hipotecas se ven en el tablero. Una propiedad con casas no se puede intercambiar.
- **Dados**: tienen puntos; un clic los tira (en tu turno) y un clic durante la animación la acelera. El movimiento de la ficha es más lento y el sonido `Slice` se ajusta a su duración.

## Plata insuficiente (deudas)

Si un pago no se llega a cubrir con efectivo pero **sí** vendiendo casas e hipotecando (`liquidValue`), no hay bancarrota:
se crea una deuda (`state.debts`, evento `debt`) y se bloquea tirar, comprar, terminar turno, etc. (`BLOCKED_BY_DEBT`)
hasta juntar la plata. Gestionar se abre solo; apenas alcanza, la deuda se paga sola (`settleDebts`). También se puede
declarar bancarrota (los bienes van al acreedor). Si ni liquidando todo alcanza, la bancarrota es inmediata.

## Mazos

Cada mazo es `{draw, discard}` de ids de carta, mezclado con el azar del motor. La carta sale de `draw` al caer, va a
`discard` tras aplicarse (salvo "Salí de la cárcel gratis", que la guarda el jugador y vuelve al descarte al usarla o
si quiebra). Cuando `draw` se vacía, se rebaraja el descarte.

## Preparación multijugador (lógica lista, servidor pendiente)

- **Azar del motor**: `state.rng` (mulberry32). `createGame(players, rules, seed|fn)`. `roll` sin `dice` tira el motor.
  El servidor debe llamar `applyAction(state, action, { clientDice: false })` para rechazar dados del cliente.
- `isServerOnly(action)` (`abandon`), `toPublicState(state)` (oculta orden de mazos y rng), `timeoutAction(state)`
  (acción automática al vencer el reloj), `sanitizeRules`, `state.seq` (contador de acciones, útil para sincronizar).
- `src/engine/lobby.ts`: salas, host, listos, reglas, inicio, `dispatch` con validaciones, desconexión con gracia de
  2 min (`expiredMembers` → `abandon`), `publicRoom`.
- `src/engine/protocol.ts`: mensajes cliente/servidor, `parseClientMessage`, `sanitizeChat`, `PROTOCOL_VERSION`.
- Cliente online hecho: ver la sección "Cliente online".

## Servidor (Cloudflare Worker + Durable Objects)

Carpeta `server/`. Un Durable Object por sala (`GameRoom`, el nombre es el código) usa `lobby.ts`, `protocol.ts` y
`clock.ts`; guarda la sala en su almacenamiento (sobrevive a reinicios) y usa alarmas para: tiempo agotado
(`timeoutAction`, encadenado hasta pasar el turno), desconectados (2 min en partida, 30 s en lobby → `abandon`) y
borrar salas terminadas/abandonadas.

- `POST /api/rooms` → `{ code }` (código libre). El host se conecta con `wss://…/ws/CODIGO?token=T&create=1`; el resto
  sin `create`. Después el primer mensaje es `{ t: 'join', code, name, avatar? }` (ver `protocol.ts`).
- `token`: secreto de 16+ caracteres que genera el cliente y guarda en `localStorage`. El id público del jugador es un
  hash del token, así nadie se hace pasar por otro. Con el mismo token se reconecta.
- El servidor tira los dados (rechaza `dice` del cliente), valida que cada acción sea del jugador, limita mensajes
  (25 cada 2 s, chat 1 cada 0,4 s) y filtra avatares a `cdn.discordapp.com`, `media.discordapp.net` y el Worker de stats.
- Cada `room`/`update` trae `clock: { turnMsLeft, tradeMsLeft }` (milisegundos que quedan).
- Config en `server/wrangler.toml`: `TURN_SECONDS` (240), `TRADE_SECONDS` (60), `ALLOWED_ORIGINS` (orígenes de la web).

Comandos: `npm run server:dev` (local, puerto 8787), `npm run server:smoke` (2 clientes juegan por WebSocket),
`npm run server:typecheck`, `npm run server:deploy`. Prueba del reloj: `wrangler dev … --var TURN_SECONDS:3` y
`node server/scripts/smoke-timeout.mjs`.

## Cliente online

- `src/lib/net.ts`: `RoomClient` (WebSocket con reconexión automática, ping, token en `localStorage`), `requestRoomCode`,
  `SERVER_URL` (por defecto el Worker deployado; para probar contra `wrangler dev`: `VITE_SERVER_URL=http://localhost:8787 npm run dev`).
- `src/components/OnlineRoom.tsx`: lobby (código, listos, reglas del host, chat) y, al empezar, la partida.
- La pantalla de juego (`DevGame.tsx`) sirve para las dos cosas: con la prop `online` (`src/lib/onlineLink.ts`) no usa el motor
  local, solo manda acciones y anima en orden lo que llega del servidor (dados, fichas, cartas, alquileres, plata, sonidos);
  los relojes salen del servidor (`clock`). Solo podés actuar en tu turno; el intercambio lo responde quien lo recibe.
- Recargar la página: en el menú aparece "Volver a la sala XXXXX" (mismo token = misma identidad, 2 min de gracia).
- Gestos compartidos: acelerar la animación (clic en los dados) o cerrar la carta se replican en todas las pantallas con
  `{ t: 'ui', kind, seq }` (el servidor solo los reenvía; `seq` = resultado que se está animando, para que no caigan en otra animación).
- Tirada automática (tiempo agotado): el `update` trae `auto: true`; los clientes no levantan carta ni muestran alquiler,
  y el registro dice "sacó X y Y (tirada automática)".
- Oferta de intercambio: panel en el centro del tablero para todos; solo quien la recibe acepta/rechaza y solo quien la hizo la retira.
- El host fija la duración del turno (`rules.turnSeconds`, 15–1800 s) en el lobby; `TURN_SECONDS` de `server/wrangler.toml` es solo el valor inicial.
  El host también puede marcarse como "no listo". Al resolverse una oferta aparece una animación (verde aceptada / roja rechazada / gris retirada).

## Estética

- Fondo del tablero: `src/assets/board-art-tr.webp` (arriba a la derecha) y `board-art-bl.webp` (abajo a la izquierda), fundidas con `mix-blend-mode: screen`
  y una máscara radial para que se vean como una sola textura (`.board-art` en `styles.css`). Para cambiarlas, reemplazá los archivos.
- Títulos: fuente Bungee (`@fontsource/bungee`, local, sin depender de Google). Se cambia con la variable `--title` de `styles.css`.

### Vista 3D (opcional)
Configuración › Video › "Vista 3D": inclina el tablero con CSS (`perspective` + `rotateX(36deg)`) y las fichas se contra-rotan para verse paradas. Por defecto está desactivada, es una preferencia local (`gz-view3d` en localStorage) y se desactiva sola en pantallas angostas (≤900px) o táctiles. Lógica en `src/lib/view3d.ts`; los overlays (trueque, cartas, ficha de propiedad) quedan fuera del plano inclinado.

### Ranking de juegos en vivo
Al crear una sala, el servidor le pide `/api/members` al worker de stats (`STATS_URL` en `server/wrangler.toml`), calcula las horas por juego (`rankingFromStats`) y guarda los 22 primeros en la sala (`Room.games` → `GameState.games`). Todos los jugadores ven el mismo tablero, y el #1 va a la calle más cara. Si el worker no responde en 3 s o devuelve algo raro, se usa el `src/data/ranking.json` del build (se regenera con `scripts/ranking.mjs`). El resultado se guarda 5 minutos en memoria. Las reglas (grupos, precios, alquileres) no dependen de qué juegos haya: solo cambian nombres e íconos (`boardOf(game)`; en la UI, `useBoard()`).

### Configuración del perfil
Todas las opciones (audio, 3D, tamaño de interfaz, atajos) viven en un solo objeto (`src/engine/settings.ts`: valores por defecto + `sanitizeSettings`). El cliente las guarda en `localStorage` y en el servidor: `GET/PUT /api/settings` con `Authorization: Bearer <token del jugador>`, guardado en el Durable Object `ProfileStore` (uno por jugador, identificado por el hash del token, igual que en las salas). Al abrir la página se pide el perfil: si existe, reemplaza lo local; si es nuevo, queda la configuración por defecto (o la que ya había en ese navegador) y se crea. **Ojo:** el perfil se identifica por el token de ese navegador, no por el nombre; en otro navegador o dispositivo empieza de cero. El tamaño de interfaz usa `zoom` + las variables `--vw`/`--vh` (en el CSS no se usa `vw`/`vh`). Atajos: `src/lib/useHotkeys.ts`; se ignoran al escribir y con ventanas abiertas.

### Orden de salida por dados
Al empezar una partida online todos tiran los dados en el orden en que entraron al lobby (fase `order`, 20 s por tirada; si se acaba el tiempo tira el servidor). El que saca más va primero; los empates vuelven a tirar entre sí hasta desempatar. Si alguien se va o quiebra durante la tirada, sale del sorteo. La partida de prueba offline no usa esta fase.

### Subasta
Si el jugador de turno no compra la propiedad en la que cayó (o se le acaba el tiempo), se abre una subasta en el centro del tablero: cualquiera puede ofrecer más (solo cuenta la plata en mano) o retirarse. Quien no llega a superar la oferta se retira solo. Cada oferta reinicia 20 s; al vencer, gana la oferta más alta (si nadie ofreció, la propiedad queda libre). Durante la subasta no se puede hacer nada más. Es la acción `closeAuction` (reservada al servidor) la que la cierra por tiempo.

## Cuenta (inicio de sesión de Gaming Zone)

El inicio de sesión es el mismo que el de Nonogram Zone y lo maneja el Worker de Gaming Zone (`VITE_API_URL`, por defecto
`gaming-zone-api`):

- **Iniciar sesión con Discord**: vuelve a la página con la sesión en el fragmento (`#gz_login=…`). La primera vez se crea una
  contraseña del perfil (obligatoria).
- **Con el nombre**: si el perfil tiene contraseña se pide; si no tiene (perfil que nunca entró con Discord), se entra libre
  como invitado.
- **Desde Gaming Zone**: el desplegable del perfil tiene un acceso directo que trae la sesión puesta.
- La sesión es la identidad en el servidor del juego: `server/src/identity.ts` se la pregunta al Worker de stats (`/auth/me`, por
  el service binding `STATS`). Con sesión, el id de jugador y la **configuración del perfil** son los de tu cuenta de Discord, así
  que las tenés en cualquier navegador. Sin sesión (invitado), siguen atadas a un secreto guardado en este navegador.
- El Worker de Gaming Zone tiene que tener este sitio en `EXTRA_SITES` (para volver del login y para CORS).
