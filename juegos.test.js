/* Juega los ochenta juegos sin navegador y falla si alguno lanza una excepción.
 *
 *   node juegos.test.js            los ochenta
 *   node juegos.test.js snake pong sólo ésos
 *
 * Lo que busca son los errores que sólo salen JUGANDO, y sobre todo al terminar:
 * una función o una variable que se llama y no existe. Cargar la página no los
 * enseña. Así estuvieron rotos asteroids, spaceinvaders y whackamole —la partida
 * acababa en un ReferenceError y no salía ni el resultado ni «Jugar de nuevo»—.
 *
 * Cada juego corre en un `vm` con un DOM de mentira y un reloj de mentira: se
 * pulsa Iniciar, se le echan teclas, clics y toques con una semilla fija, y se
 * avanza el tiempo a mano. Cada vez que sale el popup del final se pulsa «Jugar
 * de nuevo» y se sigue. Después se pausa y se comprueba que no corre nada.
 *
 * NO dice si el juego se ve bien: aquí no se pinta nada (→ docs/trampas.md). */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FRAMES = 6000;          // 100 s de partida: whackamole y tiroalblanco duran 60
const TOPE_MS = 2500;         // de reloj real por juego, para que una IA lenta no lo pare
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8');

/* ── DOM de mentira ─────────────────────────────────────────────────────── */
function makeWorld(html) {
    let now = 1000, nextId = 1, seed = 20240607;
    const queue = new Map();
    const errors = [];
    const guard = (fn, args, self) => {
        try { return fn.apply(self, args || []); }
        catch (e) {
            const at = ((e.stack || '').match(/[\w-]+\/main\.js:\d+/) || ['?'])[0];
            const msg = (e.message || e) + '  (' + at + ')';
            if (!errors.includes(msg)) errors.push(msg);
        }
    };

    class Target {
        constructor() { this._l = []; }
        addEventListener(type, fn, o) { if (fn) this._l.push({ type, fn, cap: o === true || !!(o && o.capture), once: !!(o && o.once) }); }
        removeEventListener(type, fn) { this._l = this._l.filter(l => l.type !== type || l.fn !== fn); }
        dispatchEvent(e) {
            const chain = [];
            e.target = this;
            for (let n = this; n; n = n.parentNode) chain.push(n);
            if (this !== document && !chain.includes(document)) chain.push(document);
            if (!chain.includes(win)) chain.push(win);
            const run = (n, cap) => {
                e.currentTarget = n;
                for (const l of n._l.slice()) {
                    if (l.type !== e.type || (n !== this && l.cap !== cap) || e._now) continue;
                    if (l.once) n.removeEventListener(l.type, l.fn);
                    guard(l.fn.handleEvent || l.fn, [e], n);
                }
                if (!cap && typeof n['on' + e.type] === 'function') guard(n['on' + e.type], [e], n);
            };
            for (const n of chain.slice(1).reverse()) { if (e._stop) return true; run(n, true); }
            for (const n of e.bubbles === false ? chain.slice(0, 1) : chain) { if (e._stop) break; run(n, false); }
            return !e.defaultPrevented;
        }
    }

    const gradient = { addColorStop() {} };
    const ctx2d = canvas => new Proxy({ canvas, _w: {} }, {
        get(t, k) {
            if (k === 'canvas') return canvas;
            if (k in t._w) return t._w[k];
            if (k === 'measureText') return s => ({ width: String(s).length * 8, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 });
            if (/^create.*Gradient$|^createPattern$/.test(k)) return () => gradient;
            if (k === 'getImageData' || k === 'createImageData') return (a, b, w, h) => ({ data: new Uint8ClampedArray(4 * ((w || a) * (h || b) || 1)) });
            if (k === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
            if (k === 'getLineDash') return () => [];
            return () => {};
        },
        set(t, k, v) { t._w[k] = v; return true; }
    });

    const makeStyle = () => new Proxy({ setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; }, getPropertyValue(k) { return this[k] || ''; } },
        { get: (t, k) => k in t ? t[k] : '' });

    class El extends Target {
        constructor(tag) {
            super();
            this.tagName = tag.toUpperCase(); this.nodeName = this.tagName; this.nodeType = 1;
            this.children = []; this.parentNode = null; this.attrs = {}; this.dataset = {};
            this.style = makeStyle(); this.disabled = false; this.value = ''; this.id = '';
            this._cls = new Set(); this._text = ''; this.tabIndex = -1; this.scrollTop = 0; this.checked = false;
            const self = this;
            this.classList = {
                add: (...c) => c.forEach(x => self._cls.add(x)), remove: (...c) => c.forEach(x => self._cls.delete(x)),
                contains: c => self._cls.has(c), [Symbol.iterator]: () => self._cls[Symbol.iterator](),
                toggle(c, f) { const on = f === undefined ? !self._cls.has(c) : !!f; self._cls[on ? 'add' : 'delete'](c); return on; }
            };
        }
        get className() { return [...this._cls].join(' '); }
        set className(v) { this._cls = new Set(String(v).split(/\s+/).filter(Boolean)); }
        get parentElement() { return this.parentNode; }
        get childNodes() { return this.children; }
        get firstChild() { return this.children[0] || null; }
        get firstElementChild() { return this.children[0] || null; }
        get lastChild() { return this.children[this.children.length - 1] || null; }
        get nextSibling() { const s = this.parentNode && this.parentNode.children; return (s && s[s.indexOf(this) + 1]) || null; }
        get nextElementSibling() { return this.nextSibling; }
        get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
        set textContent(v) { this.children.forEach(c => { c.parentNode = null; }); this.children = []; this._text = String(v); }
        get innerText() { return this.textContent; }
        set innerText(v) { this.textContent = v; }
        get innerHTML() { return this._html || this._text; }
        set innerHTML(v) { this.textContent = ''; this._html = String(v); parse(this, String(v)); }
        get options() { return this.querySelectorAll('option'); }
        get selectedIndex() { return 0; }
        get isConnected() { for (let n = this; n; n = n.parentNode) if (n === root) return true; return false; }
        get offsetWidth() { return this.width || 400; }
        get offsetHeight() { return this.height || 400; }
        get clientWidth() { return this.offsetWidth; }
        get clientHeight() { return this.offsetHeight; }
        get offsetParent() { return this.parentNode; }
        insertAdjacentHTML(_, h) { parse(this, h); }
        appendChild(c) { return this.insertBefore(c, null); }
        append(...c) { c.forEach(x => typeof x === 'object' ? this.appendChild(x) : (this._text += x)); }
        prepend(c) { this.insertBefore(c, this.children[0] || null); }
        insertBefore(c, ref) {
            if (c.isFragment) { c.children.slice().forEach(x => this.insertBefore(x, ref)); return c; }
            if (c.parentNode) c.parentNode.removeChild(c);
            const i = ref ? this.children.indexOf(ref) : -1;
            this.children.splice(i < 0 ? this.children.length : i, 0, c); c.parentNode = this; return c;
        }
        removeChild(c) { this.children = this.children.filter(x => x !== c); c.parentNode = null; return c; }
        replaceChildren(...c) { this.textContent = ''; this.append(...c); }
        remove() { if (this.parentNode) this.parentNode.removeChild(this); }
        setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); if (k === 'class') this.className = v; if (k === 'disabled') this.disabled = true; if (k.startsWith('data-')) this.dataset[camel(k)] = String(v); }
        getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
        hasAttribute(k) { return k in this.attrs; }
        removeAttribute(k) { delete this.attrs[k]; if (k === 'disabled') this.disabled = false; }
        matches(sel) { return sel.split(',').some(s => matchChain(this, s.trim().split(/\s*>\s*|\s+/))); }
        closest(sel) { for (let n = this; n; n = n.parentNode) if (n.matches && n.matches(sel)) return n; return null; }
        contains(o) { for (let n = o; n; n = n.parentNode) if (n === this) return true; return false; }
        querySelectorAll(sel) { const out = []; (function walk(n) { for (const c of n.children) { if (c.matches(sel)) out.push(c); walk(c); } })(this); return out; }
        querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
        getElementsByTagName(t) { return this.querySelectorAll(t); }
        getElementsByClassName(c) { return this.querySelectorAll('.' + c); }
        getBoundingClientRect() { const w = this.offsetWidth, h = this.offsetHeight; return { left: 0, top: 0, x: 0, y: 0, width: w, height: h, right: w, bottom: h }; }
        getContext() { return this._ctx || (this._ctx = ctx2d(this)); }
        focus() { document.activeElement = this; } blur() { document.activeElement = body; } select() {} scrollIntoView() {}
        animate() { return { finished: Promise.resolve(), cancel() {} }; }
        cloneNode() { const c = new El(this.tagName); c.className = this.className; c._text = this._text; return c; }
        click() { if (!this.disabled) this.dispatchEvent(event('click')); }
    }

    const camel = k => k.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase());
    function matchOne(n, s) {
        const m = s.match(/^([\w-]+|\*)?((?:[#.][\w-]+|\[[^\]]+\]|:[\w-]+(?:\([^)]*\))?)*)$/);
        if (!m) return false;
        if (m[1] && m[1] !== '*' && n.tagName !== m[1].toUpperCase()) return false;
        return (m[2].match(/[#.][\w-]+|\[[^\]]+\]|:[\w-]+(?:\([^)]*\))?/g) || []).every(p => {
            if (p[0] === '#') return n.id === p.slice(1);
            if (p[0] === '.') return n._cls.has(p.slice(1));
            if (p[0] === '[') { const [, k, v] = p.match(/\[([\w-]+)(?:[~^*$|]?=["']?([^"'\]]*)["']?)?\]/); const x = k.startsWith('data-') ? n.dataset[camel(k)] : n.attrs[k]; return v === undefined ? x !== undefined : x === v; }
            if (p.startsWith(':not(')) return !n.matches(p.slice(5, -1));
            return p === ':disabled' ? n.disabled : false;
        });
    }
    function matchChain(n, parts) {
        if (!matchOne(n, parts[parts.length - 1])) return false;
        if (parts.length === 1) return true;
        for (let p = n.parentNode; p; p = p.parentNode) if (p.tagName && matchChain(p, parts.slice(0, -1))) return true;
        return false;
    }
    const VOID = /^(meta|link|br|img|input|hr|source)$/i;
    function parse(parent, src) {
        const re = /<!--[\s\S]*?-->|<script[\s\S]*?<\/script>|<\/([\w-]+)\s*>|<([\w-]+)((?:\s+[\w:-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+)/g;
        let cur = parent, m;
        while ((m = re.exec(src))) {
            if (m[1]) { let n = cur; while (n !== parent && n.tagName !== m[1].toUpperCase()) n = n.parentNode; if (n !== parent) cur = n.parentNode; }
            else if (m[2]) {
                const e = new El(m[2]);
                for (const a of m[3].matchAll(/([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
                    const v = a[2] ?? a[3] ?? a[4] ?? '';
                    e.setAttribute(a[1], v);
                    if (a[1] === 'value') e.value = v;
                    if (a[1] === 'width' || a[1] === 'height') e[a[1]] = +v;
                    if (a[1] === 'style') for (const d of v.split(';')) { const [k, x] = d.split(':'); if (x) e.style[k.trim().replace(/-(\w)/g, (_, c) => c.toUpperCase())] = x.trim(); }
                }
                cur.appendChild(e);
                if (e.tagName === 'OPTION' && cur.tagName === 'SELECT' && (!cur.value || 'selected' in e.attrs)) cur.value = e.value;
                if (!m[4] && !VOID.test(m[2])) cur = e;
            } else if (m[5] && m[5].trim()) cur._text += m[5];
        }
    }

    const root = new El('html'), head = new El('head'), body = new El('body');
    const document = new Target(), win = new Target();
    root.appendChild(head); root.appendChild(body);
    Object.assign(document, {
        nodeType: 9, documentElement: root, head, body, activeElement: body, readyState: 'loading', hidden: false, visibilityState: 'visible', fonts: { ready: Promise.resolve(), load: () => Promise.resolve() },
        createElement: t => new El(t), createElementNS: (_, t) => new El(t), createTextNode: t => { const e = new El('#text'); e._text = t; return e; },
        createDocumentFragment: () => { const f = new El('#f'); f.isFragment = true; return f; },
        getElementById: id => root.querySelector('#' + id), querySelector: s => root.querySelector(s), querySelectorAll: s => root.querySelectorAll(s),
        getElementsByTagName: t => root.querySelectorAll(t), getElementsByClassName: c => root.querySelectorAll('.' + c), elementFromPoint: () => null, hasFocus: () => true
    });

    function event(type, o) {
        return Object.assign({ type, bubbles: true, cancelable: true, defaultPrevented: false, timeStamp: now, detail: 1,
            preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this._stop = true; }, stopImmediatePropagation() { this._stop = this._now = true; } }, o);
    }

    const add = (fn, ms, rep, args, raf) => { const id = nextId++; queue.set(id, { fn, t: now + (raf ? 0 : Math.max(1, +ms || 0)), rep, args, raf }); return id; };
    const del = id => { queue.delete(id); };
    const FakeDate = class extends Date { constructor(...a) { if (a.length) super(...a); else super(1.7e12 + now); } static now() { return 1.7e12 + now; } };
    const math = Object.create(Math, { random: { value: () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; } } });
    const store = {};

    Object.assign(win, {
        document, console: { log() {}, warn() {}, info() {}, error() {} }, Math: math, Date: FakeDate, performance: { now: () => now },
        requestAnimationFrame: fn => add(fn, 0, 0, null, true), cancelAnimationFrame: del,
        setTimeout: (fn, ms, ...a) => add(fn, ms, 0, a), setInterval: (fn, ms, ...a) => add(fn, ms, Math.max(4, +ms || 0), a), clearTimeout: del, clearInterval: del,
        getComputedStyle: e => new Proxy({}, { get: (_, k) => k === 'getPropertyValue' ? () => '' : k === 'display' ? (e.style.display || 'block') : '' }),
        MutationObserver: class { observe() {} disconnect() {} }, IntersectionObserver: class { observe() {} disconnect() {} }, ResizeObserver: class { observe() {} disconnect() {} },
        localStorage: { getItem: k => k in store ? store[k] : null, setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } },
        navigator: { userAgent: 'node', maxTouchPoints: 0 }, location: { pathname: '/', search: '', href: '', protocol: 'http:' }, screen: {},
        innerWidth: 1280, innerHeight: 900, devicePixelRatio: 1, matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
        CanvasRenderingContext2D: class { roundRect() {} }, Event: function (t) { return event(t); }, Element: El, HTMLElement: El,
        Path2D: class { constructor() { return new Proxy({}, { get: () => () => {} }); } }, Image: class {}, Touch: class {}, alert() {}, confirm: () => true
    });
    win.window = win.self = win.globalThis = win;
    const m = html.match(/<body[^>]*>([\s\S]*)<\/body>/);
    parse(body, m[1]);

    return {
        win, document, errors, event, guard,
        random: math.random,
        step(n) {
            for (let k = 0; k < n; k++) {
                now += 16.667;
                for (const [id, t] of [...queue].filter(q => !q[1].raf && q[1].t <= now).sort((a, b) => a[1].t - b[1].t)) {
                    if (!queue.has(id)) continue;
                    if (t.rep) t.t = now + t.rep; else queue.delete(id);
                    guard(t.fn, t.args);
                }
                for (const [id, t] of [...queue].filter(q => q[1].raf)) { if (queue.delete(id)) guard(t.fn, [now]); }
            }
        }
    };
}

/* ── Una partida ────────────────────────────────────────────────────────── */
const KEYS = [['ArrowLeft', 'ArrowLeft'], ['ArrowRight', 'ArrowRight'], ['ArrowUp', 'ArrowUp'], ['ArrowDown', 'ArrowDown'],
    [' ', 'Space'], ['Enter', 'Enter'], ['a', 'KeyA'], ['e', 'KeyE'], ['5', 'Digit5']];

function play(game) {
    const html = read(game + '/index.html');
    const w = makeWorld(html);
    const { win, document, event, step, random } = w;
    vm.createContext(win);
    const run = (src, name) => w.guard(() => vm.runInContext(src, win, { filename: name }));
    /* Los scripts, en el orden del index.html y con el inline de MobileLayout. */
    for (const s of html.matchAll(/<script(?:\s+src="([^"]+)")?\s*>([\s\S]*?)<\/script>/g)) {
        if (!s[1]) { run(s[2], game + '/index.html'); continue; }
        const file = path.join(game, s[1]);
        if (/fullscreen-btn|audio\.js/.test(file)) {
            /* el audio no se prueba aquí: cualquier GameAudio.x() existe y calla */
            if (/audio\.js/.test(file)) run('var GameAudio = new Proxy({}, { get: function () { return function () {}; } });', 'audio');
            continue;
        }
        run(read(file), file);
    }
    document.readyState = 'complete';
    document.dispatchEvent(event('DOMContentLoaded'));
    win.dispatchEvent(event('load'));
    step(10);

    const byId = id => document.getElementById(id);
    const start = byId('startBtn') || document.querySelector('.new-game-btn,.newGameBtn');
    if (start) start.click();
    step(20);

    const canvas = document.querySelector('.game-side canvas');
    const shown = p => p.style.display && p.style.display !== 'none';
    const t0 = process.hrtime.bigint();
    let ends = 0;
    for (let f = 0; f < FRAMES && Number(process.hrtime.bigint() - t0) / 1e6 < TOPE_MS; f += 14) {
        const pop = document.querySelectorAll('.popup,.result-overlay').find(shown);
        if (pop) {
            ends++;
            const again = byId('playAgainBtn') || pop.querySelector('button');
            if (again) again.click();
            step(14);
            if (shown(pop)) { w.errors.push('el popup del final no se cierra'); break; }
            continue;
        }
        if (random() < 0.5) {
            const k = KEYS[Math.floor(random() * KEYS.length)];
            const on = document.activeElement || document.body;
            on.dispatchEvent(event('keydown', { key: k[0], code: k[1], repeat: false }));
            step(6);
            on.dispatchEvent(event('keyup', { key: k[0], code: k[1] }));
        } else {
            const cells = document.querySelectorAll('.game-side button,.game-side [role="button"]').filter(b => !b.disabled && b.id !== 'mobileStartBtn');
            const on = canvas || cells[Math.floor(random() * cells.length)] || document.body;
            const x = random() * on.offsetWidth, y = random() * on.offsetHeight;
            const at = (type, x, y) => {
                const p = { identifier: 1, clientX: x, clientY: y, pageX: x, pageY: y, target: on };
                const touches = /end/.test(type) ? [] : [p];
                on.dispatchEvent(event(type, { clientX: x, clientY: y, pageX: x, pageY: y, offsetX: x, offsetY: y, button: 0, pointerId: 1,
                    ...(type.startsWith('touch') ? { touches, targetTouches: touches, changedTouches: [p] } : {}) }));
            };
            const [down, move, up] = random() < 0.3 ? ['touchstart', 'touchmove', 'touchend'] : ['mousedown', 'mousemove', 'mouseup'];
            const x2 = random() < 0.4 ? random() * on.offsetWidth : x, y2 = x2 === x ? y : random() * on.offsetHeight;
            if (down === 'mousedown') at('pointerdown', x, y);
            at(down, x, y); step(2); at(move, x2, y2); step(2); at(up, x2, y2);
            if (down === 'mousedown') { at('pointerup', x2, y2); at('click', x2, y2); }
        }
        step(8);
    }

    /* En pausa no puede correr NADA del juego, y al volver tiene que seguir. */
    const before = win.performance.now();
    win.GU.clock.pause();
    const hud = document.body.textContent;
    step(120);
    if (win.performance.now() !== win.performance.now() || win.performance.now() - before > 1) w.errors.push('el reloj sigue en pausa');
    if (document.body.textContent !== hud) w.errors.push('el HUD cambia en pausa');
    win.GU.clock.resume();
    step(30);
    return { errors: w.errors, ends };
}

/* ── Reparto ────────────────────────────────────────────────────────────── */
/* En hilos porque son ochenta partidas de más de un minuto simulado: en uno solo
 * se va a más de un minuto real, y una prueba lenta es una que no se ejecuta. */
const { Worker, isMainThread, parentPort } = require('worker_threads');

if (!isMainThread) {
    parentPort.on('message', g => parentPort.postMessage({ game: g, ...play(g) }));
} else {
    const all = fs.readdirSync(__dirname).filter(d => fs.existsSync(path.join(__dirname, d, 'main.js')));
    const asked = process.argv.slice(2);
    const games = asked.length ? asked : all;
    const queue = games.slice();
    const results = [];
    const threads = Math.min(4, queue.length, Math.max(1, require('os').cpus().length >> 1));

    const report = () => {
        results.sort((a, b) => games.indexOf(a.game) - games.indexOf(b.game));
        for (const r of results) {
            if (asked.length) console.log('  ' + r.game + ': ' + r.ends + ' finales');
            if (r.errors.length) console.log('  FALLO ' + r.game + '\n' + r.errors.slice(0, 4).map(e => '        ' + e).join('\n'));
        }
        const bad = results.filter(r => r.errors.length).length;
        console.log('\n' + (games.length - bad) + ' de ' + games.length + ' sin errores; ' +
            results.filter(r => r.ends).length + ' llegaron al final de alguna partida');
        process.exit(bad ? 1 : 0);
    };
    for (let i = 0; i < threads; i++) {
        const w = new Worker(__filename);
        const next = () => { if (queue.length) w.postMessage(queue.shift()); else w.terminate(); };
        w.on('message', r => { results.push(r); if (results.length === games.length) report(); else next(); });
        /* Un hilo que muere no puede pasar por un aprobado. */
        w.on('error', e => { console.error(e); process.exit(1); });
        next();
    }
}
