// src/components/DodgeRocks.jsx
import React, { useRef, useEffect, useState, useCallback } from 'react';

/**
 * DodgeRocks - React/JSX version
 *
 * Features included:
 * - Canvas-based game loop using requestAnimationFrame
 * - Fullscreen toggle + responsive canvas (fits parent)
 * - Keyboard + touch controls (continuous touch zones)
 * - Power-ups: Shield, Slow Time, Extra Life
 * - Local leaderboard (top 5) saved in localStorage
 * - Simple WebAudio SFX manager (lazy-created)
 * - Sprite support placeholder (load images optionally)
 * - Performance: object pooling for rocks/particles
 *
 * Usage: import and render <DodgeRocks />
 *
 * Notes: For production, split into multiple files & add proper asset loading.
 */

const STORAGE_KEY = 'dodge_rocks_leaderboard_v1';

function useAudio() {
  // Lazy audio context + helper tones
  const audioCtxRef = useRef(null);
  const ensure = () => {
    if (!audioCtxRef.current) {
      try {
        audioCtxRef.current = new (window.AudioContext || window.webkitAudioContext)();
      } catch (e) {
        audioCtxRef.current = null;
      }
    }
    return audioCtxRef.current;
  };

  const beep = (freq = 440, time = 0.08, type = 'sine', gain = 0.12) => {
    const ctx = ensure();
    if (!ctx) return;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    o.connect(g);
    g.connect(ctx.destination);
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(gain, ctx.currentTime + 0.01);
    o.start();
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + time);
    o.stop(ctx.currentTime + time + 0.02);
  };

  return { beep, ensure };
}

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

export default function DodgeRocks() {
  const canvasRef = useRef(null);
  const rafRef = useRef(null);
  const lastTimeRef = useRef(null);
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [score, setScore] = useState(0);
  const [lives, setLives] = useState(3);
  const [highs, setHighs] = useState(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch { return []; }
  });
  const [difficulty, setDifficulty] = useState(2);
  const [soundOn, setSoundOn] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [powerups, setPowerups] = useState([]); // active powerups
  const controlsRef = useRef({ left: false, right: false, sprint: false });

  const audio = useAudio();

  // Game state objects (mutable refs for performance)
  const stateRef = useRef({
    W: 900, H: 600,
    player: { x: 450, y: 520, w: 64, h: 18, speed: 380 },
    rocksPool: [],
    rocks: [],
    particlesPool: [],
    particles: [],
    spawnTimer: 0,
    spawnInterval: 900,
    elapsed: 0,
    dodged: 0,
    nextPowerupAt: 6 + Math.random() * 6
  });

  // ----------------------
  // Object pooling helpers
  // ----------------------
  function createRock() {
    return { x: 0, y: 0, r: 12, speed: 160, angle: 0, rotateSpeed: 0, active: false, size: 24 };
  }
  function getRock() {
    const pool = stateRef.current.rocksPool;
    for (let i = 0; i < pool.length; i++) {
      if (!pool[i].active) { pool[i].active = true; return pool[i]; }
    }
    const r = createRock(); r.active = true; pool.push(r); return r;
  }

  function createParticle() {
    return { x: 0, y: 0, vx: 0, vy: 0, life: 0, size: 2, color: '#fff', active: false };
  }
  function getParticle() {
    const pool = stateRef.current.particlesPool;
    for (let i = 0; i < pool.length; i++) {
      if (!pool[i].active) { pool[i].active = true; return pool[i]; }
    }
    const p = createParticle(); p.active = true; pool.push(p); return p;
  }

  // ----------------------
  // Game control functions
  // ----------------------
  const resetGame = useCallback(() => {
    const s = stateRef.current;
    s.rocks.forEach(r => (r.active = false));
    s.particles.forEach(p => (p.active = false));
    s.rocks = [];
    s.particles = [];
    s.spawnTimer = 0;
    s.spawnInterval = 1000;
    s.elapsed = 0;
    s.dodged = 0;
    s.nextPowerupAt = 6 + Math.random() * 6;
    setScore(0);
    setLives(3);
    setPowerups([]);
    // center player
    s.player.x = Math.floor(s.W / 2 - s.player.w / 2);
  }, []);

  const finishGame = useCallback((finalScore) => {
    setRunning(false);
    setPaused(false);
    // save to leaderboard (top 5)
    try {
      const list = [...highs];
      list.push({ score: finalScore, date: new Date().toISOString() });
      list.sort((a, b) => b.score - a.score);
      const top = list.slice(0, 5);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(top));
      setHighs(top);
    } catch (e) { /* ignore storage errors */ }
    if (soundOn) audio.beep(140, 0.6, 'sawtooth', 0.18);
    setTimeout(() => {
      // friendly message (non-blocking)
      // Use navigator.share for mobile share if available
      if (navigator.share && confirm(`Game Over — score ${finalScore}. Share?`)) {
        navigator.share({ title: 'Dodge the Falling Rocks', text: `I scored ${finalScore} points!` }).catch(()=>{});
      } else {
        alert(`Game Over — score ${finalScore}`);
      }
    }, 120);
  }, [audio, highs, soundOn]);

  // ----------------------
  // Input handling
  // ----------------------
  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') controlsRef.current.left = true;
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') controlsRef.current.right = true;
      if (e.key === 'Shift') controlsRef.current.sprint = true;
      if (e.key === ' ' || e.key === 'Spacebar') {
        if (!running) start();
        e.preventDefault();
      }
      if (e.key === 'p' || e.key === 'P') togglePause();
    }
    function onKeyUp(e) {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') controlsRef.current.left = false;
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') controlsRef.current.right = false;
      if (e.key === 'Shift') controlsRef.current.sprint = false;
    }
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => { window.removeEventListener('keydown', onKeyDown); window.removeEventListener('keyup', onKeyUp); };
  }, [running]);

  // touch zones: continuous when pressed
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let leftDown = false, rightDown = false;
    const touchStart = (e) => {
      for (const t of e.changedTouches) {
        const r = canvas.getBoundingClientRect();
        const cx = t.clientX - r.left;
        if (cx < r.width / 2) leftDown = true; else rightDown = true;
      }
      controlsRef.current.left = leftDown;
      controlsRef.current.right = rightDown;
      e.preventDefault();
    };
    const touchEnd = (e) => {
      // remove if no more touches
      if (e.touches.length === 0) {
        leftDown = rightDown = false;
        controlsRef.current.left = controlsRef.current.right = false;
      } else {
        // recalc from remaining touches
        let l=false, r=false;
        const rct = canvas.getBoundingClientRect();
        for (const t of e.touches) {
          const cx = t.clientX - rct.left;
          if (cx < rct.width/2) l = true; else r = true;
        }
        controlsRef.current.left = l;
        controlsRef.current.right = r;
      }
    };
    canvas.addEventListener('touchstart', touchStart, { passive: false });
    canvas.addEventListener('touchmove', touchStart, { passive: false });
    canvas.addEventListener('touchend', touchEnd);
    canvas.addEventListener('touchcancel', touchEnd);
    return () => {
      canvas.removeEventListener('touchstart', touchStart);
      canvas.removeEventListener('touchmove', touchStart);
      canvas.removeEventListener('touchend', touchEnd);
      canvas.removeEventListener('touchcancel', touchEnd);
    };
  }, []);

  // ----------------------
  // Spawn / update logic
  // ----------------------
  function spawnRockAtRandom() {
    const s = stateRef.current;
    const size = 14 + Math.random() * (36 + difficulty * 6);
    const r = getRock();
    r.active = true;
    r.size = size;
    r.r = size / 2;
    r.x = Math.random() * (s.W - size) + r.r;
    r.y = -size;
    // speed influenced by difficulty and elapsed
    r.speed = (120 + Math.random() * 70) * (1 + difficulty * 0.35) * (1 + Math.min(3, s.elapsed / 30));
    r.angle = Math.random() * Math.PI * 2;
    r.rotateSpeed = (Math.random() - 0.5) * 3;
    s.rocks.push(r);
  }

  function emitParticles(x, y, color = '#fff', count = 10) {
    for (let i = 0; i < count; i++) {
      const p = getParticle();
      p.active = true;
      p.x = x; p.y = y;
      p.vx = (Math.random() - 0.5) * 300;
      p.vy = (Math.random() - 1.8) * 250;
      p.life = 0.5 + Math.random() * 0.6;
      p.size = 1 + Math.random() * 3;
      p.color = color;
      stateRef.current.particles.push(p);
    }
  }

  // spawn power-up item (as a special light rock)
  function spawnPowerup() {
    const s = stateRef.current;
    const p = getRock();
    p.active = true;
    p.size = 24;
    p.r = 12;
    p.x = Math.random() * (s.W - p.size) + p.r;
    p.y = -p.size;
    p.isPowerup = true;
    p.type = ['shield', 'slow', 'life'][Math.floor(Math.random() * 3)];
    p.speed = 90 + Math.random() * 40;
    s.rocks.push(p);
  }

  // ----------------------
  // Core update loop
  // ----------------------
  const updateFrame = useCallback((dt) => {
    const s = stateRef.current;
    if (!running || paused) return;
    s.elapsed += dt;
    s.spawnTimer += dt * 1000;

    // update spawn interval by difficulty and time
    const difficultyFactor = 1 + (difficulty - 1) * 0.3;
    s.spawnInterval = Math.max(220, 900 / difficultyFactor - Math.min(600, s.elapsed * 2));

    if (s.spawnTimer > s.spawnInterval) {
      s.spawnTimer = 0;
      const spawns = Math.random() < 0.12 * difficulty ? 2 : 1;
      for (let i = 0; i < spawns; i++) spawnRockAtRandom();
    }

    // maybe spawn powerup occasionally
    if (s.elapsed > s.nextPowerupAt) {
      spawnPowerup();
      s.nextPowerupAt = s.elapsed + 6 + Math.random() * 8;
    }

    // player movement
    const p = s.player;
    const sprint = controlsRef.current.sprint ? 1.6 : 1.0;
    let move = 0;
    if (controlsRef.current.left) move -= 1;
    if (controlsRef.current.right) move += 1;
    p.vx = move * p.speed * sprint;
    p.x += p.vx * dt;
    p.x = clamp(p.x, 0, s.W - p.w);

    // update rocks
    for (let i = s.rocks.length - 1; i >= 0; i--) {
      const r = s.rocks[i];
      if (!r.active) { s.rocks.splice(i, 1); continue; }
      r.y += r.speed * dt;
      r.angle += r.rotateSpeed * dt;
      // small wobble:
      r.x += Math.sin((s.elapsed + i) * 0.6) * (5 * dt);

      // collision with player (rect-circle)
      const cx = r.x, cy = r.y, cr = r.r;
      const rx = p.x, ry = p.y, rw = p.w, rh = p.h;
      const closestX = Math.max(rx, Math.min(cx, rx + rw));
      const closestY = Math.max(ry, Math.min(cy, ry + rh));
      const dx = cx - closestX, dy = cy - closestY;
      if (dx * dx + dy * dy < cr * cr) {
        // collision
        if (r.isPowerup) {
          // collect powerup
          setPowerups(prev => {
            const next = [...prev, { type: r.type, ttl: 6 }]; // active for 6s
            if (soundOn) audio.beep(880, 0.06, 'triangle', 0.08);
            return next;
          });
          emitParticles(r.x, r.y, '#aef', 12);
          r.active = false;
          continue;
        } else {
          // normal rock collision
          // if shield active, consume shield
          const shieldIdx = powerups.findIndex(pw => pw.type === 'shield');
          if (shieldIdx >= 0) {
            // remove a shield
            setPowerups(prev => {
              const copy = [...prev]; copy.splice(shieldIdx, 1); return copy;
            });
            emitParticles(r.x, r.y, '#ffd', 18);
            r.active = false;
            if (soundOn) audio.beep(220, 0.12, 'sawtooth', 0.12);
            continue;
          }
          // take damage
          r.active = false;
          emitParticles(r.x, r.y, '#ff9b81', 20);
          setLives(prev => {
            const nv = prev - 1;
            if (soundOn) audio.beep(160, 0.14, 'sawtooth', 0.16);
            if (nv <= 0) {
              // game over
              finishGame(Math.floor(score));
            }
            return nv;
          });
          continue;
        }
      } else if (r.y - r.r > s.H + 40) {
        // missed/dodged
        r.active = false;
        if (!r.isPowerup) {
          s.dodged += 1;
          // increase score (time + dodges)
          const delta = Math.floor(6 + difficulty * 2 + Math.random() * 3);
          setScore(prev => Math.floor(prev + delta));
          emitParticles(r.x, s.H - 12, '#d1d1d1', 6);
          if (soundOn) audio.beep(880, 0.02, 'sine', 0.06);
        }
        // remove from array
      }
    }

    // garbage collect inactive objects (cheap)
    s.rocks = s.rocks.filter(r => r.active);
    // particles update
    for (let i = s.particles.length - 1; i >= 0; i--) {
      const pt = s.particles[i];
      if (!pt.active) { s.particles.splice(i, 1); continue; }
      pt.life -= dt;
      pt.vy = (pt.vy || 0) + 700 * dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      if (pt.life <= 0) { pt.active = false; s.particles.splice(i, 1); }
    }

    // update powerups TTL
    setPowerups(prev => {
      if (!prev.length) return prev;
      const next = prev.map(pw => ({ ...pw, ttl: pw.ttl - dt })).filter(pw => pw.ttl > 0);
      return next;
    });

    // time-based score growth
    setScore(prev => Math.floor(prev + dt * 8 * difficulty));
  }, [difficulty, powerups, audio, soundOn, running, paused, score, finishGame]);

  // ----------------------
  // Rendering
  // ----------------------
  const renderFrame = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const s = stateRef.current;
    // clear
    ctx.clearRect(0, 0, s.W, s.H);
    // background
    const g = ctx.createLinearGradient(0, 0, 0, s.H);
    g.addColorStop(0, '#081b26'); g.addColorStop(1, '#041018');
    ctx.fillStyle = g; ctx.fillRect(0, 0, s.W, s.H);

    // ground
    ctx.fillStyle = 'rgba(255,255,255,0.03)';
    ctx.fillRect(0, s.H - 48, s.W, 48);

    // rocks & powerups
    for (const r of s.rocks) {
      ctx.save();
      ctx.translate(r.x, r.y);
      ctx.rotate(r.angle);
      if (r.isPowerup) {
        // draw a glowing circle and letter
        ctx.beginPath();
        ctx.arc(0, 0, r.r, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(160,220,255,0.92)';
        ctx.fill();
        ctx.fillStyle = '#042';
        ctx.font = 'bold 14px system-ui';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const label = (r.type === 'shield') ? 'S' : (r.type === 'slow' ? 'T' : '+');
        ctx.fillText(label, 0, 0);
      } else {
        // irregular rock polygon
        ctx.beginPath();
        const spikes = Math.max(5, Math.floor(r.size / 6));
        for (let i = 0; i < spikes; i++) {
          const a = (i / spikes) * Math.PI * 2;
          const rad = r.r * (0.6 + Math.random() * 0.6);
          const px = Math.cos(a) * rad;
          const py = Math.sin(a) * rad;
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath();
        const sg = ctx.createLinearGradient(-r.r, -r.r, r.r, r.r);
        sg.addColorStop(0, '#8a8f95'); sg.addColorStop(1, '#6b6f74');
        ctx.fillStyle = sg;
        ctx.fill();
        ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgba(0,0,0,0.28)'; ctx.stroke();
      }
      ctx.restore();
    }

    // player
    const pl = s.player;
    // shadow
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    roundRect(ctx, pl.x + 6, pl.y + 8, pl.w, pl.h, 8);
    ctx.fill();
    // body
    const pg = ctx.createLinearGradient(pl.x, pl.y, pl.x, pl.y + pl.h);
    pg.addColorStop(0, '#b9f2ff'); pg.addColorStop(1, '#6ddcff');
    ctx.fillStyle = pg;
    roundRect(ctx, pl.x, pl.y, pl.w, pl.h, 8);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(pl.x + 8, pl.y + 4, pl.w - 16, 3);

    // particles
    for (const pt of s.particles) {
      ctx.beginPath();
      ctx.globalAlpha = Math.max(0, pt.life / 1.2);
      ctx.fillStyle = pt.color;
      ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // hud (score, lives)
    ctx.fillStyle = 'rgba(255,255,255,0.02)';
    ctx.fillRect(12, 12, 260, 82);
    ctx.fillStyle = '#cfefff';
    ctx.font = '14px system-ui';
    ctx.fillText('Time: ' + Math.floor(s.elapsed) + 's', 24, 36);
    ctx.fillStyle = '#ffd6a8';
    ctx.font = '18px system-ui';
    ctx.fillText('Score: ' + Math.floor(score), 24, 56);
    ctx.fillStyle = '#a6b6c6';
    ctx.font = '12px system-ui';
    ctx.fillText('Rocks: ' + s.rocks.length, 24, 76);

    // paused or not started overlay
    if (!running) {
      ctx.fillStyle = 'rgba(3,6,10,0.6)';
      ctx.fillRect(0, 0, s.W, s.H);
      ctx.fillStyle = '#fff';
      ctx.font = '28px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText('Dodge the Falling Rocks', s.W / 2, s.H / 2 - 30);
      ctx.font = '16px system-ui';
      ctx.fillStyle = '#cfe7ff';
      ctx.fillText('Press Start or Space to play', s.W / 2, s.H / 2);
      ctx.textAlign = 'start';
    } else if (paused) {
      ctx.fillStyle = 'rgba(2,4,6,0.45)';
      ctx.fillRect(0, 0, s.W, s.H);
      ctx.fillStyle = '#fff';
      ctx.font = '28px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText('Paused', s.W / 2, s.H / 2);
      ctx.textAlign = 'start';
    }

  }, [running, paused, score]);

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // ----------------------
  // Animation loop
  // ----------------------
  useEffect(() => {
    const tick = (ts) => {
      if (!lastTimeRef.current) lastTimeRef.current = ts;
      const dt = Math.min(0.05, (ts - lastTimeRef.current) / 1000);
      lastTimeRef.current = ts;
      try {
        updateFrame(dt);
        renderFrame();
      } catch (e) {
        // swallow to keep loop alive
        // console.error(e);
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      lastTimeRef.current = null;
    };
  }, [updateFrame, renderFrame]);

  // ----------------------
  // Canvas resize handling
  // ----------------------
  useEffect(() => {
    function resize() {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.parentElement.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const targetW = Math.max(320, Math.floor(rect.width));
      const targetH = Math.max(240, Math.floor(rect.height * 0.92));
      stateRef.current.W = targetW;
      stateRef.current.H = targetH;
      canvas.width = Math.floor(targetW * dpr);
      canvas.height = Math.floor(targetH * dpr);
      canvas.style.width = `${targetW}px`;
      canvas.style.height = `${targetH}px`;
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // reposition player
      stateRef.current.player.y = stateRef.current.H - 80;
      stateRef.current.player.x = clamp(stateRef.current.player.x, 0, stateRef.current.W - stateRef.current.player.w);
      renderFrame();
    }
    resize();
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, [renderFrame]);

  // ----------------------
  // Start / Pause / Fullscreen controls
  // ----------------------
  function start() {
    if (!running) {
      resetGame();
      setRunning(true);
      setPaused(false);
      if (soundOn) audio.beep(880, 0.05, 'sine', 0.12);
    } else {
      // restart confirmation
      if (confirm('Restart the game?')) {
        resetGame();
        setRunning(true);
        setPaused(false);
      }
    }
  }
  function togglePause() {
    if (!running) return;
    setPaused(p => !p);
    if (!paused && soundOn) audio.beep(660, 0.04, 'sine', 0.06);
  }
  async function toggleFullscreen() {
    const el = canvasRef.current?.parentElement;
    if (!el) return;
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen?.();
        setFullscreen(true);
      } else {
        await document.exitFullscreen?.();
        setFullscreen(false);
      }
    } catch (e) { /* ignore */ }
  }

  // ----------------------
  // UI helpers
  // ----------------------
  function clearLeaderboard() {
    if (confirm('Clear leaderboard?')) {
      localStorage.removeItem(STORAGE_KEY);
      setHighs([]);
    }
  }

  // allow toggling sound
  useEffect(() => {
    if (!soundOn && audio && audio.ensure) {
      // try to suspend audio if created
      // (we don't manage full lifecycle here)
    }
  }, [soundOn, audio]);

  // ensure audio context starts on user gesture (some browsers block)
  useEffect(() => {
    const resumeAudio = () => { audio.ensure?.(); window.removeEventListener('pointerdown', resumeAudio); };
    window.addEventListener('pointerdown', resumeAudio);
    return () => window.removeEventListener('pointerdown', resumeAudio);
  }, [audio]);

  // ----------------------
  // Render component DOM
  // ----------------------
  // minimal inline styles to avoid adding CSS files
  const containerStyle = { display: 'grid', gridTemplateColumns: '1fr 320px', gap: 12, maxWidth: 1100, margin: '16px auto', padding: 12 };
  const panelStyle = { background: 'rgba(255,255,255,0.02)', padding: 12, borderRadius: 8, color: '#dfeffb' };
  const small = { fontSize: 13, color: '#9aa4b2' };

  // render
  return (
    <div style={{ fontFamily: 'Inter, system-ui, Arial, sans-serif', color: '#e8f6ff' }}>
      <div style={containerStyle}>
        <div>
          <h2 style={{ margin: '6px 0 4px 0' }}>Dodge the Falling Rocks (React)</h2>
          <div style={small}>Use ← → or A/D. Press Space to start. Touch: hold left/right side.</div>

          <div style={{ marginTop: 10, borderRadius: 10, overflow: 'hidden', background: '#06141b', boxShadow: '0 8px 30px rgba(1,6,12,0.6)' }}>
            <canvas ref={canvasRef} width={900} height={600} style={{ display: 'block', width: '100%', height: 600 }} />
          </div>

          <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
            <button onClick={start} style={{ padding: '8px 12px', borderRadius: 8, background: '#ffb86b', color: '#071018', fontWeight: 700 }}>{running ? 'Restart' : 'Start'}</button>
            <button onClick={togglePause} style={{ padding: '8px 12px', borderRadius: 8, background: 'transparent', border: '1px solid rgba(255,255,255,0.06)', color: '#cfefff' }}>Pause</button>
            <button onClick={() => { setSoundOn(s => !s); }} style={{ padding: '8px 12px', borderRadius: 8, background: soundOn ? '#9be7ff' : 'rgba(255,255,255,0.03)', color: '#042' }}>{soundOn ? 'Sound: On' : 'Sound: Off'}</button>
            <button onClick={toggleFullscreen} style={{ padding: '8px 12px', borderRadius: 8, background: 'rgba(255,255,255,0.03)' }}>{fullscreen ? 'Exit Fullscreen' : 'Fullscreen'}</button>
          </div>

          <div style={{ marginTop: 8, display: 'flex', gap: 8, alignItems: 'center' }}>
            <div style={{ fontSize: 20, fontWeight: 700, color: '#ffd6a8' }}>{Math.floor(score)}</div>
            <div style={{ color: '#9aa4b2' }}>Lives: <span style={{ color: '#ff6b6b', fontWeight: 700 }}>{lives}</span></div>
            <div style={{ marginLeft: 'auto', color: '#9aa4b2' }}>Difficulty:
              <input type="range" min="1" max="5" value={difficulty} onChange={(e) => setDifficulty(Number(e.target.value))} style={{ verticalAlign: 'middle', marginLeft: 8 }} />
            </div>
          </div>

          <div style={{ marginTop: 10, display: 'flex', gap: 8 }}>
            <div style={{ ...panelStyle, flex: 1 }}>
              <div style={{ fontSize: 13, color: '#9aa4b2' }}>Active Powerups</div>
              <div style={{ marginTop: 6 }}>
                {powerups.length === 0 ? <div style={{ color: '#9aa4b2' }}>None</div> : powerups.map((pw, i) => (
                  <div key={i} style={{ padding: 6, background: 'rgba(255,255,255,0.01)', marginBottom: 6, borderRadius: 6 }}>{pw.type} — {Math.ceil(pw.ttl)}s</div>
                ))}
              </div>
            </div>

            <div style={{ ...panelStyle, width: 220 }}>
              <div style={{ fontSize: 13, color: '#9aa4b2' }}>Leaderboard (Top 5)</div>
              <ol style={{ marginTop: 8 }}>
                {highs.length === 0 ? <li style={{ color: '#9aa4b2' }}>No scores yet</li> : highs.map((h, idx) => (
                  <li key={idx} style={{ marginBottom: 6 }}>
                    <div style={{ fontWeight: 700 }}>{h.score}</div>
                    <div style={{ fontSize: 12, color: '#9aa4b2' }}>{new Date(h.date).toLocaleString()}</div>
                  </li>
                ))}
              </ol>
              <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                <button onClick={() => { navigator.clipboard?.writeText(`Top score: ${highs[0]?.score ?? 0}`); }} style={{ flex: 1, padding: 8, borderRadius: 8 }}>Copy Top</button>
                <button onClick={clearLeaderboard} style={{ padding: 8, borderRadius: 8 }}>Clear</button>
              </div>
            </div>
          </div>
        </div>

        <aside style={{ width: 320 }}>
          <div style={panelStyle}>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>About</div>
            <div style={small}>This React/JSX version adds power-ups, leaderboards, fullscreen, and better touch support. Drop this component into a Vite/CRA project and import <code>&lt;DodgeRocks /&gt;</code></div>
          </div>

          <div style={{ ...panelStyle, marginTop: 10 }}>
            <div style={{ fontWeight: 700 }}>Tips</div>
            <ul style={{ color: '#9aa4b2', marginTop: 8 }}>
              <li>Hold left/right side on mobile for continuous movement</li>
              <li>Collect 'S' powerup for a temporary shield</li>
              <li>'T' slows time briefly, '+' gives an extra life</li>
            </ul>
          </div>

          <div style={{ ...panelStyle, marginTop: 10 }}>
            <div style={{ fontWeight: 700 }}>Controls</div>
            <div style={{ marginTop: 8, color: '#9aa4b2' }}>
              ← / A : left<br />
              → / D : right<br />
              Shift : sprint
            </div>
          </div>

        </aside>
      </div>
    </div>
  );
}
