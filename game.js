// Game Configuration
const CONFIG = {
    canvas: {
        width: 480,
        height: 640,
        // Height of the floor strip at the bottom of the screen
        ground: 22
    },
    cake: {
        x: 120,
        // Scales the sprite, the hit circles and the floor/ceiling checks together
        size: 36,
        gravity: 0.6,
        jump: -10,
        maxVelocity: 12,
        // Hit shape: [x, y, radius] circles in the cake's own (rotating) frame,
        // in units of the 40px sprite. They cover the body a pixel inside the
        // art and leave out the cherry, so grazes go the player's way.
        hitCircles: [[-10, -10.5, 10], [10, -10.5, 10], [-10, 9.5, 10], [10, 9.5, 10]]
    },
    candles: {
        width: 60,
        gap: 180,
        spacing: 250,
        speed: 2.5,
        minHeight: 100,
        maxHeight: 350,
        // Space between the wax and the edge of the gap, occupied by the wick
        // and flame. Touching the flame counts as a hit.
        flameZone: 30,
        // The oval wax rim bulging past the end of the wax, as circles on the
        // wax end: [offset from the candle's centre line, radius]
        rimHit: [[0, 9], [-15, 8], [15, 8], [-24, 5], [24, 5]],
        // Flame circles: [distance from the wax end toward the gap, radius],
        // one for the round body of the flame and one for its tip
        flameHit: [[17, 9], [27, 3]]
    },
    powerups: {
        radius: 16,
        // Minimum candles between pickups, then a per-candle roll
        cooldown: 5,
        chance: 0.2,
        // While the magnet is active the cooldown is skipped and the roll is higher
        magnetChance: 0.35,
        magnetRange: 220,
        // Brief invulnerability after a shield pops, a revive, or ghost/shrink ending
        graceFrames: 90,
        speedFactor: 1.3,
        ghostSpeedFactor: 1.5,
        shrinkScale: 0.6
    },
    colors: {
        cake: '#ff6b9d',
        frosting: '#feca57',
        candle: '#ee5a6f',
        flame: '#feca57',
        background: ['#1a1a2e', '#16213e'],
        neon: ['#48dbfb', '#0abde3', '#10ac84', '#00d2d3']
    }
};

// Game feel: squash and stretch on the cake, and screen shake on big hits
const JUICE = {
    // Spring that pulls the cake's stretch back to 0 (wobbles for ~0.5s)
    springStiffness: 0.25,
    springDamping: 0.3,
    // Stretch amounts: +0.2 = 20% taller and 1/1.2 as wide
    flapStretch: 0.22,
    bounceSquash: -0.3,
    reviveStretch: 0.3,
    // Screen shake: "trauma" from 0 to 1 that fades out; the offset grows
    // with trauma squared so small bumps stay subtle
    maxShake: 12,       // px at full trauma
    maxShakeTilt: 1.2,  // degrees at full trauma
    traumaDecay: 0.035, // per step, so a full shake lasts about half a second
    deathTrauma: 1,
    shieldTrauma: 0.6,
    reviveTrauma: 0.7,
    // Candles reach this far past the screen edges so a shake never shows a gap
    edgeBleed: 20,
    // Wait before the game-over screen covers the death burst and shake
    gameOverDelayMs: 600
};
// Players who ask their OS for less motion get no screen shake
const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Sprites rendered by art/render_sprites.py at 4 image pixels per game pixel.
// The sizes and anchors here have to match that script.
const SPRITES = {
    cake: { src: 'assets/cake.png', size: 72 },
    cakeBlink: { src: 'assets/cake-blink.png', size: 72 },
    // The wax end is `above` px from the top, followed by one tile of wax with
    // the drips, then one plain tile that repeats down the rest of the candle
    candle: { src: 'assets/candle.png', width: 60, above: 20, tile: 68 }
};
const images = {};
// Candle body patterns for lit and snuffed candles
const candlePatterns = {};

function loadSprites() {
    return Promise.all(Object.entries(SPRITES).map(([name, sprite]) => new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
            images[name] = img;
            resolve();
        };
        img.onerror = () => reject(new Error('Could not load ' + sprite.src));
        img.src = sprite.src;
    })));
}

// A copy of an image faded toward the background colour. Snuffed candles use
// it instead of transparency, which would show the joins between their pieces.
function fadedCopy(img) {
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const c = canvas.getContext('2d');
    c.drawImage(img, 0, 0);
    c.globalCompositeOperation = 'source-atop';
    c.fillStyle = 'rgba(26, 26, 46, 0.65)';
    c.fillRect(0, 0, img.width, img.height);
    return canvas;
}

// The candle's repeating body tile as a vertical pattern in game pixels
function makeCandlePattern(ctx, img) {
    const S = SPRITES.candle;
    const k = img.width / S.width;
    const tile = document.createElement('canvas');
    tile.width = img.width;
    tile.height = Math.round(S.tile * k);
    tile.getContext('2d').drawImage(img, 0, -Math.round((S.above + S.tile) * k));
    const pattern = ctx.createPattern(tile, 'repeat-y');
    pattern.setTransform(new DOMMatrix().scale(1 / k));
    return pattern;
}

// Power-ups. weight = relative spawn odds; duration is in frames (60 = 1s),
// and items without one are instant or held until used.
const POWERUPS = {
    speedUp:    { icon: '⚡', label: 'SPEED UP',       color: '#feca57', weight: 14, duration: 360 },
    slowDown:   { icon: '🐢', label: 'SLOW DOWN',      color: '#1dd1a1', weight: 14, duration: 360 },
    shrink:     { icon: '🧁', label: 'MINI CAKE',      color: '#ff9ff3', weight: 12, duration: 420 },
    multiplier: { icon: '🍦', label: 'DOUBLE SCOOP',   color: '#ffeaa7', weight: 12, duration: 480 },
    preview:    { icon: '🔮', label: 'X-RAY FROSTING', color: '#a29bfe', weight: 10, duration: 600 },
    magnet:     { icon: '🧲', label: 'MAGNET',         color: '#ff6b6b', weight: 10, duration: 600 },
    shield:     { icon: '🛡️', label: 'SHIELD',         color: '#48dbfb', weight: 8 },
    snuffer:    { icon: '💨', label: 'CANDLE SNUFFER', color: '#dfe6e9', weight: 8 },
    ghost:      { icon: '👻', label: 'GHOST RUSH',     color: '#c8d6e5', weight: 6, duration: 300 },
    revive:     { icon: '❤️', label: 'EXTRA LIFE',     color: '#ff4757', weight: 4 }
};

// Game State
const game = {
    canvas: null,
    ctx: null,
    running: false,
    hasStarted: false,
    score: 0,
    highScore: 0,
    frames: 0,
    // Backing-store scale: canvas pixels per logical pixel (see resizeCanvas)
    scale: { x: 1, y: 1 },
    cake: {
        y: CONFIG.canvas.height / 2,
        velocity: 0,
        rotation: 0,
        // Squash and stretch: >0 taller and thinner, <0 shorter and wider
        stretch: 0,
        stretchVelocity: 0
    },
    // Screen shake strength, 0 to 1
    trauma: 0,
    candles: [],
    particles: [],
    // Pre-rolled top heights for upcoming candles (lets X-ray preview them)
    gapQueue: [],
    spawnDistance: 0,
    pickups: [],
    candlesSincePickup: 0,
    // Timed power-ups: type -> frames remaining
    effects: {},
    shield: false,
    revive: false,
    grace: 0,
    pendingSnuff: 0,
    toasts: [],
    // 'start', 'playing' or 'over'
    screen: 'start',
    // Steps since the page loaded (keeps running between games)
    ticks: 0
};

// Y coordinate of the floor surface
function groundY() {
    return CONFIG.canvas.height - CONFIG.canvas.ground;
}

// Initialize Game
function init() {
    game.canvas = document.getElementById('gameCanvas');
    game.ctx = game.canvas.getContext('2d');
    images.candleSnuffed = fadedCopy(images.candle);
    candlePatterns.lit = makeCandlePattern(game.ctx, images.candle);
    candlePatterns.snuffed = makeCandlePattern(game.ctx, images.candleSnuffed);

    // Match the backing store to the on-screen size so the game stays crisp
    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);

    // Load high score
    game.highScore = parseInt(localStorage.getItem('flappyCakeHighScore') || '0');
    updateHighScoreDisplay();

    // Initialize background
    initBackground();

    // Event listeners
    document.getElementById('startButton').addEventListener('click', startGame);
    document.getElementById('restartButton').addEventListener('click', startGame);

    document.addEventListener('keydown', (e) => {
        if (e.code !== 'Space' && e.code !== 'Enter') return;
        if (game.running) {
            if (e.code === 'Space') {
                e.preventDefault();
                jump();
            }
            return;
        }
        // Space or Enter also presses Play. On the game-over screen, wait a
        // moment so a last panicked flap doesn't restart straight away.
        const ready = game.screen === 'start' ||
            (document.getElementById('gameOverScreen').classList.contains('active') &&
             performance.now() - screenShownAt > 400);
        if (ready && !e.repeat) {
            e.preventDefault();
            startGame();
        }
    });

    // pointerdown covers mouse, touch and pen without the tap delay
    game.canvas.addEventListener('pointerdown', (e) => {
        if (game.running) {
            e.preventDefault();
            jump();
        }
    });

    // Put the start-screen cake on its spot once the web font has laid out
    placeAttractCake();
    game.cake.y = attract.y;
    if (document.fonts) document.fonts.ready.then(placeAttractCake);
    window.addEventListener('resize', placeAttractCake);

    // Start animation loop
    requestAnimationFrame(gameLoop);
}

// Resize Canvas
// The game logic always works in CONFIG.canvas units (480x640). The canvas
// element is scaled by CSS to fill the viewport, so here we size the backing
// store to the real on-screen pixel count (including device pixel ratio) and
// remember the scale factor, which render() applies as a transform.
function resizeCanvas() {
    const rect = game.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(rect.width * dpr));
    const height = Math.max(1, Math.round(rect.height * dpr));

    if (game.canvas.width !== width || game.canvas.height !== height) {
        game.canvas.width = width;
        game.canvas.height = height;
    }

    game.scale.x = width / CONFIG.canvas.width;
    game.scale.y = height / CONFIG.canvas.height;
}

// Background
// A parallax landscape: sky, stars, moon, aurora ribbons, far frosting hills,
// a skyline of giant cakes, near hills with sprinkles, and drifting bokeh.
// It scrolls with the game and moves to the next theme every 10 points.
const THEMES = [
    { // Midnight
        sky: ['#14122b', '#2b2456'], glow: '#ff6b9d', stars: 1, moon: '#fff1d6',
        aurora: ['#ff6b9d', '#48dbfb'], auroraAlpha: 0.1,
        far: '#2c2558', mid: '#221c47', near: '#1a1538', lights: '#ffd28a'
    },
    { // Sunset
        sky: ['#2a1745', '#ff8a5c'], glow: '#ffb46b', stars: 0.2, moon: '#ffe3a3',
        aurora: ['#ffd166', '#ff6b9d'], auroraAlpha: 0.08,
        far: '#8a3f73', mid: '#62295f', near: '#3e1b4a', lights: '#ffe9a8'
    },
    { // Mint
        sky: ['#0b2531', '#1f8a85'], glow: '#7dffd8', stars: 0.5, moon: '#e6fff7',
        aurora: ['#7dffd8', '#a29bfe'], auroraAlpha: 0.14,
        far: '#1a5a61', mid: '#12434c', near: '#0b2e38', lights: '#fff3b0'
    },
    { // Aurora
        sky: ['#060a1d', '#172650'], glow: '#55efc4', stars: 1, moon: '#dff9ff',
        aurora: ['#55efc4', '#a29bfe'], auroraAlpha: 0.34,
        far: '#1d2c56', mid: '#142145', near: '#0c1633', lights: '#b8fff0'
    },
    { // Cotton candy
        sky: ['#3a2270', '#e27ab2'], glow: '#ffc2e2', stars: 0.35, moon: '#ffffff',
        aurora: ['#ffffff', '#ffc2e2'], auroraAlpha: 0.12,
        far: '#93509a', mid: '#6d3a84', near: '#4a2766', lights: '#fff0f8'
    }
];
const THEME_POINTS = 10;         // score between theme changes
const THEME_FADE_STEPS = 150;    // cross-fade length (2.5s)
const IDLE_THEME_STEPS = 60 * 7; // the start screen cycles themes on its own
const SPRINKLE_COLORS = ['#ff6b9d', '#feca57', '#48dbfb', '#55efc4', '#ffffff'];

const bg = {
    from: 0, to: 0, fade: 1, idle: 0,
    scroll: 0, speed: 1,
    stars: [], bokeh: [], cakes: [], sprinkles: [],
    theme: null
};

function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [n >> 16, (n >> 8) & 255, n & 255];
}
THEMES.forEach(t => {
    t.rgb = {};
    Object.keys(t).forEach(k => {
        if (typeof t[k] === 'string') t.rgb[k] = hexToRgb(t[k]);
        else if (Array.isArray(t[k])) t.rgb[k] = t[k].map(hexToRgb);
    });
});

function mixRgb(a, b, t) {
    return `rgb(${Math.round(a[0] + (b[0] - a[0]) * t)}, ${Math.round(a[1] + (b[1] - a[1]) * t)}, ${Math.round(a[2] + (b[2] - a[2]) * t)})`;
}
function withAlpha(rgbString, alpha) {
    return rgbString.replace('rgb(', 'rgba(').replace(')', `, ${alpha})`);
}

// The theme of the moment, part-way through a cross-fade if one is running
function currentTheme() {
    const a = THEMES[bg.from].rgb;
    const b = THEMES[bg.to].rgb;
    const t = bg.fade * bg.fade * (3 - 2 * bg.fade); // smoothstep
    const out = {};
    Object.keys(a).forEach(k => {
        out[k] = Array.isArray(a[k][0]) ? a[k].map((c, i) => mixRgb(c, b[k][i], t)) : mixRgb(a[k], b[k], t);
    });
    const A = THEMES[bg.from], B = THEMES[bg.to];
    out.stars = A.stars + (B.stars - A.stars) * t;
    out.auroraAlpha = A.auroraAlpha + (B.auroraAlpha - A.auroraAlpha) * t;
    return out;
}

function setTheme(index) {
    index %= THEMES.length;
    if (index === bg.to) return;
    // Start the new fade from wherever the old one had got to
    if (bg.fade < 0.5) bg.to = bg.from;
    bg.from = bg.to;
    bg.to = index;
    bg.fade = 0;
}

// Wrap x into [-margin, width + margin) for a layer scrolled by `offset`
function wrapX(x, offset, period) {
    return ((x - offset) % period + period) % period;
}

function initBackground() {
    const W = CONFIG.canvas.width;
    const H = CONFIG.canvas.height;

    // Stars in three depths
    for (let i = 0; i < 110; i++) {
        bg.stars.push({
            x: Math.random() * W,
            y: Math.random() * H * 0.75,
            size: Math.random() * 1.8 + 0.4,
            depth: [0.02, 0.04, 0.07][i % 3],
            brightness: Math.random(),
            twinkle: Math.random() * Math.PI * 2
        });
    }

    // Soft out-of-focus lights that drift upward
    const bokehColors = [CONFIG.colors.cake, CONFIG.colors.frosting, CONFIG.colors.neon[0], '#ffffff'];
    for (let i = 0; i < 14; i++) {
        bg.bokeh.push({
            x: Math.random() * W,
            y: Math.random() * H,
            radius: Math.random() * 14 + 8,
            alpha: Math.random() * 0.09 + 0.05,
            speed: Math.random() * 0.25 + 0.12,
            drift: Math.random() * Math.PI * 2,
            color: bokehColors[Math.floor(Math.random() * bokehColors.length)]
        });
    }

    // A strip of giant tiered cakes for the skyline; it repeats every SKYLINE px
    let x = 20;
    while (x < SKYLINE - 60) {
        const tiers = [];
        let w = 50 + Math.random() * 50;
        const count = 1 + Math.floor(Math.random() * 3);
        for (let t = 0; t < count; t++) {
            const drips = [];
            for (let d = 0; d < Math.floor(w / 9); d++) drips.push(3 + Math.random() * 8);
            tiers.push({ w, h: 22 + Math.random() * 22, drips });
            w *= 0.62 + Math.random() * 0.12;
        }
        bg.cakes.push({ x, tiers, candles: 1 + Math.floor(Math.random() * 3), phase: Math.random() * 10 });
        x += tiers[0].w + 18 + Math.random() * 40;
    }

    // Sprinkles scattered over the near hills; they repeat every NEAR_PERIOD px
    for (let i = 0; i < 40; i++) {
        bg.sprinkles.push({
            x: Math.random() * NEAR_PERIOD,
            depth: 6 + Math.random() * 40,
            angle: Math.random() * Math.PI,
            color: SPRINKLE_COLORS[i % SPRINKLE_COLORS.length]
        });
    }
}

const SKYLINE = 900;
const NEAR_PERIOD = 720;

// Height of the hill lines: a few sine waves whose periods divide the layer's
// repeat length, so the layer tiles seamlessly
function farHill(x) {
    const k = Math.PI * 2 / 960;
    return 455 - Math.sin(x * k * 2 + 1) * 34 - Math.sin(x * k * 5 + 2) * 14 - Math.sin(x * k * 9) * 5;
}
function nearHill(x) {
    const k = Math.PI * 2 / NEAR_PERIOD;
    return 570 - Math.sin(x * k * 2 + 0.5) * 18 - Math.sin(x * k * 5 + 3) * 9;
}

function updateBackground() {
    // Scroll with the candles while playing, drift gently otherwise
    const target = game.running && game.hasStarted ? getDifficulty().speed * speedMultiplier() : 0.8;
    bg.speed += (target - bg.speed) * 0.05;
    bg.scroll += bg.speed;

    // Themes: by score while playing, on a timer on the start screen
    if (game.running) {
        setTheme(Math.floor(game.score / THEME_POINTS));
    } else if (game.screen === 'start' && ++bg.idle >= IDLE_THEME_STEPS) {
        bg.idle = 0;
        setTheme(bg.to + 1);
    }
    bg.fade = Math.min(1, bg.fade + 1 / THEME_FADE_STEPS);

    bg.stars.forEach(star => { star.twinkle += 0.03 + star.depth * 0.5; });

    // Float bokeh lights upward with a gentle sideways wobble
    bg.bokeh.forEach(light => {
        light.y -= light.speed;
        light.drift += 0.01;
        light.x += Math.sin(light.drift) * 0.15;
        if (light.y + light.radius < 0) {
            light.y = CONFIG.canvas.height + light.radius;
            light.x = Math.random() * CONFIG.canvas.width;
        }
    });
}

// Sky gradient and horizon glow (drawn before the screen-shake transform)
function drawSky(ctx, theme) {
    const W = CONFIG.canvas.width;
    const H = CONFIG.canvas.height;
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, theme.sky[0]);
    sky.addColorStop(1, theme.sky[1]);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);

    const glow = ctx.createRadialGradient(W / 2, H * 0.78, 10, W / 2, H * 0.78, W * 0.9);
    glow.addColorStop(0, withAlpha(theme.glow, 0.28));
    glow.addColorStop(1, withAlpha(theme.glow, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
}

// Everything between the sky and the candles
function drawScenery(ctx, theme) {
    const W = CONFIG.canvas.width;
    const bleed = JUICE.edgeBleed;
    const t = performance.now() / 1000;
    const span = W + bleed * 2;

    // Stars
    if (theme.stars > 0.01) {
        bg.stars.forEach(star => {
            const x = wrapX(star.x, bg.scroll * star.depth, span) - bleed;
            const a = (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(star.twinkle))) * star.brightness * theme.stars;
            ctx.fillStyle = `rgba(255, 255, 255, ${a})`;
            ctx.fillRect(x, star.y, star.size, star.size);
        });
    }

    // Moon with a soft halo
    const mx = 395, my = 282;
    const halo = ctx.createRadialGradient(mx, my, 10, mx, my, 110);
    halo.addColorStop(0, withAlpha(theme.moon, 0.35));
    halo.addColorStop(1, withAlpha(theme.moon, 0));
    ctx.fillStyle = halo;
    ctx.fillRect(mx - 110, my - 110, 220, 220);
    ctx.fillStyle = theme.moon;
    ctx.beginPath();
    ctx.arc(mx, my, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.06)';
    [[-8, -6, 6], [9, 5, 4], [-3, 11, 3]].forEach(([dx, dy, r]) => {
        ctx.beginPath();
        ctx.arc(mx + dx, my + dy, r, 0, Math.PI * 2);
        ctx.fill();
    });

    // Aurora ribbons swaying across the sky
    if (theme.auroraAlpha > 0.01) {
        theme.aurora.forEach((color, i) => {
            const base = 170 + i * 70;
            const grad = ctx.createLinearGradient(0, base - 70, 0, base + 40);
            grad.addColorStop(0, withAlpha(color, 0));
            grad.addColorStop(0.6, withAlpha(color, theme.auroraAlpha));
            grad.addColorStop(1, withAlpha(color, 0));
            ctx.fillStyle = grad;
            ctx.beginPath();
            const off = bg.scroll * 0.03 + i * 200;
            for (let x = -bleed; x <= W + bleed; x += 12) {
                const y = base + Math.sin((x + off) * 0.011 + t * 0.45 + i) * 26 + Math.sin((x + off) * 0.027 + t * 0.8) * 9;
                if (x === -bleed) ctx.moveTo(x, y - 70); else ctx.lineTo(x, y - 70);
            }
            for (let x = W + bleed; x >= -bleed; x -= 12) {
                const y = base + Math.sin((x + off) * 0.011 + t * 0.45 + i) * 26 + Math.sin((x + off) * 0.027 + t * 0.8) * 9;
                ctx.lineTo(x, y + 40);
            }
            ctx.closePath();
            ctx.fill();
        });
    }

    const bottom = groundY() + bleed;

    // Far frosting hills
    const farOff = bg.scroll * 0.12;
    ctx.fillStyle = theme.far;
    ctx.beginPath();
    ctx.moveTo(-bleed, bottom);
    for (let x = -bleed; x <= W + bleed; x += 8) ctx.lineTo(x, farHill(x + farOff));
    ctx.lineTo(W + bleed, bottom);
    ctx.closePath();
    ctx.fill();

    // Skyline of giant cakes with tiny candles
    const skyOff = bg.scroll * 0.28;
    const skyBase = 520;
    bg.cakes.forEach(cake => {
        const x0 = wrapX(cake.x, skyOff, SKYLINE) - 120;
        if (x0 > W + bleed || x0 + cake.tiers[0].w < -bleed) return;
        ctx.fillStyle = theme.mid;
        let y = skyBase;
        const cx = x0 + cake.tiers[0].w / 2;
        cake.tiers.forEach(tier => {
            y -= tier.h;
            ctx.fillStyle = theme.mid;
            roundTopRect(ctx, cx - tier.w / 2, y, tier.w, tier.h + 1, 6);
            ctx.fill();
            // Frosting along the top with drips running down
            ctx.fillStyle = theme.far;
            roundTopRect(ctx, cx - tier.w / 2, y, tier.w, 5, 5);
            ctx.fill();
            const step = tier.w / tier.drips.length;
            tier.drips.forEach((len, d) => {
                const dx = cx - tier.w / 2 + step * (d + 0.5);
                ctx.fillRect(dx - 2.2, y + 4, 4.4, len - 2.2);
                ctx.beginPath();
                ctx.arc(dx, y + 2 + len, 2.2, 0, Math.PI * 2);
                ctx.fill();
            });
        });
        // Candles on the top tier, each with a flickering speck of light
        const top = cake.tiers[cake.tiers.length - 1];
        for (let c = 0; c < cake.candles; c++) {
            const px = cx + (c - (cake.candles - 1) / 2) * Math.min(12, top.w / (cake.candles + 1));
            ctx.fillStyle = theme.mid;
            ctx.fillRect(px - 1.5, y - 10, 3, 10);
            const flick = 0.75 + 0.25 * Math.sin(t * 9 + cake.phase + c * 2);
            ctx.fillStyle = withAlpha(theme.lights, 0.9 * flick);
            ctx.beginPath();
            ctx.arc(px, y - 13, 2.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = withAlpha(theme.lights, 0.18 * flick);
            ctx.beginPath();
            ctx.arc(px, y - 13, 7, 0, Math.PI * 2);
            ctx.fill();
        }
    });
    ctx.fillStyle = theme.mid;
    ctx.fillRect(-bleed, skyBase, W + bleed * 2, bottom - skyBase);

    // Near hills with sprinkles
    const nearOff = bg.scroll * 0.5;
    ctx.fillStyle = theme.near;
    ctx.beginPath();
    ctx.moveTo(-bleed, bottom);
    for (let x = -bleed; x <= W + bleed; x += 8) ctx.lineTo(x, nearHill(x + nearOff));
    ctx.lineTo(W + bleed, bottom);
    ctx.closePath();
    ctx.fill();
    ctx.lineCap = 'round';
    ctx.lineWidth = 2.5;
    bg.sprinkles.forEach(sp => {
        const x = wrapX(sp.x, nearOff, NEAR_PERIOD) - 120;
        if (x < -bleed || x > W + bleed) return;
        const y = nearHill(x + nearOff) + sp.depth;
        if (y > groundY() - 3) return;
        ctx.strokeStyle = sp.color;
        ctx.globalAlpha = 0.55;
        ctx.beginPath();
        ctx.moveTo(x - Math.cos(sp.angle) * 3, y - Math.sin(sp.angle) * 3);
        ctx.lineTo(x + Math.cos(sp.angle) * 3, y + Math.sin(sp.angle) * 3);
        ctx.stroke();
    });
    ctx.globalAlpha = 1;

    // Bokeh lights
    bg.bokeh.forEach(light => {
        const x = wrapX(light.x, bg.scroll * 0.4, span) - bleed;
        const glow = ctx.createRadialGradient(x, light.y, 0, x, light.y, light.radius);
        glow.addColorStop(0, light.color);
        glow.addColorStop(0.7, light.color);
        glow.addColorStop(1, light.color + '00');
        ctx.globalAlpha = light.alpha;
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(x, light.y, light.radius, 0, Math.PI * 2);
        ctx.fill();
    });
    ctx.globalAlpha = 1;
}

// Path helper: rectangle with rounded top corners
function roundTopRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x, y + h);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h);
    ctx.closePath();
}

// When the game-over screen appeared (for the keyboard restart delay)
let screenShownAt = 0;

// Start Game
function startGame() {
    // Browsers suspend audio until a user gesture; the button click is one
    if (audioContext.state === 'suspended') {
        audioContext.resume();
    }

    game.running = true;
    game.screen = 'playing';
    game.hasStarted = false;
    game.score = 0;
    game.frames = 0;
    game.cake.y = CONFIG.canvas.height / 2;
    game.cake.velocity = 0;
    game.cake.rotation = 0;
    game.cake.stretch = 0;
    game.cake.stretchVelocity = 0;
    game.trauma = 0;
    game.candles = [];
    game.particles = [];
    game.gapQueue = [];
    game.spawnDistance = CONFIG.candles.spacing / 2;
    game.pickups = [];
    game.candlesSincePickup = 0;
    game.effects = {};
    game.shield = false;
    game.revive = false;
    game.grace = 0;
    game.pendingSnuff = 0;
    game.toasts = [];

    // Hide screens, show the in-game score
    document.getElementById('startScreen').classList.remove('active');
    document.getElementById('gameOverScreen').classList.remove('active');
    document.getElementById('gameContainer').classList.add('playing');
    document.activeElement && document.activeElement.blur && document.activeElement.blur();

    updateScoreDisplay();
}

// Jump
function jump() {
    game.hasStarted = true;
    game.cake.velocity = CONFIG.cake.jump;
    setStretch(JUICE.flapStretch);
    playSound('jump');
}

// Game Loop
// Physics runs in fixed 60 Hz steps so the game plays the same speed on
// 60, 120 and 144 Hz screens
const STEP_MS = 1000 / 60;
let lastFrameTime = null;
let stepAccumulator = 0;

function gameLoop(now) {
    if (lastFrameTime !== null) {
        // Cap the catch-up after a stall (e.g. a background tab)
        stepAccumulator += Math.min(now - lastFrameTime, 250);
    }
    lastFrameTime = now;
    // The 1ms slack absorbs timer jitter so a 60 Hz screen gets exactly one
    // step per frame instead of an occasional 0 or 2
    while (stepAccumulator >= STEP_MS - 1) {
        update();
        stepAccumulator -= STEP_MS;
    }
    render();
    requestAnimationFrame(gameLoop);
}

// Update Game State
function update() {
    game.ticks++;
    updateJuice();
    updateBackground();
    if (!game.running) {
        if (game.screen === 'start') updateAttract();
        // Let the death burst fly while the game-over screen is up
        updateParticles();
        return;
    }

    game.frames++;

    updateEffects();
    const speedMul = speedMultiplier();

    // Update cake physics (only if game has started)
    if (game.hasStarted) {
        game.cake.velocity += CONFIG.cake.gravity;
        game.cake.velocity = Math.min(game.cake.velocity, CONFIG.cake.maxVelocity);
        game.cake.y += game.cake.velocity;

        // Update rotation based on velocity
        game.cake.rotation = Math.min(Math.max(game.cake.velocity * 3, -30), 90);
    }

    // Check boundaries (only if game has started)
    const half = cakeHalf();
    if (game.hasStarted && (game.cake.y + half > groundY() || game.cake.y - half < 0)) {
        const hitFloor = game.cake.y + half > groundY();
        game.cake.y = Math.min(Math.max(game.cake.y, half), groundY() - half);
        if (game.grace <= 0 && takeHit()) return;
        // Survived: bounce off the floor or ceiling
        game.cake.velocity = hitFloor ? CONFIG.cake.jump : 2;
        setStretch(JUICE.bounceSquash);
    }

    // Spawn candles by distance travelled so spacing stays constant at any speed
    if (game.hasStarted) {
        game.spawnDistance += getDifficulty().speed * speedMul;
        if (game.spawnDistance >= CONFIG.candles.spacing) {
            game.spawnDistance -= CONFIG.candles.spacing;
            spawnCandle();
        }
    }

    // Ghost trail
    if (game.effects.ghost && game.frames % 2 === 0) {
        createParticles(CONFIG.cake.x - half, game.cake.y, 1, POWERUPS.ghost.color);
    }

    const ignoreCandles = game.effects.ghost || game.grace > 0;

    // Update candles
    for (let i = game.candles.length - 1; i >= 0; i--) {
        const candle = game.candles[i];
        candle.x -= candle.speed * speedMul;

        // Remove off-screen candles
        if (candle.x + CONFIG.candles.width < 0) {
            game.candles.splice(i, 1);
            continue;
        }

        // Score point
        if (!candle.scored && candle.x + CONFIG.candles.width < CONFIG.cake.x) {
            candle.scored = true;
            game.score += game.effects.multiplier ? 2 : 1;
            updateScoreDisplay();
            createParticles(CONFIG.cake.x, game.cake.y, 15, CONFIG.colors.frosting);
            createParticles(CONFIG.cake.x, game.cake.y, 10, CONFIG.colors.cake);
            animateScorePop();
            playSound('score');
        }

        // Collision detection
        if (!candle.snuffed && !ignoreCandles && checkCollision(candle)) {
            if (takeHit()) return;
            break;
        }
    }

    updatePickups(speedMul);
    updateToasts();

    // Update particles
    updateParticles();
}

// Get Difficulty Multipliers Based on Score
function getDifficulty() {
    const level = Math.floor(game.score / 10);

    // Gap shrinks: 180 -> 120 (33% reduction at level 5)
    const gapReduction = Math.min(level * 12, 60);
    const gap = CONFIG.candles.gap - gapReduction;

    // Speed increases: 2.5 -> 4.5 (80% faster at level 5)
    const speedIncrease = Math.min(level * 0.4, 2);
    const speed = CONFIG.candles.speed + speedIncrease;

    // Height randomness increases (more extreme heights)
    const heightVariance = Math.min(level * 15, 75);
    const minHeight = CONFIG.candles.minHeight - heightVariance;
    const maxHeight = CONFIG.candles.maxHeight + heightVariance;

    return { gap, speed, minHeight, maxHeight };
}

function rollTopHeight() {
    const difficulty = getDifficulty();
    return Math.random() * (difficulty.maxHeight - difficulty.minHeight) + difficulty.minHeight;
}

// Spawn Candle
function spawnCandle() {
    const difficulty = getDifficulty();
    while (game.gapQueue.length < 3) {
        game.gapQueue.push(rollTopHeight());
    }
    const topHeight = game.gapQueue.shift();
    game.gapQueue.push(rollTopHeight());

    const candle = {
        x: CONFIG.canvas.width,
        topHeight: topHeight,
        bottomY: topHeight + difficulty.gap,
        scored: false,
        snuffed: false,
        speed: difficulty.speed,
        // Random phase so the flames don't all flicker in sync
        flicker: Math.random() * Math.PI * 2
    };
    if (game.pendingSnuff > 0) {
        candle.snuffed = true;
        game.pendingSnuff--;
    }
    game.candles.push(candle);

    maybeSpawnPickup(candle);
}

// Half the cake's current hitbox size (smaller while shrunk)
function cakeHalf() {
    const scale = game.effects.shrink ? CONFIG.powerups.shrinkScale : 1;
    return CONFIG.cake.size * scale / 2;
}

function speedMultiplier() {
    const P = CONFIG.powerups;
    let mul = 1;
    if (game.effects.speedUp) mul *= P.speedFactor;
    if (game.effects.slowDown) mul /= P.speedFactor;
    if (game.effects.ghost) mul *= P.ghostSpeedFactor;
    return mul;
}

function updateEffects() {
    for (const type in game.effects) {
        game.effects[type]--;
        if (game.effects[type] <= 0) {
            delete game.effects[type];
            // Don't kill the player the instant they turn solid or grow back
            if (type === 'ghost' || type === 'shrink') {
                game.grace = Math.max(game.grace, CONFIG.powerups.graceFrames);
            }
        }
    }
    if (game.grace > 0) game.grace--;
}

function rollPowerupType() {
    const types = Object.keys(POWERUPS).filter(type =>
        !(type === 'shield' && game.shield) &&
        !(type === 'revive' && game.revive) &&
        !(type === 'magnet' && game.effects.magnet)
    );
    const total = types.reduce((sum, type) => sum + POWERUPS[type].weight, 0);
    let roll = Math.random() * total;
    for (const type of types) {
        roll -= POWERUPS[type].weight;
        if (roll < 0) return type;
    }
    return types[types.length - 1];
}

// Maybe drop a pickup halfway between this candle and the next one, roughly
// on the line between their two gaps so it's reachable with a bit of effort.
function maybeSpawnPickup(candle) {
    const P = CONFIG.powerups;
    game.candlesSincePickup++;

    if (game.pickups.length > 0) return;
    const magnet = !!game.effects.magnet;
    if (!magnet && game.candlesSincePickup < P.cooldown) return;
    if (Math.random() >= (magnet ? P.magnetChance : P.chance)) return;

    const gap = getDifficulty().gap;
    const here = candle.topHeight + gap / 2;
    const next = game.gapQueue[0] + gap / 2;
    const margin = 60;
    const y = Math.min(Math.max((here + next) / 2 + (Math.random() - 0.5) * 80, margin), groundY() - margin);

    game.pickups.push({
        type: rollPowerupType(),
        x: candle.x + CONFIG.candles.width / 2 + CONFIG.candles.spacing / 2,
        baseY: y,
        y: y,
        speed: candle.speed,
        bob: Math.random() * Math.PI * 2
    });
    game.candlesSincePickup = 0;
}

function updatePickups(speedMul) {
    const P = CONFIG.powerups;
    for (let i = game.pickups.length - 1; i >= 0; i--) {
        const p = game.pickups[i];
        p.x -= p.speed * speedMul;
        p.bob += 0.08;

        if (game.effects.magnet) {
            const dx = CONFIG.cake.x - p.x;
            const dy = game.cake.y - p.baseY;
            if (Math.hypot(dx, dy) < P.magnetRange) {
                p.x += dx * 0.12;
                p.baseY += dy * 0.12;
            }
        }
        p.y = p.baseY + Math.sin(p.bob) * 6;

        if (p.x + P.radius < 0) {
            game.pickups.splice(i, 1);
            continue;
        }

        if (Math.hypot(CONFIG.cake.x - p.x, game.cake.y - p.y) < cakeHalf() + P.radius) {
            game.pickups.splice(i, 1);
            collectPowerup(p);
        }
    }
}

function collectPowerup(pickup) {
    const type = pickup.type;
    const def = POWERUPS[type];

    if (def.duration) game.effects[type] = def.duration;
    if (type === 'speedUp') delete game.effects.slowDown;
    if (type === 'slowDown') delete game.effects.speedUp;
    if (type === 'shield') game.shield = true;
    if (type === 'revive') game.revive = true;
    if (type === 'snuffer') snuffNextCandle();

    showToast(def.icon + ' ' + def.label, def.color);
    createParticles(pickup.x, pickup.y, 20, def.color);
    createParticles(pickup.x, pickup.y, 8, '#ffffff');
    playSound('powerup');
}

// Blow out the next candle ahead of the cake (or the next one to spawn)
function snuffNextCandle() {
    const front = CONFIG.cake.x + cakeHalf();
    const candle = game.candles.find(c => !c.snuffed && c.x > front);
    if (candle) {
        snuffCandle(candle);
    } else {
        game.pendingSnuff++;
    }
}

function snuffCandle(candle) {
    candle.snuffed = true;
    const x = candle.x + CONFIG.candles.width / 2;
    createParticles(x, candle.topHeight, 8, '#b2bec3');
    createParticles(x, candle.bottomY, 8, '#b2bec3');
}

// Something hit the cake. Shield absorbs it, then a revive, otherwise game
// over. Returns true if the run ended.
function takeHit() {
    if (game.shield) {
        game.shield = false;
        game.grace = CONFIG.powerups.graceFrames;
        addTrauma(JUICE.shieldTrauma);
        setStretch(JUICE.bounceSquash);
        createParticles(CONFIG.cake.x, game.cake.y, 25, POWERUPS.shield.color);
        showToast('SHIELD POPPED!', POWERUPS.shield.color);
        playSound('shield');
        return false;
    }

    if (game.revive) {
        game.revive = false;
        reviveCake();
        return false;
    }

    gameOver();
    return true;
}

// Second chance: score and timers are kept, the candles right in front of the
// cake are blown out, and it gets a moment of invulnerability.
function reviveCake() {
    const reach = CONFIG.cake.x + 220;
    game.candles.forEach(c => {
        if (!c.snuffed && c.x + CONFIG.candles.width > CONFIG.cake.x - cakeHalf() && c.x < reach) {
            snuffCandle(c);
        }
    });

    const nextCandle = game.candles.find(c => !c.snuffed && c.x > CONFIG.cake.x);
    game.cake.y = nextCandle ? (nextCandle.topHeight + nextCandle.bottomY) / 2 : CONFIG.canvas.height / 2;
    game.cake.velocity = CONFIG.cake.jump * 0.6;
    game.grace = CONFIG.powerups.graceFrames * 1.5;
    addTrauma(JUICE.reviveTrauma);
    setStretch(JUICE.reviveStretch);

    createParticles(CONFIG.cake.x, game.cake.y, 30, POWERUPS.revive.color);
    createParticles(CONFIG.cake.x, game.cake.y, 15, '#ffffff');
    showToast('❤️ REVIVED!', POWERUPS.revive.color);
    playSound('revive');
}

function showToast(text, color) {
    game.toasts.push({ text, color, life: 80, maxLife: 80 });
    if (game.toasts.length > 3) game.toasts.shift();
}

function updateToasts() {
    for (let i = game.toasts.length - 1; i >= 0; i--) {
        if (--game.toasts[i].life <= 0) game.toasts.splice(i, 1);
    }
}

function circleHitsRect(cx, cy, r, left, top, right, bottom) {
    const nx = Math.max(left, Math.min(cx, right));
    const ny = Math.max(top, Math.min(cy, bottom));
    return (cx - nx) ** 2 + (cy - ny) ** 2 < r * r;
}

// The cake's hit circles in world space, following its tilt and size
function cakeHitCircles() {
    const scale = (game.effects.shrink ? CONFIG.powerups.shrinkScale : 1) * CONFIG.cake.size / 40;
    const angle = game.cake.rotation * Math.PI / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return CONFIG.cake.hitCircles.map(([x, y, r]) => ({
        x: CONFIG.cake.x + (x * cos - y * sin) * scale,
        y: game.cake.y + (x * sin + y * cos) * scale,
        r: r * scale
    }));
}

// Check Collision
// Each candle is its wax body plus circles tracing the rim and flame, so the
// empty space beside the flame is safe.
function checkCollision(candle) {
    const C = CONFIG.candles;
    const left = candle.x;
    const right = candle.x + C.width;
    if (CONFIG.cake.x + cakeHalf() * 1.5 < left || CONFIG.cake.x - cakeHalf() * 1.5 > right) return false;

    const topEnd = candle.topHeight - C.flameZone;
    const bottomEnd = candle.bottomY + C.flameZone;
    const mid = left + C.width / 2;
    const blobs = [];
    C.rimHit.forEach(([dx, r]) => blobs.push([mid + dx, topEnd, r], [mid + dx, bottomEnd, r]));
    C.flameHit.forEach(([dy, r]) => blobs.push([mid, topEnd + dy, r], [mid, bottomEnd - dy, r]));

    return cakeHitCircles().some(c =>
        circleHitsRect(c.x, c.y, c.r, left, -Infinity, right, topEnd) ||
        circleHitsRect(c.x, c.y, c.r, left, bottomEnd, right, Infinity) ||
        blobs.some(([x, y, r]) => Math.hypot(c.x - x, c.y - y) < c.r + r)
    );
}

// Create Particles
function createParticles(x, y, count, color) {
    for (let i = 0; i < count; i++) {
        game.particles.push({
            x: x,
            y: y,
            vx: (Math.random() - 0.5) * 6,
            vy: (Math.random() - 0.5) * 6,
            life: 40,
            maxLife: 40,
            size: Math.random() * 5 + 2,
            color: color,
            rotation: Math.random() * Math.PI * 2,
            rotationSpeed: (Math.random() - 0.5) * 0.2
        });
    }
}

// Update Particles
function updateParticles() {
    for (let i = game.particles.length - 1; i >= 0; i--) {
        const p = game.particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vx *= 0.98;
        p.vy *= 0.98;
        p.rotation += p.rotationSpeed;
        p.life--;

        if (p.life <= 0) {
            game.particles.splice(i, 1);
        }
    }
}

// Start screen: the cake hops on the spot marked by .cake-spot in the page
const attract = { x: CONFIG.canvas.width / 2, y: 330 };

function placeAttractCake() {
    const spot = document.querySelector('.cake-spot');
    const rect = game.canvas.getBoundingClientRect();
    if (!spot || !rect.width) return;
    const r = spot.getBoundingClientRect();
    attract.x = (r.left + r.width / 2 - rect.left) * CONFIG.canvas.width / rect.width;
    attract.y = (r.top + r.height * 0.62 - rect.top) * CONFIG.canvas.height / rect.height;
}

function updateAttract() {
    const c = game.cake;
    if (game.ticks % 30 === 0) placeAttractCake();
    c.velocity += 0.28;
    c.y += c.velocity;
    if (c.y >= attract.y) {
        c.y = attract.y;
        c.velocity = -5;
        setStretch(JUICE.flapStretch * 0.8);
    }
    c.rotation = Math.min(Math.max(c.velocity * 2, -10), 12);
}

// Snap the cake to a stretch (or squash, if negative); the spring settles it
function setStretch(amount) {
    game.cake.stretch = amount;
    game.cake.stretchVelocity = 0;
}

function addTrauma(amount) {
    game.trauma = Math.min(1, game.trauma + amount);
}

// Advance the stretch spring and fade the screen shake (runs every step,
// even after game over, so the death shake plays out)
function updateJuice() {
    const c = game.cake;
    c.stretchVelocity += -JUICE.springStiffness * c.stretch - JUICE.springDamping * c.stretchVelocity;
    c.stretch += c.stretchVelocity;
    game.trauma = Math.max(0, game.trauma - JUICE.traumaDecay);
}

// Shift and tilt the playfield by the current shake. Smooth noise (a few
// sine waves at odd frequencies) reads as a rumble rather than jitter.
function applyShake(ctx) {
    if (reduceMotion || game.trauma <= 0) return;
    const amount = game.trauma * game.trauma;
    const t = performance.now() / 1000;
    const noise = (seed) => Math.sin(t * 47 + seed) * 0.6 + Math.sin(t * 83 + seed * 2.3) * 0.4;
    const cx = CONFIG.canvas.width / 2;
    const cy = CONFIG.canvas.height / 2;
    ctx.translate(cx + JUICE.maxShake * amount * noise(1), cy + JUICE.maxShake * amount * noise(7));
    ctx.rotate(JUICE.maxShakeTilt * amount * noise(13) * Math.PI / 180);
    ctx.translate(-cx, -cy);
}

// Render Game
function render() {
    const ctx = game.ctx;

    // Map logical 480x640 coordinates onto the (possibly much larger) backing store
    ctx.setTransform(game.scale.x, 0, 0, game.scale.y, 0, 0);

    // Clear canvas
    ctx.clearRect(0, 0, CONFIG.canvas.width, CONFIG.canvas.height);

    const theme = currentTheme();
    drawSky(ctx, theme);

    // Everything in the playfield shakes; the HUD drawn after it stays put
    ctx.save();
    applyShake(ctx);

    drawScenery(ctx, theme);

    // Draw floor
    drawFloor(ctx);

    // Draw candles
    game.candles.forEach(candle => {
        drawCandle(ctx, candle);
    });

    if (game.effects.preview) {
        drawPreview(ctx);
    }

    game.pickups.forEach(p => drawPickup(ctx, p));

    // Draw particles
    game.particles.forEach(p => {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.globalAlpha = p.life / p.maxLife;

        // Particle glow
        const particleGlow = ctx.createRadialGradient(0, 0, 0, 0, 0, p.size * 2);
        particleGlow.addColorStop(0, p.color);
        particleGlow.addColorStop(0.5, p.color + '80');
        particleGlow.addColorStop(1, p.color + '00');
        ctx.fillStyle = particleGlow;
        ctx.fillRect(-p.size * 2, -p.size * 2, p.size * 4, p.size * 4);

        // Particle core
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size/2, -p.size/2, p.size, p.size);

        ctx.globalAlpha = 1;
        ctx.restore();
    });

    // Draw cake (hopping in the middle of the start screen)
    if (game.running) {
        drawCake(ctx);
    } else if (game.screen === 'start') {
        drawCake(ctx, attract.x, 1.9);
    }
    ctx.restore();

    if (game.running) {
        drawPowerupHud(ctx);
    }

    drawToasts(ctx);
}

// Pickup: glowing orb in the item's colour with its icon inside
function drawPickup(ctx, p) {
    const def = POWERUPS[p.type];
    const r = CONFIG.powerups.radius;
    const pulse = 1 + Math.sin(p.bob * 1.5) * 0.08;

    ctx.save();
    ctx.translate(p.x, p.y);

    const glow = ctx.createRadialGradient(0, 0, r * 0.4, 0, 0, r * 2.2);
    glow.addColorStop(0, def.color + 'aa');
    glow.addColorStop(1, def.color + '00');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, r * 2.2 * pulse, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(20, 16, 40, 0.75)';
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = def.color;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.font = `${Math.round(r * 1.1)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Colour emoji ignore fillStyle; this keeps monochrome fallbacks visible
    ctx.fillStyle = '#fff';
    ctx.fillText(def.icon, 0, 1);
    ctx.restore();
}

// X-ray frosting: glowing markers on the right edge showing where the next
// two (not yet visible) gaps will be
function drawPreview(ctx) {
    const gap = getDifficulty().gap;
    const color = POWERUPS.preview.color;
    ctx.save();
    game.gapQueue.slice(0, 2).forEach((top, i) => {
        const x = CONFIG.canvas.width - 10 - i * 12;
        ctx.globalAlpha = i === 0 ? 0.85 : 0.4;
        ctx.strokeStyle = color;
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.shadowColor = color;
        ctx.shadowBlur = 12;
        ctx.setLineDash([6, 5]);
        ctx.beginPath();
        ctx.moveTo(x, top);
        ctx.lineTo(x, top + gap);
        ctx.stroke();
        ctx.setLineDash([]);
        [top, top + gap].forEach(y => {
            ctx.beginPath();
            ctx.moveTo(x - 7, y);
            ctx.lineTo(x + 3, y);
            ctx.stroke();
        });
    });
    ctx.restore();
}

// Active power-ups under the Best pill: timed ones show a draining ring
function drawPowerupHud(ctx) {
    const badges = Object.keys(game.effects).map(type => ({
        type, fraction: game.effects[type] / POWERUPS[type].duration
    }));
    if (game.shield) badges.push({ type: 'shield', fraction: 1 });
    if (game.revive) badges.push({ type: 'revive', fraction: 1 });

    const r = 14;
    badges.forEach((badge, i) => {
        const def = POWERUPS[badge.type];
        const x = 24 + r + i * (r * 2 + 8);
        const y = 92;
        // Blink during the last two seconds
        const ending = badge.fraction < 1 && game.effects[badge.type] < 120;
        ctx.save();
        ctx.globalAlpha = ending && Math.floor(game.frames / 8) % 2 ? 0.4 : 1;

        ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = def.color;
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * badge.fraction);
        ctx.stroke();

        ctx.font = '15px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#fff';
        ctx.fillText(def.icon, x, y + 1);
        ctx.restore();
    });
}

// Floating "you got X" labels in the middle of the screen
function drawToasts(ctx) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = "700 26px Fredoka, 'Arial Rounded MT Bold', Arial, sans-serif";
    game.toasts.forEach((toast, i) => {
        const age = 1 - toast.life / toast.maxLife;
        const y = 200 - age * 30 + i * 34;
        ctx.globalAlpha = Math.min(1, toast.life / 20);
        ctx.shadowColor = toast.color;
        ctx.shadowBlur = 16;
        ctx.lineWidth = 4;
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)';
        ctx.strokeText(toast.text, CONFIG.canvas.width / 2, y);
        ctx.fillStyle = '#fff';
        ctx.fillText(toast.text, CONFIG.canvas.width / 2, y);
    });
    ctx.restore();
}

// Draw Cake
function drawCake(ctx, x = CONFIG.cake.x, scale = 1) {
    ctx.save();
    ctx.translate(x, game.cake.y);
    ctx.scale(scale, scale);

    // Shield bubble (drawn unrotated so it stays round)
    if (game.shield) {
        const br = cakeHalf() + 12 + Math.sin(game.frames * 0.1) * 1.5;
        const bubble = ctx.createRadialGradient(0, 0, br * 0.6, 0, 0, br);
        bubble.addColorStop(0, 'rgba(72, 219, 251, 0)');
        bubble.addColorStop(0.85, 'rgba(72, 219, 251, 0.22)');
        bubble.addColorStop(1, 'rgba(72, 219, 251, 0.6)');
        ctx.fillStyle = bubble;
        ctx.beginPath();
        ctx.arc(0, 0, br, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
        ctx.beginPath();
        ctx.ellipse(-br * 0.4, -br * 0.45, br * 0.22, br * 0.1, -0.6, 0, Math.PI * 2);
        ctx.fill();
    }

    ctx.rotate(game.cake.rotation * Math.PI / 180);
    if (game.effects.shrink) {
        ctx.scale(CONFIG.powerups.shrinkScale, CONFIG.powerups.shrinkScale);
    }
    // Squash and stretch (visual only: the hitbox doesn't change). Width
    // shrinks as height grows so the cake keeps its volume.
    const stretchY = 1 + game.cake.stretch;
    ctx.scale(1 / stretchY, stretchY);
    if (game.effects.ghost) {
        ctx.globalAlpha = 0.55;
    } else if (game.grace > 0 && Math.floor(game.frames / 5) % 2) {
        ctx.globalAlpha = 0.35;
    }

    // Blink for a few frames every four seconds
    const sprite = game.ticks % 240 < 8 ? images.cakeBlink : images.cake;
    const size = SPRITES.cake.size * CONFIG.cake.size / 40;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 4;
    ctx.drawImage(sprite, -size / 2, -size / 2, size, size);

    ctx.restore();
}

// Draw Candle
// Each obstacle is a pair of birthday candles: one standing up from the floor
// and one hanging from the ceiling. The wax ends CONFIG.candles.flameZone short
// of the gap edge; the wick and flame fill that zone so the visible obstacle
// matches the collision box.
function drawCandle(ctx, candle) {
    const x = candle.x;
    const width = CONFIG.candles.width;
    const zone = CONFIG.candles.flameZone;
    const lit = !candle.snuffed;

    // Hanging candle (flipped vertically so the flame points down into the gap)
    ctx.save();
    ctx.translate(x, candle.topHeight - zone);
    ctx.scale(1, -1);
    // Reaches past the top edge so a screen shake never shows a gap
    drawCandleStick(ctx, width, candle.topHeight - zone + JUICE.edgeBleed, candle.flicker, lit);
    ctx.restore();

    // Standing candle
    ctx.save();
    ctx.translate(x, candle.bottomY + zone);
    drawCandleStick(ctx, width, groundY() - candle.bottomY - zone, candle.flicker + 1.3, lit);
    ctx.restore();
}

// Draw Floor: a dark tabletop the candles stand on
function drawFloor(ctx) {
    const y = groundY();
    const h = CONFIG.canvas.ground;

    const floor = ctx.createLinearGradient(0, y, 0, y + h);
    floor.addColorStop(0, '#2e2148');
    floor.addColorStop(1, '#1b1433');
    ctx.fillStyle = floor;
    // Reaches past the screen edges so a screen shake never shows a gap
    const bleed = JUICE.edgeBleed;
    ctx.fillRect(-bleed, y, CONFIG.canvas.width + bleed * 2, h + bleed);

    // Diagonal stripes that scroll with the candles
    ctx.save();
    ctx.beginPath();
    ctx.rect(-bleed, y, CONFIG.canvas.width + bleed * 2, h + bleed);
    ctx.clip();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
    const off = bg.scroll % 28;
    for (let x = -bleed - 28 - off; x < CONFIG.canvas.width + bleed + 28; x += 28) {
        ctx.beginPath();
        ctx.moveTo(x, y + h + bleed);
        ctx.lineTo(x + 12, y + h + bleed);
        ctx.lineTo(x + 12 + h + bleed, y);
        ctx.lineTo(x + h + bleed, y);
        ctx.closePath();
        ctx.fill();
    }
    ctx.restore();

    // Edge highlight
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.fillRect(0, y, CONFIG.canvas.width, 2);

    // Soft pink light catching the edge
    const sheen = ctx.createLinearGradient(0, y, 0, y + 8);
    sheen.addColorStop(0, 'rgba(255, 107, 157, 0.25)');
    sheen.addColorStop(1, 'rgba(255, 107, 157, 0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, y, CONFIG.canvas.width, 8);
}

// Draw Candle Stick
// Local coordinates: origin at the left edge of the wax end (wick end), the
// body extends toward +y, and the flame extends toward -y.
function drawCandleStick(ctx, w, len, phase, lit) {
    const cx = w / 2;
    const zone = CONFIG.candles.flameZone;
    const S = SPRITES.candle;
    const img = lit ? images.candle : images.candleSnuffed;
    const k = img.width / S.width;

    // Plain wax below the drips, tucked 2px under the top sprite to hide the join
    if (len > S.tile) {
        ctx.fillStyle = lit ? candlePatterns.lit : candlePatterns.snuffed;
        ctx.fillRect(0, S.tile - 2, w, len - S.tile + 2);
    }

    // Wick, rim and drips (cut short if the candle is shorter than that)
    const shown = Math.min(S.tile, Math.max(len, 0));
    ctx.drawImage(img, 0, 0, img.width, (S.above + shown) * k, 0, -S.above, w, S.above + shown);

    const t = performance.now() / 1000;

    if (!lit) {
        // Wisp of smoke curling off the blown-out wick
        ctx.strokeStyle = 'rgba(220, 220, 230, 0.45)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx, -8);
        for (let i = 1; i <= 6; i++) {
            ctx.lineTo(cx + Math.sin(t * 3 + phase + i * 0.9) * 3, -8 - i * 3.5);
        }
        ctx.stroke();
        return;
    }

    // --- Flame -----------------------------------------------------------
    const flick = Math.sin(t * 13 + phase) * 0.07 + Math.sin(t * 21 + phase * 1.7) * 0.04;
    const sway = Math.sin(t * 9 + phase) * 1.2;
    const baseY = -6;
    const fh = (zone - 4) * (1 + flick);
    const fw = w * 0.18 * (1 - flick * 0.5);

    // Ambient glow spilling onto the wax and into the gap
    const glowY = baseY - fh * 0.45;
    const glow = ctx.createRadialGradient(cx, glowY, 2, cx, glowY, w * 0.85);
    glow.addColorStop(0, 'rgba(255, 196, 92, 0.55)');
    glow.addColorStop(0.45, 'rgba(255, 150, 60, 0.18)');
    glow.addColorStop(1, 'rgba(255, 150, 60, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, glowY, w * 0.85, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(sway, 0);

    // Outer flame
    const outer = ctx.createLinearGradient(0, baseY, 0, baseY - fh);
    outer.addColorStop(0, '#ff5a2b');
    outer.addColorStop(0.55, '#ff9a2e');
    outer.addColorStop(1, '#ffd166');
    ctx.fillStyle = outer;
    drawTeardrop(ctx, cx, baseY, fw, fh);
    ctx.fill();

    // Inner flame
    ctx.fillStyle = '#ffe680';
    drawTeardrop(ctx, cx, baseY - 1.5, fw * 0.58, fh * 0.62);
    ctx.fill();

    // Hot core
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    drawTeardrop(ctx, cx, baseY - 2.5, fw * 0.3, fh * 0.34);
    ctx.fill();

    ctx.restore();
}

// Draw Teardrop (flame silhouette): round at baseY, pointed at baseY - h
function drawTeardrop(ctx, cx, baseY, w, h) {
    const r = Math.min(w, h * 0.4);
    const top = baseY - h;
    const belly = baseY - r;
    ctx.beginPath();
    ctx.moveTo(cx, top);
    ctx.bezierCurveTo(cx + w * 0.15, top + h * 0.3, cx + w, top + h * 0.55, cx + w, belly);
    ctx.arc(cx, belly, w, 0, Math.PI, false);
    ctx.bezierCurveTo(cx - w, top + h * 0.55, cx - w * 0.15, top + h * 0.3, cx, top);
    ctx.closePath();
}

// Game Over
function gameOver() {
    game.running = false;
    game.screen = 'over';
    game.toasts = [];
    addTrauma(JUICE.deathTrauma);

    // Update high score
    const newBest = game.score > game.highScore;
    if (newBest) {
        game.highScore = game.score;
        localStorage.setItem('flappyCakeHighScore', game.highScore.toString());
        updateHighScoreDisplay();
    }

    // Show the game over screen once the death burst and shake have played
    document.getElementById('finalScore').textContent = game.score;
    document.getElementById('finalHighScore').textContent = game.highScore;
    document.getElementById('newBest').hidden = !newBest;
    setTimeout(() => {
        document.getElementById('gameContainer').classList.remove('playing');
        document.getElementById('gameOverScreen').classList.add('active');
        screenShownAt = performance.now();
    }, JUICE.gameOverDelayMs);

    // Create explosion particles
    createParticles(CONFIG.cake.x, game.cake.y, 30, CONFIG.colors.cake);
    createParticles(CONFIG.cake.x, game.cake.y, 20, CONFIG.colors.frosting);

    playSound('gameOver');
}

// Update Score Display
function updateScoreDisplay() {
    document.getElementById('score').textContent = game.score;
}

// Animate Score Pop
function animateScorePop() {
    const scoreElement = document.getElementById('score');
    scoreElement.style.animation = 'none';
    setTimeout(() => {
        scoreElement.style.animation = 'scorePop 0.3s cubic-bezier(0.34, 1.56, 0.64, 1)';
    }, 10);
}

// Update High Score Display
function updateHighScoreDisplay() {
    document.getElementById('highScore').textContent = 'Best: ' + game.highScore;
    document.getElementById('startBest').textContent = game.highScore;
    document.getElementById('startBestLine').hidden = game.highScore === 0;
}

// Simple Sound Effects (using Web Audio API)
const audioContext = new (window.AudioContext || window.webkitAudioContext)();

function playSound(type) {
    const oscillator = audioContext.createOscillator();
    const gainNode = audioContext.createGain();

    oscillator.connect(gainNode);
    gainNode.connect(audioContext.destination);

    if (type === 'jump') {
        oscillator.frequency.value = 400;
        gainNode.gain.setValueAtTime(0.3, audioContext.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.1);
        oscillator.start(audioContext.currentTime);
        oscillator.stop(audioContext.currentTime + 0.1);
    } else if (type === 'score') {
        oscillator.frequency.value = 800;
        gainNode.gain.setValueAtTime(0.2, audioContext.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.2);
        oscillator.start(audioContext.currentTime);
        oscillator.stop(audioContext.currentTime + 0.2);
    } else if (type === 'powerup' || type === 'revive') {
        // Rising chime; the revive one is longer and higher
        const end = type === 'revive' ? 0.45 : 0.25;
        oscillator.type = 'triangle';
        oscillator.frequency.setValueAtTime(500, audioContext.currentTime);
        oscillator.frequency.exponentialRampToValueAtTime(type === 'revive' ? 1600 : 1200, audioContext.currentTime + end);
        gainNode.gain.setValueAtTime(0.25, audioContext.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + end);
        oscillator.start(audioContext.currentTime);
        oscillator.stop(audioContext.currentTime + end);
    } else if (type === 'shield') {
        oscillator.type = 'square';
        oscillator.frequency.setValueAtTime(700, audioContext.currentTime);
        oscillator.frequency.exponentialRampToValueAtTime(150, audioContext.currentTime + 0.2);
        gainNode.gain.setValueAtTime(0.12, audioContext.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.2);
        oscillator.start(audioContext.currentTime);
        oscillator.stop(audioContext.currentTime + 0.2);
    } else if (type === 'gameOver') {
        oscillator.frequency.value = 200;
        gainNode.gain.setValueAtTime(0.3, audioContext.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.5);
        oscillator.start(audioContext.currentTime);
        oscillator.stop(audioContext.currentTime + 0.5);
    }
}

// Initialize on load
window.addEventListener('load', () => {
    loadSprites().then(init, err => console.error(err));
});
