/* Space Invaders — tres tipos de alien (A antena, B cangrejo, C pulpo) y
 * cuatro bunkers destruibles con rejilla de pixeles, que ademas se aplastan
 * si los invasores bajan hasta ellos.
 * Cuidado con shadowBlur: dibujar 40 aliens con sombra era el mayor cuello de
 * botella del juego, asi que las funciones de alien no la usan.
 */
const canvas = document.getElementById('invadersCanvas');
const ctx = canvas.getContext('2d');
const PLAYER_WIDTH = 48;
const PLAYER_HEIGHT = 24;
const PLAYER_SPEED = 5;
const BULLET_WIDTH = 4;
const BULLET_HEIGHT = 12;
const BULLET_SPEED = 7;
const INVADER_WIDTH = 28;
const INVADER_HEIGHT = 18;
const INVADER_ROWS = 5;
const INVADER_COLS = 8;
const INVADER_X_GAP = 12;
const INVADER_Y_GAP = 18;
const INVADER_SPEED = 1.2;
const INVADER_BULLET_SPEED = 4;

const BUNKER_COUNT = 4;
const BUNKER_W = 40;
const BUNKER_H = 28;
const BUNKER_HP = 3;
let bunkers = [];

const START_LIVES = 3;
const RESPAWN_INVULN = 100;   // frames of blinking invulnerability after a hit
const FIRE_COOLDOWN = 9;      // frames between shots (blocks keydown auto-repeat spam)
const MAX_BULLETS = 3;        // bullets allowed on screen at once

let playerX, bullets, invaders, invaderDir, invaderBullets, score, highScore, isPlaying;
/* El récord va por GU.highScore: comparar, guardar y el valor por defecto en un
 * solo sitio. `highScore` se mantiene porque el resto del fichero la lee.
 *
 * Tiene que vivir AQUÍ, a nivel de módulo: estuvo declarado dentro de
 * resetGame() y endGame() no lo veía, así que perder la última vida lanzaba un
 * ReferenceError y la partida se quedaba congelada, sin popup y sin récord. */
const gameBest = GU.highScore('invadersHighScore');
let lives, level, invulnTimer, fireTimer;
/* decay 0.771 reproduce los 16 frames que duraba el contador anterior; la
 * amplitud era screenShake*0.4 en X y la mitad en Y, de ahí hit(6.4) y ratio 0.5.
 * Los desplazamientos ya no se derivan del número de frame, pero se siguen
 * eligiendo en update() y no en draw(), que es lo que pide la regla. */
const shake = new Shake({ decay: 0.771, ratio: 0.5 });
let explosions = [];
let frame = 0;
let animFrameId = null;
let lastFrameTime = 0;

// Cached player gradient (rebuilt only when playerX changes)

// Star layers
let starsA = [];
let starsB = [];

function initStars() {
    starsA = [];
    starsB = [];
    for (let i = 0; i < 60; i++) {
        starsA.push({
            x: Math.random() * canvas.width,
            y: Math.random() * canvas.height,
            r: 0.8 + Math.random() * 1.2,
            brightness: 0.5 + Math.random() * 0.5
        });
    }
    for (let i = 0; i < 30; i++) {
        starsB.push({
            x: Math.random() * canvas.width,
            y: Math.random() * canvas.height,
            r: 1.2 + Math.random() * 1.5,
            brightness: 0.7 + Math.random() * 0.3
        });
    }
}

function initBunkers() {
    bunkers = [];
    const spacing = canvas.width / (BUNKER_COUNT + 1);
    const bunkerY = canvas.height - PLAYER_HEIGHT - 60;
    for (let i = 0; i < BUNKER_COUNT; i++) {
        bunkers.push({
            x: spacing * (i + 1) - BUNKER_W / 2,
            y: bunkerY,
            hp: BUNKER_HP,
            cells: new Array(12).fill(true)
        });
    }
}

// Builds the invader formation for the current level. Higher levels start lower
// down the screen (capped) so the player has less reaction room.
function spawnWave() {
    invaders = [];
    invaderBullets = [];
    bullets = [];
    invaderDir = 1;
    const topY = 40 + Math.min(4, level - 1) * 10;
    for (let r = 0; r < INVADER_ROWS; r++) {
        for (let c = 0; c < INVADER_COLS; c++) {
            // Pre-compute tentacle jitter offsets for Type C aliens (row 4)
            const tentacleOffsets = r === 4
                ? [4, -4, 4, -4, 4, -4]
                : null;
            invaders.push({
                x: 40 + c * (INVADER_WIDTH + INVADER_X_GAP),
                y: topY + r * (INVADER_HEIGHT + INVADER_Y_GAP),
                alive: true,
                row: r,
                color: getInvaderColor(r),
                tentacleOffsets
            });
        }
    }
    initBunkers();
}

function resetGame() {
    playerX = canvas.width / 2 - PLAYER_WIDTH / 2;
    explosions = [];
    score = 0;
    frame = 0;
    lives = START_LIVES;
    level = 1;
    invulnTimer = 0;
    fireTimer = 0;
    shake.stop();
    isPlaying = false;
    highScore = gameBest.display(0);

    spawnWave();
    initStars();
    updateScore();
    draw();
}

function startGame() {
    resetGame();
    GameAudio.start();
    isPlaying = true;
    gameControls.running();
    document.getElementById('gameOverPopup').style.display = 'none';
    cancelAnimationFrame(animFrameId);
    lastFrameTime = 0;
    animFrameId = requestAnimationFrame(gameLoop);
}

function restartGame() {
    cancelAnimationFrame(animFrameId);
    startGame();
}

// RAF-based loop with 60fps throttle
function gameLoop(timestamp) {
    if (!isPlaying) return;
    animFrameId = requestAnimationFrame(gameLoop);
    const dt = timestamp - lastFrameTime;
    if (dt < 15) return; // skip if less than ~1 frame elapsed
    lastFrameTime = timestamp;
    update();
    draw();
}

function spawnExplosion(x, y, color) {
    const particles = [];
    for (let i = 0; i < 10; i++) {
        const angle = (Math.PI * 2 * i) / 10 + Math.random() * 0.5;
        const speed = 1.5 + Math.random() * 3;
        particles.push({
            x, y,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            life: 1,
            color
        });
    }
    explosions.push({ x, y, particles, flashLife: 1 });
}

function updateExplosions() {
    for (let i = explosions.length - 1; i >= 0; i--) {
        const ex = explosions[i];
        ex.flashLife -= 0.1;
        const pts = ex.particles;
        for (let j = pts.length - 1; j >= 0; j--) {
            const p = pts[j];
            p.x += p.vx;
            p.y += p.vy;
            p.vy += 0.12;
            p.life -= 0.05;
            if (p.life <= 0) pts.splice(j, 1);
        }
        if (pts.length === 0) explosions.splice(i, 1);
    }
}

function update() {
    frame++;
    if (fireTimer > 0) fireTimer--;
    if (invulnTimer > 0) invulnTimer--;
    shake.update(1 / 60);

    // Move stars (batched, no per-element save/restore)
    for (let i = 0; i < starsA.length; i++) {
        starsA[i].y += 0.5;
        if (starsA[i].y > canvas.height) { starsA[i].y = 0; starsA[i].x = Math.random() * canvas.width; }
    }
    for (let i = 0; i < starsB.length; i++) {
        starsB[i].y += 0.2;
        if (starsB[i].y > canvas.height) { starsB[i].y = 0; starsB[i].x = Math.random() * canvas.width; }
    }

    // Move player
    if (!touchActive) {
        if (keys.down('left')) playerX -= PLAYER_SPEED;
        if (keys.down('right')) playerX += PLAYER_SPEED;
    }
    playerX = Math.max(0, Math.min(canvas.width - PLAYER_WIDTH, playerX));

    // Move player bullets
    for (let i = bullets.length - 1; i >= 0; i--) {
        bullets[i].y -= BULLET_SPEED;
        if (bullets[i].y < 0) bullets.splice(i, 1);
    }

    // Move invaders. Classic Space Invaders speeds the formation up as it thins
    // out, and each level starts faster — this is the whole difficulty curve.
    let aliveCount = 0;
    for (let i = 0; i < invaders.length; i++) {
        if (invaders[i].alive) aliveCount++;
    }
    const total = INVADER_ROWS * INVADER_COLS;
    const thinning = 1 + (1 - aliveCount / total) * 2.2;
    const levelBoost = 1 + (level - 1) * 0.18;
    const step = INVADER_SPEED * thinning * levelBoost;

    let edge = false;
    for (let i = 0; i < invaders.length; i++) {
        const inv = invaders[i];
        if (!inv.alive) continue;
        inv.x += invaderDir * step;
        if (inv.x < 0 || inv.x + INVADER_WIDTH > canvas.width) edge = true;
    }
    if (edge) {
        invaderDir *= -1;
        for (let i = 0; i < invaders.length; i++) {
            if (!invaders[i].alive) continue;
            invaders[i].x = Math.max(0, Math.min(canvas.width - INVADER_WIDTH, invaders[i].x));
            invaders[i].y += INVADER_Y_GAP;
        }
        crushBunkers();
    }

    // Invader shooting — rate grows with the level
    const shootChance = 0.018 + (level - 1) * 0.004;
    if (Math.random() < Math.min(0.05, shootChance)) {
        const alive = [];
        for (let i = 0; i < invaders.length; i++) {
            if (invaders[i].alive) alive.push(invaders[i]);
        }
        if (alive.length) {
            const shooter = alive[Math.floor(Math.random() * alive.length)];
            invaderBullets.push({ x: shooter.x + INVADER_WIDTH / 2, y: shooter.y + INVADER_HEIGHT });
        }
    }
    for (let i = invaderBullets.length - 1; i >= 0; i--) {
        invaderBullets[i].y += INVADER_BULLET_SPEED;
        if (invaderBullets[i].y > canvas.height) invaderBullets.splice(i, 1);
    }

    // Player bullets vs invaders
    outer: for (let i = bullets.length - 1; i >= 0; i--) {
        const bx = bullets[i].x, by = bullets[i].y;
        for (let j = 0; j < invaders.length; j++) {
            const inv = invaders[j];
            if (!inv.alive) continue;
            if (bx < inv.x + INVADER_WIDTH && bx + BULLET_WIDTH > inv.x &&
                by < inv.y + INVADER_HEIGHT && by + BULLET_HEIGHT > inv.y) {
                inv.alive = false;
                spawnExplosion(inv.x + INVADER_WIDTH / 2, inv.y + INVADER_HEIGHT / 2, inv.color);
                bullets.splice(i, 1);
                // Back rows are worth more, like the original
                score += inv.row <= 1 ? 30 : (inv.row <= 3 ? 20 : 10);
                updateScore();
                GameAudio.explode();
                continue outer;
            }
        }
    }

    // Player bullets vs bunkers
    outer2: for (let i = bullets.length - 1; i >= 0; i--) {
        const bx = bullets[i].x, by = bullets[i].y;
        for (let k = 0; k < bunkers.length; k++) {
            const bunker = bunkers[k];
            if (bunker.hp <= 0) continue;
            if (bx < bunker.x + BUNKER_W && bx + BULLET_WIDTH > bunker.x &&
                by < bunker.y + BUNKER_H && by + BULLET_HEIGHT > bunker.y) {
                damageBunker(bunker);
                bullets.splice(i, 1);
                continue outer2;
            }
        }
    }

    // Invader bullets vs bunkers
    outer3: for (let i = invaderBullets.length - 1; i >= 0; i--) {
        const bx = invaderBullets[i].x, by = invaderBullets[i].y;
        for (let k = 0; k < bunkers.length; k++) {
            const bunker = bunkers[k];
            if (bunker.hp <= 0) continue;
            if (bx < bunker.x + BUNKER_W && bx + BULLET_WIDTH > bunker.x &&
                by < bunker.y + BUNKER_H && by + BULLET_HEIGHT > bunker.y) {
                damageBunker(bunker);
                invaderBullets.splice(i, 1);
                continue outer3;
            }
        }
    }

    // Invader bullets vs player (ignored while respawn-invulnerable)
    const playerTop = canvas.height - PLAYER_HEIGHT - 10;
    if (invulnTimer === 0) {
        for (let i = invaderBullets.length - 1; i >= 0; i--) {
            const b = invaderBullets[i];
            if (b.x + BULLET_WIDTH > playerX && b.x < playerX + PLAYER_WIDTH &&
                b.y + BULLET_HEIGHT > playerTop && b.y < canvas.height - 8) {
                invaderBullets.splice(i, 1);
                hitPlayer();
                return;
            }
        }
    }

    // Invader reaches player line — always fatal, no invulnerability grace
    for (let i = 0; i < invaders.length; i++) {
        const inv = invaders[i];
        if (!inv.alive) continue;
        if (inv.y + INVADER_HEIGHT > playerTop) {
            lives = 0;
            hitPlayer();
            return;
        }
    }

    // Wave cleared → next level
    if (aliveCount === 0) {
        nextWave();
        return;
    }

    updateExplosions();
}

// Destroys any bunker the formation has descended onto, so aliens never
// float over intact shields.
function crushBunkers() {
    for (let k = 0; k < bunkers.length; k++) {
        const bk = bunkers[k];
        if (bk.hp <= 0) continue;
        for (let i = 0; i < invaders.length; i++) {
            const inv = invaders[i];
            if (!inv.alive) continue;
            if (inv.x < bk.x + BUNKER_W && inv.x + INVADER_WIDTH > bk.x &&
                inv.y < bk.y + BUNKER_H && inv.y + INVADER_HEIGHT > bk.y) {
                bk.hp = 0;
                for (let c = 0; c < bk.cells.length; c++) bk.cells[c] = false;
                break;
            }
        }
    }
}

// Único punto de disparo del jugador (teclado y táctil). El cooldown existe
// porque el auto-repeat de keydown al mantener Espacio empujaba una bala por
// evento, y MAX_BULLETS conserva el racionamiento de tiro del original.
function firePlayerBullet() {
    if (!isPlaying) return;
    if (fireTimer > 0 || bullets.length >= MAX_BULLETS) return;
    fireTimer = FIRE_COOLDOWN;
    bullets.push({
        x: playerX + PLAYER_WIDTH / 2 - BULLET_WIDTH / 2,
        y: canvas.height - PLAYER_HEIGHT - 10
    });
    GameAudio.shoot();
}

function hitPlayer() {
    lives--;
    shake.hit(6.4);
    spawnExplosion(playerX + PLAYER_WIDTH / 2, canvas.height - PLAYER_HEIGHT / 2 - 10, '#26d0ce');
    if (lives <= 0) {
        lives = 0;
        endGame();
        return;
    }
    GameAudio.explode();
    invaderBullets.length = 0;
    invulnTimer = RESPAWN_INVULN;
    playerX = canvas.width / 2 - PLAYER_WIDTH / 2;
    updateScore();
}

function nextWave() {
    level++;
    // Surviving a wave refunds a shield wall and awards a bonus
    score += 100 * (level - 1);
    GameAudio.win();
    spawnWave();
    invulnTimer = RESPAWN_INVULN;
    fireTimer = 0;
    updateScore();
}

function damageBunker(bunker) {
    bunker.hp--;
    const alive = [];
    for (let i = 0; i < bunker.cells.length; i++) {
        if (bunker.cells[i]) alive.push(i);
    }
    if (alive.length) bunker.cells[alive[Math.floor(Math.random() * alive.length)]] = false;
}

function endGame() {
    cancelAnimationFrame(animFrameId);
    animFrameId = null;
    isPlaying = false;
    stopAutoShoot();
    GameAudio.gameOver();
    if (gameBest.submit(score)) {
        highScore = gameBest.value;
    }
    updateScore();
    document.getElementById('gameOverPopup').style.display = 'flex';
    document.getElementById('finalScore').textContent = 'Puntaje: ' + score + ' · Nivel ' + level;
    gameControls.idle();
    draw();
}

// draw() la llama cada frame, así que sólo escribe en el DOM cuando algún valor
// cambia: asignar textContent 60 veces por segundo fuerza recálculo de estilo.
/* draw() llama a updateScore() en cada frame, así que sin filtro esto serían
 * tres escrituras de textContent 60 veces por segundo para decir lo mismo.
 * GU.hud ya compara antes de escribir. `level` y `lives` no salen en el panel de
 * escritorio, sólo en la línea de móvil; se declaran de todas formas porque
 * documentan de qué depende esa línea y dejan usar hud.get(). */
const invadersHud = GU.hud({
    score: 'score',
    best:  'highScore',
    level: null,
    lives: null,
    mobile: { el: 'mobileScore', html: function () {
        return 'Puntaje: ' + score + '  ·  Nivel ' + level + '  ·  Vidas ' + lives;
    } }
});

function updateScore() {
    invadersHud.set({ score: score, best: highScore, level: level, lives: lives });
}

function getInvaderColor(row) {
    if (row <= 1) return '#00e5ff';
    if (row <= 3) return '#e040fb';
    return '#ff6d00';
}

// --- Alien draw functions (no shadowBlur — too expensive per-alien) ---

function drawAlienA(c, x, y, w, h, poseB) {
    c.save();
    c.translate(x + w / 2, y + h / 2);

    c.fillStyle = '#00e5ff';
    c.strokeStyle = '#00e5ff';

    // Body
    c.beginPath();
    c.roundRect(-w * 0.4, -h * 0.3, w * 0.8, h * 0.6, 3);
    c.fill();

    // Antennas
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(-w * 0.25, -h * 0.3);
    c.lineTo(-w * 0.4, -h * 0.6);
    c.moveTo(w * 0.25, -h * 0.3);
    c.lineTo(w * 0.4, -h * 0.6);
    c.stroke();
    c.beginPath();
    c.arc(-w * 0.4, -h * 0.6, 2, 0, Math.PI * 2);
    c.arc(w * 0.4, -h * 0.6, 2, 0, Math.PI * 2);
    c.fill();

    // Eyes
    c.fillStyle = '#001a1a';
    c.beginPath();
    c.arc(-w * 0.18, -h * 0.05, 3.5, 0, Math.PI * 2);
    c.arc(w * 0.18, -h * 0.05, 3.5, 0, Math.PI * 2);
    c.fill();

    // Legs
    c.strokeStyle = '#00e5ff';
    c.lineWidth = 1.5;
    const legSpread = poseB ? 0.5 : 0.35;
    const legY = h * 0.3;
    c.beginPath();
    c.moveTo(-w * 0.35, legY); c.lineTo(-w * legSpread, legY + h * 0.25);
    c.moveTo(-w * 0.12, legY); c.lineTo(-w * 0.15, legY + h * 0.25);
    c.moveTo(w * 0.12, legY);  c.lineTo(w * 0.15, legY + h * 0.25);
    c.moveTo(w * 0.35, legY);  c.lineTo(w * legSpread, legY + h * 0.25);
    c.stroke();

    c.restore();
}

function drawAlienB(c, x, y, w, h, poseB) {
    c.save();
    c.translate(x + w / 2, y + h / 2);

    c.fillStyle = '#e040fb';
    c.strokeStyle = '#e040fb';

    // Body
    c.beginPath();
    c.ellipse(0, 0, w * 0.4, h * 0.35, 0, 0, Math.PI * 2);
    c.fill();

    // Claws
    const clawY = poseB ? h * 0.05 : -h * 0.05;
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(-w * 0.4, 0);    c.lineTo(-w * 0.6, clawY);
    c.moveTo(-w * 0.6, clawY); c.lineTo(-w * 0.7, clawY - h * 0.2);
    c.moveTo(-w * 0.6, clawY); c.lineTo(-w * 0.75, clawY + h * 0.1);
    c.moveTo(w * 0.4, 0);     c.lineTo(w * 0.6, clawY);
    c.moveTo(w * 0.6, clawY);  c.lineTo(w * 0.7, clawY - h * 0.2);
    c.moveTo(w * 0.6, clawY);  c.lineTo(w * 0.75, clawY + h * 0.1);
    c.stroke();

    // Eyes
    c.fillStyle = '#fff';
    c.beginPath();
    c.arc(-w * 0.18, -h * 0.08, 5, 0, Math.PI * 2);
    c.arc(w * 0.18, -h * 0.08, 5, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#220022';
    c.beginPath();
    c.arc(-w * 0.18, -h * 0.08, 2.5, 0, Math.PI * 2);
    c.arc(w * 0.18, -h * 0.08, 2.5, 0, Math.PI * 2);
    c.fill();

    // Legs
    c.strokeStyle = '#e040fb';
    c.lineWidth = 1.5;
    const lY = h * 0.35;
    c.beginPath();
    c.moveTo(-w * 0.25, lY); c.lineTo(-w * 0.3, lY + h * 0.2);
    c.moveTo(0, lY);         c.lineTo(0, lY + h * 0.2);
    c.moveTo(w * 0.25, lY);  c.lineTo(w * 0.3, lY + h * 0.2);
    c.stroke();

    c.restore();
}

function drawAlienC(c, x, y, w, h, poseB, tentacleOffsets) {
    c.save();
    c.translate(x + w / 2, y + h / 2);

    // Body
    c.fillStyle = '#ff6d00';
    c.beginPath();
    c.ellipse(0, -h * 0.05, w * 0.45, h * 0.38, 0, 0, Math.PI * 2);
    c.fill();

    // Head dome
    c.fillStyle = '#ff9100';
    c.beginPath();
    c.ellipse(0, -h * 0.3, w * 0.3, h * 0.2, 0, Math.PI, Math.PI * 2);
    c.fill();

    // Eyes
    c.fillStyle = '#fff';
    c.beginPath();
    c.arc(-w * 0.18, -h * 0.12, 5, 0, Math.PI * 2);
    c.arc(w * 0.18, -h * 0.12, 5, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#300';
    c.beginPath();
    c.arc(-w * 0.18, -h * 0.12, 2.8, 0, Math.PI * 2);
    c.arc(w * 0.18, -h * 0.12, 2.8, 0, Math.PI * 2);
    c.fill();

    // Tentacles (pre-computed offsets, no Math.random() in render)
    c.strokeStyle = '#ff6d00';
    c.lineWidth = 2;
    const curlA = poseB ? h * 0.2 : h * 0.1;
    const curlB = poseB ? h * 0.1 : h * 0.2;
    for (let t = 0; t < 6; t++) {
        const tx = -w * 0.4 + t * (w * 0.8 / 5);
        const curl = t % 2 === 0 ? curlA : curlB;
        const jitter = tentacleOffsets ? tentacleOffsets[t] : (t % 2 === 0 ? 4 : -4);
        c.beginPath();
        c.moveTo(tx, h * 0.3);
        c.quadraticCurveTo(tx + jitter, h * 0.38 + curl / 2, tx, h * 0.38 + curl);
        c.stroke();
    }

    c.restore();
}

/* Los aliens, prerenderizados: son SEIS dibujos distintos —tres tipos por dos
 * poses— repetidos hasta cuarenta veces por frame. Medido antes de esto: 517
 * llamadas de path por frame, la mayor parte de todo lo que dibujaba el juego.
 *
 * Que basten seis sprites depende de un detalle: el jitter de los tentáculos del
 * tipo C es la misma constante para todos los aliens, no uno por bicho. Si algún
 * día se aleatoriza por alien, la clave del sprite tiene que incluirlo — y ojo
 * con que siga estando ACOTADA, o se filtra un canvas por alien. */
var alienSprites = GU.spriteSheet(function (key) {
    var tipo = key[0];
    var poseB = key[1] === '1';
    return GU.sprite(INVADER_WIDTH, INVADER_HEIGHT, function (c, w, h) {
        if (tipo === 'A') drawAlienA(c, 0, 0, w, h, poseB);
        else if (tipo === 'B') drawAlienB(c, 0, 0, w, h, poseB);
        else drawAlienC(c, 0, 0, w, h, poseB, [4, -4, 4, -4, 4, -4]);
    }, { pad: 4 });
});

function drawInvader(inv) {
    const poseB = Math.floor(frame / 30) % 2 === 1;
    const tipo = inv.row <= 1 ? 'A' : (inv.row <= 3 ? 'B' : 'C');
    alienSprites.get(tipo + (poseB ? '1' : '0')).draw(ctx, inv.x, inv.y);
}

/* El casco de la nave, prerenderizado. Eran cuatro degradados y una veintena de
 * paths por frame para dibujar algo que sólo cambia de sitio; el sprite se
 * construye una vez y luego es un drawImage.
 *
 * Lo que NO entra en el sprite son las llamas del motor y el resplandor de las
 * boquillas: laten con `glowPulse`, o sea cambian en cada frame, y meterlas
 * dentro congelaría el latido. El padding deja sitio al shadowBlur del fuselaje,
 * que sí se hornea dentro y así deja de costar por frame.
 *
 * Coordenadas locales: SX es el centro y SY/SB el borde de arriba y el de abajo
 * del casco, que es lo que en el original eran cx, py y by. */
var PLAYER_PAD = 16;
var playerSprite = null;
function getPlayerSprite() {
    if (playerSprite) return playerSprite;
    var w = 48, h = PLAYER_HEIGHT + 14;
    playerSprite = GU.sprite(w, h, function (c, sw, sh) {
        var SX = sw / 2;
        var SY = 13;                       /* deja arriba sitio para el cañón */
        var SB = SY + PLAYER_HEIGHT;
    // --- Wings (swept-back delta) ---
    const wingGradL = c.createLinearGradient(SX - 4, SY + 8, SX - 22, SB);
    wingGradL.addColorStop(0, '#1e8888');
    wingGradL.addColorStop(1, '#0b3d40');
    c.fillStyle = wingGradL;
    c.beginPath();
    c.moveTo(SX - 6,  SY + 8);
    c.lineTo(SX - 8,  SB);
    c.lineTo(SX - 15, SB);
    c.lineTo(SX - 22, SB - 5);
    c.closePath();
    c.fill();
    c.strokeStyle = 'rgba(38,208,206,0.55)';
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(SX - 6, SY + 8);
    c.lineTo(SX - 22, SB - 5);
    c.stroke();

    const wingGradR = c.createLinearGradient(SX + 4, SY + 8, SX + 22, SB);
    wingGradR.addColorStop(0, '#1e8888');
    wingGradR.addColorStop(1, '#0b3d40');
    c.fillStyle = wingGradR;
    c.beginPath();
    c.moveTo(SX + 6,  SY + 8);
    c.lineTo(SX + 8,  SB);
    c.lineTo(SX + 15, SB);
    c.lineTo(SX + 22, SB - 5);
    c.closePath();
    c.fill();
    c.strokeStyle = 'rgba(38,208,206,0.55)';
    c.beginPath();
    c.moveTo(SX + 6, SY + 8);
    c.lineTo(SX + 22, SB - 5);
    c.stroke();

    // --- Engine pods at wing tips ---
    c.shadowBlur = 5;
    c.shadowColor = '#00e5ff';
    c.fillStyle = '#0d5a5a';
    c.beginPath();
    c.ellipse(SX - 17, SB - 4, 6, 4, 0, 0, Math.PI * 2);
    c.fill();
    c.beginPath();
    c.ellipse(SX + 17, SB - 4, 6, 4, 0, 0, Math.PI * 2);
    c.fill();
    /* El brillo interior de las boquillas NO va aquí: late con el frame y
     * dentro del sprite quedaría congelado. Se dibuja en vivo, en drawPlayer. */

    // --- Main fuselage ---
    var playerGrad = c.createLinearGradient(SX, SY - 2, SX, SB);
    playerGrad.addColorStop(0,    '#b8eef5');
    playerGrad.addColorStop(0.22, '#26d0ce');
    playerGrad.addColorStop(0.7,  '#137070');
    playerGrad.addColorStop(1,    '#092f30');
    c.shadowBlur = 12;
    c.shadowColor = '#26d0ce';
    c.fillStyle = playerGrad;
    c.beginPath();
    c.moveTo(SX,      SY - 2);
    c.lineTo(SX + 10, SY + 9);
    c.lineTo(SX + 8,  SB);
    c.lineTo(SX - 8,  SB);
    c.lineTo(SX - 10, SY + 9);
    c.closePath();
    c.fill();

    // Fuselage center highlight stripe
    c.fillStyle = 'rgba(255,255,255,0.18)';
    c.beginPath();
    c.moveTo(SX,      SY - 2);
    c.lineTo(SX + 3,  SY + 10);
    c.lineTo(SX,      SY + 15);
    c.lineTo(SX - 3,  SY + 10);
    c.closePath();
    c.fill();

    // Fuselage side panel lines
    c.strokeStyle = 'rgba(38,208,206,0.35)';
    c.lineWidth = 1;
    c.beginPath(); c.moveTo(SX + 5, SY + 7); c.lineTo(SX + 7, SB - 2); c.stroke();
    c.beginPath(); c.moveTo(SX - 5, SY + 7); c.lineTo(SX - 7, SB - 2); c.stroke();

    // --- Cockpit dome ---
    const cg = c.createRadialGradient(SX - 1.5, SY + 4, 0.5, SX, SY + 7, 6);
    cg.addColorStop(0,   'rgba(225,250,255,1)');
    cg.addColorStop(0.5, 'rgba(80,210,235,0.85)');
    cg.addColorStop(1,   'rgba(20,90,130,0.3)');
    c.shadowBlur = 5;
    c.shadowColor = '#8fd3f4';
    c.fillStyle = cg;
    c.beginPath();
    c.ellipse(SX, SY + 7, 5, 4, 0, 0, Math.PI * 2);
    c.fill();

    // --- Cannon ---
    c.shadowBlur = 9;
    c.shadowColor = '#76ff03';
    c.fillStyle = '#76ff03';
    c.beginPath();
    c.moveTo(SX - 2,   SY - 2);
    c.lineTo(SX + 2,   SY - 2);
    c.lineTo(SX + 1.5, SY - 11);
    c.lineTo(SX - 1.5, SY - 11);
    c.closePath();
    c.fill();
    // Cannon tip
    c.fillStyle = '#ccff88';
    c.shadowBlur = 5;
    c.beginPath();
    c.arc(SX, SY - 11, 2.5, 0, Math.PI * 2);
    c.fill();


        c.shadowBlur = 0;
    }, { pad: PLAYER_PAD });
    return playerSprite;
}

function drawPlayer() {
    // Parpadeo durante la invulnerabilidad tras perder una vida: sin esta señal
    // el jugador recibe protección invisible y no entiende por qué no muere.
    if (invulnTimer > 0 && Math.floor(frame / 5) % 2 === 0) return;

    const cx = playerX + PLAYER_WIDTH / 2;
    const py = canvas.height - PLAYER_HEIGHT - 10;
    const by = py + PLAYER_HEIGHT;
    const glowPulse = 0.65 + 0.35 * Math.sin(frame * 0.12);

    // --- Engine exhaust plumes (behind ship) ---
    ctx.save();
    ctx.shadowBlur = 0;
    for (const side of [-1, 1]) {
        const ex = cx + side * 14;
        const eg = ctx.createRadialGradient(ex, by + 2, 0, ex, by + 3, 10);
        eg.addColorStop(0,    `rgba(140,240,255,${0.95 * glowPulse})`);
        eg.addColorStop(0.4,  `rgba(0,170,255,${0.55 * glowPulse})`);
        eg.addColorStop(1,    'rgba(0,50,200,0)');
        ctx.fillStyle = eg;
        ctx.beginPath();
        ctx.ellipse(ex, by + 3, 5, 9 * glowPulse, 0, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();

    /* Sólo el casco es sprite; lo que late con el frame se dibuja en vivo. */
    getPlayerSprite().draw(ctx, cx - 24, py - 13);

    ctx.save();
    ctx.fillStyle = 'rgba(100,245,255,' + (0.75 * glowPulse).toFixed(2) + ')';
    ctx.shadowBlur = 7;
    ctx.shadowColor = '#00e5ff';
    ctx.beginPath();
    ctx.ellipse(cx - 17, by - 4, 3, 2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx + 17, by - 4, 3, 2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}


function drawBunkers() {
    ctx.fillStyle = '#76ff03';
    ctx.shadowBlur = 4;
    ctx.shadowColor = '#76ff03';
    const cellW = BUNKER_W / 4;
    const cellH = BUNKER_H / 3;
    for (const bunker of bunkers) {
        if (bunker.hp <= 0) continue;
        ctx.globalAlpha = 0.4 + (bunker.hp / BUNKER_HP) * 0.6;
        for (let row = 0; row < 3; row++) {
            for (let col = 0; col < 4; col++) {
                if (!bunker.cells[row * 4 + col]) continue;
                ctx.fillRect(bunker.x + col * cellW, bunker.y + row * cellH, cellW - 1, cellH - 1);
            }
        }
    }
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
}

function drawStars() {
    // Draw slow stars (starsB) as squares — faster than arc
    ctx.fillStyle = '#fff';
    for (const s of starsB) {
        ctx.globalAlpha = s.brightness * 0.5;
        ctx.fillRect(s.x - s.r, s.y - s.r, s.r * 2, s.r * 2);
    }
    // Draw fast stars (starsA)
    ctx.fillStyle = '#cce4ff';
    for (const s of starsA) {
        ctx.globalAlpha = s.brightness;
        ctx.fillRect(s.x - 1, s.y - 1, 2, 2);
    }
    ctx.globalAlpha = 1;
}

function drawExplosions() {
    for (const ex of explosions) {
        if (ex.flashLife > 0) {
            ctx.globalAlpha = ex.flashLife * 0.5;
            ctx.fillStyle = '#fff';
            ctx.beginPath();
            ctx.arc(ex.x, ex.y, 14 * ex.flashLife, 0, Math.PI * 2);
            ctx.fill();
        }
        for (const p of ex.particles) {
            ctx.globalAlpha = p.life;
            ctx.fillStyle = p.color;
            ctx.beginPath();
            ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    ctx.globalAlpha = 1;
}

function draw() {
    ctx.fillStyle = '#080820';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Sacudida al perder una vida. Los desplazamientos se eligen en update(),
    // no aquí: un mismo frame repintado dos veces tiene que salir igual.
    const shaking = shake.active();
    if (shaking) {
        ctx.save();
        shake.translate(ctx);
    }

    drawStars();

    // Draw all invaders (no per-alien shadowBlur)
    for (let i = 0; i < invaders.length; i++) {
        if (invaders[i].alive) drawInvader(invaders[i]);
    }

    // Player bullets — set state once for the whole batch
    ctx.shadowBlur = 8;
    ctx.shadowColor = '#76ff03';
    ctx.fillStyle = '#76ff03';
    for (const b of bullets) {
        ctx.fillRect(b.x, b.y, BULLET_WIDTH, BULLET_HEIGHT);
    }

    // Invader bullets — set state once
    ctx.shadowBlur = 5;
    ctx.shadowColor = '#ff5252';
    ctx.fillStyle = '#ff5252';
    for (const b of invaderBullets) {
        ctx.fillRect(b.x, b.y, BULLET_WIDTH, BULLET_HEIGHT);
    }
    ctx.shadowBlur = 0;

    drawBunkers();
    drawPlayer();
    drawExplosions();

    // Ground line
    ctx.globalAlpha = 0.4;
    ctx.fillStyle = '#26d0ce';
    ctx.fillRect(0, canvas.height - 10, canvas.width, 2);
    ctx.globalAlpha = 1;

    if (shaking) ctx.restore();

    drawLives();
    updateScore();
}

// Vidas restantes como naves en miniatura (formas de canvas, nunca emoji).
// Van fuera de la sacudida para que el HUD no vibre con el impacto.
function drawLives() {
    if (!isPlaying && lives === START_LIVES) return;
    const w = 16, h = 9, gap = 7;
    ctx.fillStyle = '#26d0ce';
    for (let i = 0; i < lives; i++) {
        const x = 10 + i * (w + gap);
        const y = canvas.height - 8;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + w / 2, y - h);
        ctx.lineTo(x + w, y);
        ctx.closePath();
        ctx.fill();
    }
}

var keys = GU.keys({
    left:  ['ArrowLeft', 'a'],
    right: ['ArrowRight', 'd']
}, { preventDefault: true });
document.addEventListener('keydown', e => {
    if (!isPlaying) return;
    if (e.code === 'Space') {
        e.preventDefault();
        firePlayerBullet();
    }
});
/* GU.keys ata por ACCIÓN y suelta todo al perder el foco: antes, alt-tab con
 * una flecha pulsada dejaba la nave desplazándose sola al volver. */

var gameControls = GU.controls({ start: startGame, restart: restartGame, playAgain: startGame, popup: 'gameOverPopup' });

document.getElementById('btnShoot').addEventListener('click', () => {
    if (!isPlaying) return;
    bullets.push({
        x: playerX + PLAYER_WIDTH / 2 - BULLET_WIDTH / 2,
        y: canvas.height - PLAYER_HEIGHT - 10
    });
    GameAudio.shoot();
});

/* Los botones táctiles inyectan la MISMA acción que el teclado con keys.set(),
 * en vez de escribir en un mapa aparte: la lógica consulta un solo sitio. */
['btnLeft', 'btnRight'].forEach(id => {
    const action = id === 'btnLeft' ? 'left' : 'right';
    const btn = document.getElementById(id);
    if (!btn) return;
    const down = e => { if (e && e.cancelable) e.preventDefault(); keys.set(action, true); };
    const up = () => keys.set(action, false);
    btn.addEventListener('mousedown', down);
    btn.addEventListener('mouseup', up);
    btn.addEventListener('mouseleave', up);
    btn.addEventListener('touchstart', down, { passive: false });
    btn.addEventListener('touchend', up);
    btn.addEventListener('touchcancel', up);
});

resetGame();

// ─── CANVAS TOUCH CONTROLS ──────────────────────────────────
var touchActive = false;

(function() {
    var autoShootInterval = null;

    function getCanvasX(touch) {
        var rect = canvas.getBoundingClientRect();
        return (touch.clientX - rect.left) * (canvas.width / rect.width);
    }

    // endGame() lo llama: si la partida termina con el dedo apoyado, el
    // touchend puede no llegar nunca y el intervalo quedaría huérfano.
    function stopAutoShoot() {
        touchActive = false;
        if (autoShootInterval === null) return;
        clearInterval(autoShootInterval);
        autoShootInterval = null;
    }
    window.stopAutoShoot = stopAutoShoot;

    function doShoot() { firePlayerBullet(); }

    canvas.addEventListener('touchstart', function(e) {
        e.preventDefault();
        if (!isPlaying) return;
        touchActive = true;
        playerX = Math.max(0, Math.min(canvas.width - PLAYER_WIDTH,
            getCanvasX(e.touches[0]) - PLAYER_WIDTH / 2));
        doShoot();
        autoShootInterval = setInterval(doShoot, 400);
    }, { passive: false });

    canvas.addEventListener('touchmove', function(e) {
        e.preventDefault();
        if (!touchActive || !isPlaying) return;
        playerX = Math.max(0, Math.min(canvas.width - PLAYER_WIDTH,
            getCanvasX(e.touches[0]) - PLAYER_WIDTH / 2));
    }, { passive: false });

    canvas.addEventListener('touchend', function(e) {
        e.preventDefault();
        stopAutoShoot();
    }, { passive: false });

    canvas.addEventListener('touchcancel', function() {
        stopAutoShoot();
    }, { passive: false });

    var tc = document.getElementById('touchControls');
    if (tc) tc.style.display = 'none';
})();
