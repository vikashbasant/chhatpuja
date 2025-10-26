(() => {
  const scene = document.getElementById('scene');
  const skyCanvas = document.getElementById('sky');
  const skyCtx = skyCanvas.getContext('2d', { alpha: true });
  const reflectionCanvas = document.getElementById('reflection');
  const reflectionCtx = reflectionCanvas.getContext('2d', { alpha: true });

  // Device pixel ratio scale for crisp rendering
  const DPR = Math.min(window.devicePixelRatio || 1, 2);

  // Color palette
  const PALETTE = [
    '#ffd36a', // gold
    '#ff6b3d', // saffron
    '#ff6aa2', // rose
    '#1fd9c3', // teal
    '#9eb9ff'  // soft blue accent
  ];

  let width = 0;
  let height = 0;
  let waterHeight = 0; // pixels

  // Animation state
  const shells = []; // active launching shells
  const particles = []; // post-explosion particles
  const fountains = []; // continuous emitters near water
  const maxParticlesDesktop = 2200;
  const maxParticlesMobile = 1200;
  let maxParticles = maxParticlesDesktop;

  let lastTimestamp = 0;
  let timeSinceLastAuto = 0;
  let autoLaunchInterval = 780; // ms, randomized
  let lastSkyline = 0;
  let skylineInterval = 4200;
  let lastComet = 0;
  let cometInterval = 2600;
  let launchSideLeft = Math.random() > 0.5; // alternate sides for balance
  let cometFromLeft = true;

  function cssX(v) { return v * DPR; }
  function cssY(v) { return v * DPR; }

  // Utilities
  const rand = (min, max) => Math.random() * (max - min) + min;
  const randInt = (min, max) => (Math.random() * (max - min + 1) + min) | 0;
  const choice = (arr) => arr[(Math.random() * arr.length) | 0];

  function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }

  // Entity classes
  class Shell {
    constructor(startX, startY, targetX, targetY, color) {
      this.x = startX; this.y = startY;
      this.tx = targetX; this.ty = targetY;
      this.color = color || choice(PALETTE);
      const angle = Math.atan2(targetY - startY, targetX - startX);
      const dist = Math.hypot(targetX - startX, targetY - startY);
      const speed = Math.min(10, 5 + dist / (height * 0.8) * 6);
      this.vx = Math.cos(angle) * speed;
      this.vy = Math.sin(angle) * speed;
      this.age = 0; this.life = Math.max(30, 45 + dist / 12);
      this.trail = [];
    }
    update() {
      this.trail.push({ x: this.x, y: this.y });
      if (this.trail.length > 6) this.trail.shift();
      this.x += this.vx;
      this.y += this.vy;
      this.vy += 0.08; // gravity
      this.age++;
      const reached = (this.vy > 0 && this.y >= this.ty) || this.age > this.life;
      return reached;
    }
    draw(ctx) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = this.color;
      ctx.lineWidth = 2 * DPR;
      ctx.beginPath();
      for (let i = 0; i < this.trail.length; i++) {
        const p = this.trail[i];
        if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
      // head glow
      const g = ctx.createRadialGradient(this.x, this.y, 0, this.x, this.y, 8 * DPR);
      g.addColorStop(0, 'rgba(255,255,255,0.9)');
      g.addColorStop(0.2, this.color + 'cc');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(this.x, this.y, 8 * DPR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  class Particle {
    constructor(x, y, colorOrOptions, speedScale = 1, sizePx = 2) {
      this.x = x; this.y = y;
      let options = {};
      if (typeof colorOrOptions === 'object' && colorOrOptions !== null) {
        options = colorOrOptions;
        this.color = options.color || choice(PALETTE);
      } else {
        this.color = colorOrOptions || choice(PALETTE);
        options.speedScale = speedScale;
        options.size = sizePx;
      }
      const angle = options.angle != null ? options.angle : Math.random() * Math.PI * 2;
      const speed = (options.speed != null ? options.speed : rand(2, 6)) * (options.speedScale || 1);
      this.vx = options.vx != null ? options.vx : Math.cos(angle) * speed;
      this.vy = options.vy != null ? options.vy : Math.sin(angle) * speed;

      this.life = options.life != null ? options.life : randInt(40, 80);
      this.age = 0;
      this.size = (options.size != null ? options.size : 2) * DPR;
      this.alpha = 1;
      this.trail = [];

      // advanced behavior
      this.drag = options.drag != null ? options.drag : 0.99;
      this.gravity = options.gravity != null ? options.gravity : 0.05;
      this.glitter = !!options.glitter;
      this.heavyTrail = !!options.heavyTrail;
      this.angularVel = options.angularVel || 0; // radians per frame
      this.wobbleAmp = options.wobbleAmp || 0;
      this.wobbleFreq = options.wobbleFreq || 0;
      this.splitAt = options.splitAt != null ? options.splitAt : null; // frame age
      this.splitDone = false;
      this.splitCount = options.splitCount || 4;
      this.splitSpeed = options.splitSpeed || 3.2;
      this.onSplitColor = options.onSplitColor || this.color;
    }
    update() {
      // record trail
      this.trail.push({ x: this.x, y: this.y, a: this.alpha });
      const maxTrail = this.heavyTrail ? 14 : 8;
      if (this.trail.length > maxTrail) this.trail.shift();

      // dynamics
      if (this.angularVel) {
        const cos = Math.cos(this.angularVel);
        const sin = Math.sin(this.angularVel);
        const nvx = this.vx * cos - this.vy * sin;
        const nvy = this.vx * sin + this.vy * cos;
        this.vx = nvx; this.vy = nvy;
      }
      if (this.wobbleAmp) {
        const t = this.age * (this.wobbleFreq || 0.12);
        this.vx += Math.sin(t) * (this.wobbleAmp * 0.01);
      }

      this.x += this.vx;
      this.y += this.vy;
      this.vy += this.gravity; // gravity
      // drag
      this.vx *= this.drag; this.vy *= this.drag;

      this.age++;

      // splitting (crossette)
      if (this.splitAt !== null && !this.splitDone && this.age >= this.splitAt) {
        this.splitDone = true;
        const dirs = this.splitCount;
        for (let i = 0; i < dirs; i++) {
          const angle = (i / dirs) * Math.PI * 2;
          particles.push(new Particle(this.x, this.y, {
            color: this.onSplitColor,
            speed: this.splitSpeed,
            angle,
            size: this.size / DPR * 0.9,
            life: 32,
            drag: 0.985,
            gravity: 0.06,
            glitter: true
          }));
        }
        // shorten this particle's life to fade out
        this.life = Math.min(this.life, this.age + 5);
      }

      this.alpha = 1 - this.age / this.life;
      return this.age >= this.life || this.alpha <= 0;
    }
    draw(ctx) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      
      // Check if we're in sunset mode and sun has disappeared (after 70% of animation)
      const isSunset = document.getElementById('sunrise-scene')?.classList.contains('sunset-mode');
      const sunStyle = window.getComputedStyle(document.querySelector('.sun'));
      const sunAnimation = sunStyle.animation;
      let brightnessMultiplier = 1;
      
      if (isSunset && sunAnimation && sunAnimation !== 'none') {
        // Calculate if sun has passed 70% of animation (disappeared)
        const sunEl = document.querySelector('.sun');
        const sunRect = sunEl?.getBoundingClientRect();
        const sceneHeight = document.getElementById('scene')?.getBoundingClientRect().height || 1;
        const waterHeight = sceneHeight * 0.4; // 40vh water
        const sunPosition = sunEl ? sunEl.style.bottom : '';
        
        // If sun is below water level, increase brightness
        if (sunPosition) {
          const sunBottom = parseFloat(sunPosition) || 0;
          if (sunBottom < (waterHeight * 0.3)) {
            brightnessMultiplier = 2.5; // Much brighter at night
          } else if (sunBottom < (waterHeight * 0.5)) {
            brightnessMultiplier = 2.0; // Brighter as sun sets
          } else if (sunBottom < waterHeight) {
            brightnessMultiplier = 1.5; // Slightly brighter
          }
        }
      }
      
      // trail
      ctx.beginPath();
      for (let i = 0; i < this.trail.length; i++) {
        const p = this.trail[i];
        const a = Math.max(0, p.a - (this.trail.length - i) * (this.heavyTrail ? 0.05 : 0.08));
        ctx.strokeStyle = hexToRgba(this.color, a * 0.7 * brightnessMultiplier);
        ctx.lineWidth = Math.max(1, this.size * (i / this.trail.length));
        if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
      
      // core glow - enhanced during sunset
      const g = ctx.createRadialGradient(this.x, this.y, 0, this.x, this.y, 10 * DPR * brightnessMultiplier);
      g.addColorStop(0, `rgba(255,255,255,${0.9 * brightnessMultiplier})`);
      g.addColorStop(0.25, hexToRgba(this.color, Math.max(0, this.alpha * brightnessMultiplier)));
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); 
      ctx.arc(this.x, this.y, 10 * DPR * brightnessMultiplier, 0, Math.PI * 2); 
      ctx.fill();

      // glitter flash - more frequent when brighter
      if (this.glitter && Math.random() > (0.6 / brightnessMultiplier)) {
        ctx.fillStyle = `rgba(255,255,255,${0.8 * brightnessMultiplier})`;
        ctx.beginPath(); 
        ctx.arc(this.x, this.y, 1.5 * DPR * brightnessMultiplier, 0, Math.PI * 2); 
        ctx.fill();
      }

      ctx.restore();
    }
  }

  function hexToRgba(hex, a = 1) {
    const c = hex.replace('#', '');
    const bigint = parseInt(c.length === 3 ? c.split('').map(ch => ch + ch).join('') : c, 16);
    const r = (bigint >> 16) & 255;
    const g = (bigint >> 8) & 255;
    const b = bigint & 255;
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }

  // Patterns
  function explodePeony(x, y, color) {
    const count = randInt(55, 95);
    for (let i = 0; i < count; i++) {
      particles.push(new Particle(x, y, { color, size: 1.8, speedScale: 1 }));
    }
  }

  function explodeChrysanthemum(x, y) {
    const rings = randInt(2, 4);
    for (let r = 1; r <= rings; r++) {
      const count = 24 + r * 10;
      const speed = 2 + r * 1.2;
      const color = choice(PALETTE);
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2;
        particles.push(new Particle(x, y, {
          color,
          speed,
          angle,
          size: 1.8,
          life: 70,
          drag: 0.992,
          gravity: 0.055,
          glitter: r === rings
        }));
      }
    }
  }

  function explodeWillow(x, y) {
    const color = '#ffd36a';
    const count = 90;
    for (let i = 0; i < count; i++) {
      particles.push(new Particle(x, y, {
        color,
        speed: rand(1.4, 2.4),
        angle: Math.random() * Math.PI * 2,
        size: 2.1,
        life: randInt(90, 120),
        drag: 0.985,
        gravity: 0.06,
        heavyTrail: true,
        glitter: Math.random() > 0.6
      }));
    }
  }

  function explodePalm(x, y) {
    const fronds = randInt(8, 12);
    const color = choice(PALETTE);
    for (let i = 0; i < fronds; i++) {
      const angle = (i / fronds) * Math.PI * 2 + rand(-0.03, 0.03);
      particles.push(new Particle(x, y, {
        color,
        speed: rand(4.5, 6.2),
        angle,
        size: 2.6,
        life: 70,
        drag: 0.985,
        gravity: 0.075,
        heavyTrail: true
      }));
    }
  }

  function explodeCrossette(x, y) {
    const color = choice(PALETTE);
    const count = 20;
    for (let i = 0; i < count; i++) {
      particles.push(new Particle(x, y, {
        color,
        speed: rand(2.4, 3.2),
        angle: Math.random() * Math.PI * 2,
        size: 2,
        life: 48,
        drag: 0.988,
        gravity: 0.06,
        splitAt: 20,
        splitCount: 4,
        splitSpeed: 3.4,
        onSplitColor: color,
        glitter: true
      }));
    }
  }

  function explodeSpiral(x, y) {
    const color = choice(PALETTE);
    const count = 90;
    const baseSpeed = 2.6;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2;
      particles.push(new Particle(x, y, {
        color,
        speed: baseSpeed,
        angle,
        size: 1.7,
        life: 75,
        drag: 0.992,
        gravity: 0.055,
        angularVel: (i % 2 === 0 ? 0.03 : -0.03),
        glitter: i % 6 === 0
      }));
    }
  }

  function explodeRing(x, y) {
    const color = choice(PALETTE);
    const count = 48;
    const speed = 3.2;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2;
      particles.push(new Particle(x, y, {
        color,
        speed,
        angle,
        size: 2,
        life: 60,
        drag: 0.99,
        gravity: 0.055
      }));
    }
  }

  function explodeWobble(x, y) {
    const color = choice(PALETTE);
    const count = 70;
    for (let i = 0; i < count; i++) {
      particles.push(new Particle(x, y, {
        color,
        speed: rand(2.2, 3.6),
        angle: Math.random() * Math.PI * 2,
        size: 1.8,
        life: 65,
        wobbleAmp: rand(1, 6),
        wobbleFreq: rand(0.08, 0.16),
        drag: 0.991,
        gravity: 0.055,
        glitter: Math.random() > 0.7
      }));
    }
  }

  const PATTERNS = [
    (x, y) => explodePeony(x, y, choice(PALETTE)),
    explodeChrysanthemum,
    explodeWillow,
    explodePalm,
    explodeCrossette,
    explodeSpiral,
    explodeRing,
    explodeWobble
  ];

  function explodeRandom(x, y) {
    choice(PATTERNS)(x, y);
  }

  // Fountains near water
  function setupFountains() {
    fountains.length = 0;
    const y = cssY(height - waterHeight - 6);
    const xs = [0.1, 0.3, 0.5, 0.7, 0.9];
    for (let i = 0; i < xs.length; i++) {
      fountains.push({ x: cssX(width * xs[i]), y });
    }
  }

  function emitFountains() {
    for (let i = 0; i < fountains.length; i++) {
      const f = fountains[i];
      // spawn a handful each frame
      const count = 2;
      for (let k = 0; k < count; k++) {
        particles.push(new Particle(f.x, f.y, {
          color: Math.random() > 0.5 ? '#ffd36a' : '#ff6b3d',
          vx: rand(-0.6, 0.6),
          vy: rand(-4.8, -3.2),
          size: 1.5,
          life: randInt(38, 54),
          drag: 0.94,
          gravity: 0.12,
          glitter: true
        }));
      }
    }
  }

  function explodeAt(x, y, options = {}) {
    // preserved for compatibility; route to random patterns, with optional golden bias
    if (options && options.golden) {
      explodeWillow(x, y);
    } else {
      explodeRandom(x, y);
    }
  }

  function spawnLiftFlare(x, y) {
    const n = 12 + (Math.random() * 8) | 0;
    for (let i = 0; i < n; i++) {
      particles.push(new Particle(x, y, {
        color: Math.random() > 0.5 ? '#ffd36a' : choice(PALETTE),
        vx: rand(-0.8, 0.8),
        vy: rand(-3.8, -1.6),
        size: 1.5,
        life: randInt(20, 36),
        drag: 0.94,
        gravity: 0.12,
        glitter: Math.random() > 0.7
      }));
    }
  }

  function launchAuto() {
    // Spread fireworks across entire screen at different heights
    const mode = Math.random();
    
    if (mode < 0.3) {
      // Single firework anywhere on screen
      const startX = cssX(rand(width * 0.05, width * 0.95));
      const targetX = startX + cssX(rand(-120, 120));
      const targetY = cssY(rand(height * 0.1, height * 0.6)); // Various heights
      const startY = cssY(height - waterHeight - 4);
      spawnLiftFlare(startX, startY);
      shells.push(new Shell(startX, startY, targetX, targetY));
    } else if (mode < 0.6) {
      // Double burst at different heights
      const baseX = cssX(rand(width * 0.1, width * 0.9));
      const y1 = cssY(rand(height * 0.15, height * 0.4));
      const y2 = cssY(rand(height * 0.3, height * 0.55));
      const startY = cssY(height - waterHeight - 4);
      spawnLiftFlare(baseX - cssX(40), startY);
      spawnLiftFlare(baseX + cssX(40), startY);
      shells.push(new Shell(baseX - cssX(40), startY, baseX - cssX(40) + cssX(rand(-80, 80)), y1));
      shells.push(new Shell(baseX + cssX(40), startY, baseX + cssX(40) + cssX(rand(-80, 80)), y2));
    } else if (mode < 0.85) {
      // Fan of three across screen
      const baseX = cssX(rand(width * 0.2, width * 0.8));
      const y = cssY(rand(height * 0.2, height * 0.5));
      const startY = cssY(height - waterHeight - 4);
      for (let i = -1; i <= 1; i++) {
        const sx = baseX + cssX(i * 50);
        const tx = sx + cssX(rand(-100, 100));
        spawnLiftFlare(sx, startY);
        shells.push(new Shell(sx, startY, tx, y + cssY(rand(-30, 30))));
      }
    } else {
      // Multiple scattered bursts
      const numBursts = randInt(2, 4);
      for (let i = 0; i < numBursts; i++) {
        const startX = cssX(rand(width * 0.1, width * 0.9));
        const targetX = startX + cssX(rand(-100, 100));
        const targetY = cssY(rand(height * 0.1, height * 0.6));
        const startY = cssY(height - waterHeight - 4);
        spawnLiftFlare(startX, startY);
        shells.push(new Shell(startX, startY, targetX, targetY));
      }
    }
    autoLaunchInterval = rand(300, 600); // Faster launches for more coverage
  }

  function skylineBurst() {
    const rows = randInt(1, 2);
    for (let r = 0; r < rows; r++) {
      const leftN = randInt(2, 3);
      const rightN = randInt(2, 3);
      for (let i = 0; i < leftN; i++) {
        const xL = cssX(rand(width * 0.08, width * 0.48));
        const yL = cssY(rand(height * 0.16, height * 0.38));
        explodeRandom(xL, yL);
      }
      for (let i = 0; i < rightN; i++) {
        const xR = cssX(rand(width * 0.52, width * 0.92));
        const yR = cssY(rand(height * 0.16, height * 0.38));
        explodeRandom(xR, yR);
      }
    }
    skylineInterval = rand(3500, 5500);
  }

  function launchComet() {
    const fromLeft = cometFromLeft;
    const startX = fromLeft ? cssX(rand(width * 0.06, width * 0.18)) : cssX(rand(width * 0.82, width * 0.94));
    const targetX = fromLeft ? startX + cssX(rand(120, 220)) : startX - cssX(rand(120, 220));
    const targetY = cssY(rand(height * 0.12, height * 0.28));
    const color = choice(PALETTE);
    const startY = cssY(height - waterHeight - 6);
    spawnLiftFlare(startX, startY);
    shells.push(new Shell(startX, startY, targetX, targetY, color));
    cometInterval = rand(2200, 3400);
    cometFromLeft = !cometFromLeft;
  }

  // Reflection rendering with ripple displacement
  const tmpCanvas = document.createElement('canvas');
  const tmpCtx = tmpCanvas.getContext('2d');

  function drawReflection(timeMs) {
    const w = skyCanvas.width;
    const h = skyCanvas.height;

    const rw = reflectionCanvas.width;
    const rh = reflectionCanvas.height;

    if (!w || !h || !rw || !rh) return;

    // draw sky flipped into tmp then copy with ripple slices
    tmpCanvas.width = rw;
    tmpCanvas.height = rh;

    // flip draw: map top portion above horizon to reflection
    tmpCtx.save();
    tmpCtx.scale(1, -1);
    const horizonY = h - rh;
    tmpCtx.drawImage(
      skyCanvas,
      0, horizonY, w, rh, // src region
      0, -rh, rw, rh      // dest (flipped vertically)
    );
    tmpCtx.restore();

    // Clear and apply gradient alpha mask into reflection
    reflectionCtx.clearRect(0, 0, rw, rh);

    // Ripple displacement by slicing rows
    const amplitude = Math.max(1, 4 * DPR);
    const t = timeMs * 0.002;
    const slice = Math.max(1, (DPR >= 2 ? 2 : 1));
    for (let y = 0; y < rh; y += slice) {
      const offset = Math.sin(t + y * 0.06) * amplitude * (y / rh);
      reflectionCtx.globalAlpha = 0.9 * (1 - y / (rh * 0.95));
      reflectionCtx.drawImage(tmpCanvas, 0, y, rw, slice, offset, y, rw, slice);
    }
    reflectionCtx.globalAlpha = 1;

    // soft blur overlay
    reflectionCtx.fillStyle = 'rgba(10,16,32,0.07)';
    reflectionCtx.fillRect(0, 0, rw, rh);
  }

  function resize() {
    const rect = scene.getBoundingClientRect();
    width = Math.floor(rect.width);
    height = Math.floor(rect.height);

    const waterEl = document.querySelector('.water');
    const waterRect = waterEl.getBoundingClientRect();
    waterHeight = Math.floor(waterRect.height);

    skyCanvas.width = Math.floor(width * DPR);
    skyCanvas.height = Math.floor(height * DPR);
    skyCanvas.style.width = width + 'px';
    skyCanvas.style.height = height + 'px';

    reflectionCanvas.width = Math.floor(width * DPR);
    reflectionCanvas.height = Math.floor(waterHeight * DPR);
    reflectionCanvas.style.width = width + 'px';
    reflectionCanvas.style.height = waterHeight + 'px';

    maxParticles = (Math.min(width * height, 1100 * 900) >= 900000) ? maxParticlesDesktop : maxParticlesMobile;
    setupFountains();
  }

  function clearSky() {
    skyCtx.setTransform(1, 0, 0, 1, 0, 0);
    skyCtx.globalCompositeOperation = 'source-over';
    // Keep canvas transparent to show CSS background
    skyCtx.clearRect(0, 0, skyCanvas.width, skyCanvas.height);
  }

  function frame(ts) {
    const dt = lastTimestamp ? (ts - lastTimestamp) : 16;
    lastTimestamp = ts;
    timeSinceLastAuto += dt;

    clearSky();

    // Update and draw shells
    for (let i = shells.length - 1; i >= 0; i--) {
      const s = shells[i];
      const explode = s.update();
      s.draw(skyCtx);
      if (explode) {
        explodeRandom(s.x, s.y);
        shells.splice(i, 1);
      }
    }

    // Update and draw particles
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      const kill = p.update();
      p.draw(skyCtx);
      if (kill || particles.length > maxParticles) {
        particles.splice(i, 1);
      }
    }

    // Auto-launch cadence
    if (timeSinceLastAuto > autoLaunchInterval) {
      launchAuto();
      timeSinceLastAuto = 0;
    }
    // Skyline bursts
    if (ts - lastSkyline > skylineInterval) {
      skylineBurst();
      lastSkyline = ts;
    }
    // Comet launches
    if (ts - lastComet > cometInterval) {
      launchComet();
      lastComet = ts;
    }

    // Fountains
    emitFountains();

    // Draw reflection
    drawReflection(ts);

    requestAnimationFrame(frame);
  }

  function launchTo(x, y) {
    // Launch from random positions across the screen
    const startX = cssX(rand(width * 0.05, width * 0.95));
    const startY = cssY(height - waterHeight - 4);
    const color = choice(PALETTE);
    spawnLiftFlare(startX, startY);
    shells.push(new Shell(startX, startY, x, y, color));
  }

  function handleClick(e) {
    const rect = scene.getBoundingClientRect();
    const x = (e.clientX - rect.left) * DPR;
    const y = (e.clientY - rect.top) * DPR;
    spawnLiftFlare(x, cssY(height - waterHeight - 6));
    launchTo(x, y);
  }

  // Sunrise/Sunset toggle functionality
  const sunriseBtn = document.getElementById('sunriseBtn');
  const sunriseScene = document.getElementById('sunrise-scene');
  const sun = document.querySelector('.sun');
  const btnIcon = sunriseBtn.querySelector('.btn-icon');
  const btnText = sunriseBtn.querySelector('.btn-text');
  let isSunset = false;
  let animationInProgress = false;

  function toggleView() {
    if (animationInProgress) return;
    animationInProgress = true;
    
    if (isSunset) {
      // Switch to sunrise
      isSunset = false;
      sunriseScene.classList.remove('sunset-mode');
      
      // Stop fireworks
      shells.length = 0;
      particles.length = 0;
      
      // Change background to sunrise gradient
      scene.style.transition = 'background 3s ease-in-out';
      scene.style.background = 'linear-gradient(to bottom, #1a0f2e 0%, #2d1a3e 20%, #4a2c5e 40%, #ff6a3d 70%, #ffd700 85%, #fff8dc 100%)';
      
      // Reset sun animation for sunrise
      sun.style.animation = 'none';
      requestAnimationFrame(() => {
        sun.style.animation = 'sun-rise 20s ease-in-out forwards';
      });
      
      // Show sunrise scene
      sunriseScene.setAttribute('aria-hidden', 'false');
      sunriseScene.classList.add('active');
      
      // Update button
      setTimeout(() => {
        btnIcon.textContent = '🌇';
        btnText.textContent = 'Sunset';
        sunriseBtn.setAttribute('aria-label', 'Switch to sunset');
        animationInProgress = false;
      }, 1000);
      
    } else {
      // Switch to sunset
      isSunset = true;
      sunriseScene.classList.add('sunset-mode');
      
      // Change background to sunset gradient
      scene.style.transition = 'background 3s ease-in-out';
      scene.style.background = 'linear-gradient(to bottom, #2d1a3e 0%, #4a2c5e 15%, #ff6a3d 40%, #ff8c42 60%, #ffb347 75%, #e8c073 90%, #1a0f2e 100%)';
      
      // Reset sun animation for sunset
      sun.style.animation = 'none';
      requestAnimationFrame(() => {
        sun.style.animation = 'sun-set 20s ease-in-out forwards';
      });
      
      // Update button
      setTimeout(() => {
        btnIcon.textContent = '🌅';
        btnText.textContent = 'Sunrise';
        sunriseBtn.setAttribute('aria-label', 'Switch to sunrise');
        animationInProgress = false;
      }, 1000);
    }
  }

  // Start with sunrise by default
  window.addEventListener('load', () => {
    setTimeout(() => {
      toggleView();
    }, 500);
  });

  function handleSunriseClick() {
    toggleView();
  }

  // Init
  window.addEventListener('resize', resize);
  scene.addEventListener('click', handleClick);
  sunriseBtn.addEventListener('click', handleSunriseClick);

  resize();
  // Keep canvas transparent to show CSS background
  skyCtx.clearRect(0, 0, skyCanvas.width, skyCanvas.height);
  requestAnimationFrame(frame);
})();
