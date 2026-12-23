# Móvil y navegación

## Mobile support pattern

The whole pattern lives in **`mobile-layout.js`**. A game declares only what differs:

```html
<script src="../mobile-layout.js"></script>
<script>
MobileLayout({
    show: { mobileScore: 'block' },          // ids revealed on mobile, hidden on reset
    fit: function (vHeight) {                 // size the canvas/board
        var canvas = document.getElementById('myCanvas');
        var ratio = 400 / 620;
        var availableWidth  = window.innerWidth - 8;
        var availableHeight = vHeight - (isMobile() ? 50 : 0);
        var newHeight = Math.min(availableHeight, availableWidth / ratio);
        canvas.style.width  = newHeight * ratio + 'px';
        canvas.style.height = newHeight + 'px';
    },
    reset: function () {                      // undo `fit` on desktop
        var canvas = document.getElementById('myCanvas');
        canvas.style.width = ''; canvas.style.height = '';
    },
});
</script>
```

Optional keys: `onMobile(gameSide, vHeight)` / `onReset(gameSide)` for extra `gameSide`
setup (wordle), `mobileOnly: true` to skip the `innerWidth < 900` branch (snake, hangman),
`background` for a custom backdrop (pacman uses `'#000'`), `startBtn: false` to never
reveal `#mobileStartBtn` (hoy no lo usa ninguno), `stopPropagation: true` (flappybird).

**El viewport lleva `minimum-scale=1`**, y lo pone `mobile-layout.js`. Sin él Chrome
se aleja si algo mide más que la pantalla mientras carga, `innerWidth` da 414 en un
teléfono de 390 y el tablero sale descentrado — unas veces sí y otras no.

The module handles, once, for every game:

- `isMobile()` UA detection — exposed as the `window.isMobile` global (`snake/main.js` uses it)
- `adjustMobileLayout()` sets `gameSide` to `position: fixed`, fills the screen, hides `infoSide` — exposed as a global (`minesweeper/main.js` uses it)
- **Always uses `window.innerWidth + 'px'`** (not `'100vw'`) — on iOS Safari `100vw` can exceed the visual viewport
- Uses `window.visualViewport.height` (not `window.innerHeight`) for true mobile viewport height
- `resize` + `visualViewport.resize` + `DOMContentLoaded` listeners, and the `#mobileStartBtn` → `#startBtn` wiring

Remaining per-game conventions:

- **Canvas height offset ≤ 50px** — touch button panels are hidden globally via CSS; no large space reservation needed
- `#mobileScore` (absolute positioned) shows score overlay; uses `left: 5px; right: 5px` to stretch safely.
  Lleva **152 px de padding a la izquierda**: la barra de navegación va fija arriba a la izquierda
  y ocupa hasta los 157, así que sin ese hueco se come el principio del texto. En un móvil se leía
  «…tos · 0/52 subidas» en vez de «12 movimientos · 0/52 subidas», y le pasaba a los ochenta juegos.
  Si algún día la barra cambia de ancho, ese padding va con ella
- `#mobileStartBtn` lo garantiza y lo coloca `mobile-layout.js` — ver abajo
- `fullscreen-btn.js` adds a floating ⛶ button (bottom-right) that triggers `requestFullscreen()` + `screen.orientation.lock('landscape')` (Android) or full-screen without lock (iOS)
- Bottom-anchored elements use `bottom: calc(20px + env(safe-area-inset-bottom))` for iPhone notch safety
- Touch controls (`.touch-controls`, `.touch-cols`) are **hidden globally** via `styles.css` with `display: none !important`; all games use swipe/tap gestures on canvas instead

## El botón de inicio y los botones de acción en móvil

En móvil el panel lateral se oculta entero, y con él **Iniciar**. El botón de
inicio de móvil es entonces la única forma de empezar, y `mobile-layout.js` se
ocupa de él en los 80 juegos:

- **Se crea si falta.** 38 juegos no lo llevaban en el markup: enseñaban «Pulsa
  Iniciar» sin nada que pulsar y no se podían jugar en un teléfono.
- **Lo coloca él**, centrado y al 70 % del canvas (debajo del título de la
  pantalla de reposo), o en el centro del tablero en los juegos de DOM. Da igual
  el `top` que traiga en línea: 22 juegos lo tenían a 20 px del borde, debajo de
  la barra de navegación y del marcador, que se comían el toque.
- **Sigue al `disabled` de `#startBtn`.** Se esconde si la partida empieza por
  otra vía (tocar el tablero) y vuelve a salir cuando Iniciar se reactiva al
  terminar — sin eso, en un juego sin popup no había forma de jugar otra vez.
  Un `resize` a media partida (girar el móvil) no lo resucita.

Los botones del panel sin los que no se juega —Comprobar en mastermind, Robar en
dominó, Tirar en generala— se declaran en `MobileLayout({ actions: ['rollBtn'] })`
y salen en una barra bajo el tablero. Son reflejos: mismo texto, mismo
`disabled`, y el toque pulsa el botón original, así que no hay lógica duplicada.
Lo usan domino, generala, mahjong, mastermind, lightsout y sokoban. Un juego que
ya tenía su barra propia (sudoku, nonograma, hanoi) la conserva.

**Un botón dentro de una zona de `GU.swipe` necesita que el swipe lo ignore**, y
lo hace: el `preventDefault` de `touchstart` anula el click sintetizado, y el
Iniciar de 2048 —cuya zona de gestos es el `gameSide` entero— no respondía a un
dedo. Un toque que empieza sobre un `button`, enlace o campo ya no es un gesto.

## Probar el tacto sin un móvil

Los gestos se pueden disparar de verdad desde la consola, con `TouchEvent` y
objetos `Touch` — que es exactamente lo que recibe `GU.swipe` en un teléfono:

```js
function ev(tipo, x, y) {
    var t = new Touch({ identifier: 1, target: cvs, clientX: x, clientY: y,
                        pageX: x, pageY: y, screenX: x, screenY: y });
    return new TouchEvent(tipo, {
        touches: tipo === 'touchend' ? [] : [t],
        targetTouches: tipo === 'touchend' ? [] : [t],
        changedTouches: [t], bubbles: true, cancelable: true
    });
}
```

Dos cosas que hay que acertar o la prueba miente:

- **Las coordenadas van en píxeles de PANTALLA, no de canvas.** En móvil el
  canvas se escala con `style.width`, así que hay que multiplicar por
  `rect.width / canvas.width` — es lo mismo que hace `GU.pointerPos` al revés.
- **Un arrastre que no mueve nada no significa que el tacto falle.** La primera
  prueba en solitario no movió ninguna carta y parecía roto; en realidad el
  destino elegido a ojo no era legal. Se distingue soltando el gesto a medias:
  con `touchstart` + `touchmove` y sin `touchend`, si la carta se ve levantada
  siguiendo al dedo, el tacto funciona y lo que falló fue el destino.

Comprobado así: el swipe de 2048 mueve las fichas, y en solitario la carta se
levanta y sigue al dedo. Con ratón, el arrastre completo sube el as a su
fundación y el contador de movimientos avanza.

## Navigation bar (`fullscreen-btn.js`)

**Every game MUST include the inter-game navigation bar.** It is provided by `fullscreen-btn.js`, which renders the navigation bar on all devices (and the fullscreen/landscape button on mobile). There are no exceptions — any new or existing game without it is considered incomplete.

La barra lleva cinco controles: anterior, catálogo, siguiente, **pausa** y
**silencio** (ver [Sonido](./audio.md)).

### Pausa

El botón —y la tecla `P`, menos en wordle, hangman y typingspeed, donde es una
letra— sale sólo con partida en marcha. Abre un panel con Continuar, Reiniciar y
Salir; en móvil es la única forma de reiniciar a media partida, porque el panel
lateral está oculto. **Cambiar de pestaña o bloquear el teléfono pausa solo.**

«Partida en marcha» es Iniciar desactivado, o sea `gameControls.running()`. Una
docena de juegos lo deja activo a propósito; en ésos cuenta que se haya pulsado un
botón de arranque y no haya un resultado en pantalla. ajedrez, damas, reversi y
hanoi no tienen Iniciar ni nada que se mueva solo, y no la llevan.

En el teléfono, durante la partida, las flechas de anterior y siguiente se
esconden: pegadas al tablero sólo servían para salirse sin querer, y su hueco lo
gana el marcador (`.nav-compacta`, 124 px en vez de 152). En la pausa vuelven.

El reloj que se para es `GU.clock` → [Toolkit](./toolkit.md).

### La lista de juegos

**Añadir el juego al array `GAMES` de `fullscreen-btn.js` es parte de crearlo.**
La barra se construye sólo si `findGameIndex()` encuentra la carpeta, así que un
juego que falte en ese array se queda sin barra — y como el juego funciona por lo
demás, no se nota salvo mirándolo. Pasó: la lista se quedó en 49 mientras el
catálogo llegaba a 70, y **21 juegos estuvieron sin navegación** (todos los de
sudoku en adelante). El orden del array es el del catálogo, porque de él salen el
anterior y el siguiente. Para comprobarlo de una vez:

```bash
node -e "
var fs=require('fs'), s=fs.readFileSync('fullscreen-btn.js','utf8');
var ids=[...s.match(/var GAMES = \[([\s\S]*?)\n    \];/)[1].matchAll(/\['([a-z0-9]+)'/g)].map(x=>x[1]);
var dirs=fs.readdirSync('.').filter(d=>fs.existsSync(d+'/main.js'));
console.log('sin barra:', dirs.filter(d=>!ids.includes(d)).join(' ')||'ninguno');"
```

To include it, add the script tag **last**, after `audio.js` and `main.js`:

```html
<script src="../mobile-layout.js"></script>
<script src="../audio.js"></script>
<script src="../game-utils.js"></script>
<script src="./main.js"></script>
<script src="../fullscreen-btn.js"></script>
```

When adding or reviewing a game, verify this script tag is present in `index.html`. `/validate-game` should be run to confirm.
