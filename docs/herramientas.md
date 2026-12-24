# Herramientas de desarrollo

## Pruebas

```bash
node juegos.test.js        # juega los 80 (o: node juegos.test.js snake pong)
node game-utils.test.js    # el toolkit
node sw.test.js            # el service worker
```

Lo único del repo que se puede comprobar sin navegador.

**`juegos.test.js` es la que hay que pasar después de tocar cualquier juego.** Juega
cien segundos de cada uno con un DOM y un reloj de mentira y una semilla fija,
llega al final de la partida cuando puede, pulsa «Jugar de nuevo» y comprueba que
la pausa lo para todo. Busca lo que cargar la página no enseña: una función o una
variable que se llama y no existe. Tarda unos veinte segundos y salió de encontrar,
a la vez, spaceinvaders y whackamole sin final de partida → [Trampas](./trampas.md).

`game-utils.test.js` cubre las piezas de
`game-utils.js` que tocan el DOM (`GU.controls`, `GU.hud`) cargándolas en un `vm`
con un doble de DOM escrito a mano — sin dependencias ni runner, porque este
proyecto no tiene build y no va a tenerlo. Sale con código 1 si algo falla.

No sustituye a mirar el juego: nada de esto detecta que un canvas no se pinte
(→ [Trampas](./trampas.md)).

## Lighthouse

```bash
export CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
pnpm dlx lighthouse http://localhost:8899/index.html --quiet \
  --chrome-flags="--headless --disable-gpu --no-sandbox" \
  --output=json --output-path=/tmp/lh.json \
  --only-categories=performance,accessibility,best-practices,seo
```

`pnpm dlx`, nunca `npx` — es la regla del entorno, y aquí además no queremos la
herramienta instalada: se usa un rato y se tira.

Estado a día de hoy: el catálogo saca **96 / 100 / 100 / 100** y los veinte
juegos auditados, **100 en accesibilidad**.

Lo que encontró y que no se veía de otra forma:

- **Un salto de diseño de 0,254** en el catálogo, casi todo culpa mía: el botón
  de «guardar sin conexión» nacía con `hidden` —que no ocupa sitio— y al
  mostrarlo empujaba el catálogo entero; y la barra de búsqueda y filtros se
  creaba desde `main.js` e insertaba antes de `<main>`, con el mismo efecto.
  Arreglado reservando el hueco de los dos: 0,254 → **0,076**, y la nota de
  rendimiento de 84 a 96.
- **Un `<span>` con `aria-label`** en la barra de navegación (la flecha apagada
  del primer y del último juego). Un elemento genérico sin rol no admite
  `aria-label`; y como esa flecha no lleva a ningún sitio, lo correcto es
  `aria-hidden`.
- **Contraste insuficiente en wordle**: los colores de siempre daban 3,81 el
  gris, 3,97 el verde y 2,63 el amarillo, contra el 4,5:1 que pide WCAG AA.

Lo que Lighthouse dice y aquí NO se sigue: minificar CSS y JavaScript. Este
proyecto se lee tal cual desde el navegador y no tiene build; minificar sería
cambiar eso por 80 KB.

## Probar en Safari sin tener Safari delante

Tres piezas del proyecto existen **sólo** por WebKit —el polyfill de
`ctx.roundRect` para Safari < 16.4, el desbloqueo del `AudioContext` con el primer
gesto y `GameStore` degradando cuando el almacenamiento está bloqueado— y ninguna
se había ejecutado nunca ahí. `safaridriver` existe en macOS pero pide activar a
mano «Permitir automatización remota» en los ajustes de Safari, así que para una
pasada automática se usa el WebKit de Playwright, **fuera del repositorio** (este
proyecto no tiene dependencias y no va a tenerlas):

```bash
mkdir -p /tmp/wk && cd /tmp/wk && pnpm add playwright-webkit
node node_modules/.pnpm/playwright-core@*/node_modules/playwright-core/cli.js install webkit
```

pnpm bloquea el script de postinstalación, así que el binario **no se baja solo**:
hay que llamar al CLI de `playwright-core` a mano, como arriba.

Lo que hay que forzar, porque en un WebKit moderno no salta solo:

| Pieza | Cómo se provoca |
|-------|-----------------|
| Polyfill de `roundRect` | `delete CanvasRenderingContext2D.prototype.roundRect` en un `addInitScript` |
| Prefijo `webkitAudioContext` | `delete window.AudioContext` dejando sólo el prefijado |
| Sin Web Audio | borrar los dos: el juego tiene que sonar mudo, no romperse |
| `GameStore` bloqueado | redefinir `window.localStorage` con un getter que **lance** — es lo que hace Safari de verdad, no devolver `null` |

Resultado de la pasada: los 80 juegos cargan sin un error en escritorio y en un
contexto iPhone 13, sin scroll lateral y sin canvas saliéndose; el polyfill
dibuja las esquinas; el contexto de audio no se crea hasta el primer gesto y
entonces queda en `running`; y con el almacenamiento bloqueado `GameStore`
guarda en memoria sin que muera `main.js`.

**Ojo con `context.setOffline(true)` en el WebKit de Playwright**: devuelve
«WebKit encountered an internal error» en la navegación aunque la página cargue
de verdad. Para probar sin conexión, apaga el servidor
(`lsof -ti tcp:8899 | xargs kill -9`), que además es la prueba honesta.

## Ver los juegos sin extensión de navegador

Lo único que detecta que un canvas no pinta es mirarlo, y para eso no hace falta
nada instalado: Chrome captura en headless.

```bash
python3 -m http.server 8899 &
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
"$CHROME" --headless --disable-gpu --hide-scrollbars \
  --virtual-time-budget=4000 --window-size=900,900 \
  --screenshot=tron.png \
  "http://localhost:8899/_harness.html?game=tron&w=900&h=900&keys=ArrowRight,ArrowUp"
```

`_harness.html` es lo que hace que la captura sea de una partida y no de la
pantalla de reposo: mete el juego en un iframe, pulsa Iniciar y luego inyecta las
teclas (`keys=`) y los clics en coordenadas de canvas (`clicks=200x300;150x400`)
que le pidas.

El iframe tiene que ser **ancho y visible**. Uno estrecho mete a `MobileLayout`
en su rama de móvil y uno fuera de pantalla hace que Chrome estrangule su `rAF`,
con lo que el juego no avanza ni un frame y la captura miente.
→ [Trampas](./trampas.md)

**Si `--screenshot` se queda colgado** —pasa con el Chrome actual: el registro
del service worker y los bucles de `rAF` no dejan agotarse el presupuesto de
tiempo virtual—, Playwright contra el Chrome instalado sí funciona, fuera del
repositorio y bloqueando el worker:

```js
// pnpm add playwright-core   (en una carpeta temporal, nunca en el repo)
const b = await chromium.launch({ channel: 'chrome' });
const ctx = await b.newContext({ serviceWorkers: 'block',
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    userAgent: '... iPhone ...' });   // el UA es lo que activa la rama de móvil
```

Así se barrieron los 80 en escritorio y en iPhone, con `pageerror` escuchado y
tocando de verdad el botón de inicio (`page.touchscreen.tap`). Lo que encontró
—el error de asteroids al destruir un asteroide, 38 juegos sin forma de empezar
en móvil, el Iniciar de 2048 que no respondía al dedo— no lo veía ningún
barrido que sólo cargara la página.

Para sondear valores en vez de mirar, `--dump-dom` sobre una página que escriba
lo que quieras en un `<pre>` sirve: así se localizó que el fondo de asteroids
salía en (145,152,173) cuando debía ser (13,27,75).

## Developer tools

### Skills (slash commands)
Located in `.claude/commands/`:

- `/validate-game [name]` — checks all quality criteria (sound, graphics, mobile, touch, code) for one or all games
- `/add-sounds [name]` — guides adding `GameAudio` calls to a specific game

### Subagents
Located in `.claude/agents/`:

- `game-validator` — validates a game against the full quality checklist
- `sound-auditor` — audits `GameAudio` coverage across all games
- `mobile-auditor` — audits mobile layout, canvas scaling, and touch handling

### Hooks
`.claude/settings.json` runs a code quality check after every `Edit`/`Write` on a `main.js` file. It warns about:
- `ctx.shadowBlur` inside a loop
- Emoji inside `ctx.fillText()`
- `setInterval` used as game loop without `requestAnimationFrame`
- `Math.random()` called inside a render function
- Missing `GameAudio` integration

## AI patterns used

- **Tic-tac-toe**: full minimax (no depth limit, 3×3 board is always tractable)
- **Connect Four**: minimax with alpha-beta pruning, depth 5; scoring by 4-cell windows in all directions, center column preference
- Both AIs respond after a short delay (300ms) for better UX
