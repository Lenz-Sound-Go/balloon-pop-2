const canvas = document.querySelector("#gameCanvas");
const ctx = canvas.getContext("2d");
const scoreEl = document.querySelector("#score");
const comboEl = document.querySelector("#combo");
const livesEl = document.querySelector("#lives");
const bestEl = document.querySelector("#best");
const overlay = document.querySelector("#overlay");
const overlayTitle = document.querySelector("#overlayTitle");
const overlayText = document.querySelector("#overlayText");
const primaryButton = document.querySelector("#primaryButton");

const HIGH_SCORE_KEY = "balloon-pop-2-high-score";
const ASSET_PATHS = {
  pink: "assets/balloon_pink.png",
  blue: "assets/balloon_blue.png",
  golden: "assets/balloon_golden.png",
  bomb: "assets/bomb_balloon.png",
  background: "assets/sky_background.png",
  particles: "assets/pop_particles.png",
};
const BALLOON_TYPES = {
  pink: { points: 1, weight: 44, radius: 44 },
  blue: { points: 1, weight: 44, radius: 44 },
  golden: { points: 3, weight: 12, radius: 40 },
  bomb: { points: -1, weight: 15, radius: 42 },
};

let audioCtx = null;
let masterGain = null;
let imagesLoaded = 0;
let width = 0;
let height = 0;
let dpr = 1;
let state = "start";
let score = 0;
let highScore = Number(localStorage.getItem(HIGH_SCORE_KEY) || 0);
let lives = 3;
let combo = 0;
let difficulty = 1;
let elapsed = 0;
let lastTime = 0;
let spawnTimer = 0;
let spawnEvery = 920;
let animationFrame = 0;
let screenShake = 0;
let balloons = [];
let particles = [];
let floatTexts = [];

const images = Object.fromEntries(
  Object.entries(ASSET_PATHS).map(([key, src]) => {
    const image = new Image();
    image.src = src;
    image.addEventListener("load", () => {
      imagesLoaded += 1;
    });
    return [key, image];
  }),
);

function initAudio() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = 0.52;
    masterGain.connect(audioCtx.destination);
  }

  if (audioCtx.state === "suspended") {
    audioCtx.resume();
  }
}

function playTone({ frequency, start, duration, type = "sine", gain = 0.18, endFrequency }) {
  const osc = audioCtx.createOscillator();
  const amp = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(frequency, start);
  if (endFrequency) {
    osc.frequency.exponentialRampToValueAtTime(endFrequency, start + duration);
  }
  amp.gain.setValueAtTime(gain, start);
  amp.gain.exponentialRampToValueAtTime(0.001, start + duration);
  osc.connect(amp);
  amp.connect(masterGain);
  osc.start(start);
  osc.stop(start + duration + 0.02);
}

function playNoise(start, duration, gain = 0.28) {
  const buffer = audioCtx.createBuffer(1, audioCtx.sampleRate * duration, audioCtx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) {
    data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  }
  const noise = audioCtx.createBufferSource();
  const filter = audioCtx.createBiquadFilter();
  const amp = audioCtx.createGain();
  noise.buffer = buffer;
  filter.type = "bandpass";
  filter.frequency.setValueAtTime(1200, start);
  filter.frequency.exponentialRampToValueAtTime(160, start + duration);
  amp.gain.setValueAtTime(gain, start);
  amp.gain.exponentialRampToValueAtTime(0.001, start + duration);
  noise.connect(filter);
  filter.connect(amp);
  amp.connect(masterGain);
  noise.start(start);
  noise.stop(start + duration);
}

function playPopSound() {
  initAudio();
  const now = audioCtx.currentTime;
  playTone({ frequency: 520, endFrequency: 920, start: now, duration: 0.07, type: "triangle", gain: 0.22 });
  playTone({ frequency: 230, endFrequency: 110, start: now, duration: 0.11, type: "sine", gain: 0.1 });
  playNoise(now, 0.08, 0.08);
}

function playBombExplosion() {
  initAudio();
  const now = audioCtx.currentTime;
  playNoise(now, 0.55, 0.36);
  playTone({ frequency: 95, endFrequency: 36, start: now, duration: 0.48, type: "sawtooth", gain: 0.28 });
  playTone({ frequency: 180, endFrequency: 70, start: now + 0.04, duration: 0.32, type: "square", gain: 0.12 });
}

function playComboJingle() {
  initAudio();
  const now = audioCtx.currentTime;
  [660, 880, 1175].forEach((frequency, index) => {
    playTone({ frequency, start: now + index * 0.07, duration: 0.16, type: "triangle", gain: 0.13 });
  });
}

function playGameOverTune() {
  initAudio();
  const now = audioCtx.currentTime;
  [392, 330, 262, 196].forEach((frequency, index) => {
    playTone({ frequency, start: now + index * 0.18, duration: 0.34, type: "triangle", gain: 0.16 });
  });
}

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  width = Math.max(320, rect.width);
  height = Math.max(480, rect.height);
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function updateHud() {
  scoreEl.textContent = String(score);
  comboEl.textContent = `x${combo}`;
  livesEl.textContent = "♥".repeat(Math.max(0, lives)) || "—";
  bestEl.textContent = String(highScore);
}

function chooseBalloonType() {
  const adjustedBombWeight = Math.min(30, BALLOON_TYPES.bomb.weight + difficulty * 1.1);
  const adjustedGoldenWeight = Math.max(7, BALLOON_TYPES.golden.weight - difficulty * 0.2);
  const table = [
    ["pink", BALLOON_TYPES.pink.weight],
    ["blue", BALLOON_TYPES.blue.weight],
    ["golden", adjustedGoldenWeight],
    ["bomb", adjustedBombWeight],
  ];
  const total = table.reduce((sum, item) => sum + item[1], 0);
  let roll = Math.random() * total;
  for (const [type, weight] of table) {
    roll -= weight;
    if (roll <= 0) return type;
  }
  return "pink";
}

function spawnBalloon() {
  const type = chooseBalloonType();
  const config = BALLOON_TYPES[type];
  const radius = config.radius * (0.85 + Math.random() * 0.32);
  const x = radius + Math.random() * (width - radius * 2);
  const y = height + radius + Math.random() * 60;
  const speed = (72 + difficulty * 18 + Math.random() * 34) * (type === "golden" ? 1.16 : 1);
  balloons.push({
    type,
    x,
    y,
    radius,
    speed,
    wobble: Math.random() * Math.PI * 2,
    wobbleSpeed: 1.2 + Math.random() * 1.8,
    popped: false,
    rotation: (Math.random() - 0.5) * 0.15,
  });
}

function addFloatText(text, x, y, color = "#ffffff") {
  floatTexts.push({ text, x, y, color, age: 0, life: 780 });
}

function createParticles(x, y, type) {
  const palette = type === "bomb" ? ["#262b38", "#ff6a2a", "#ffd24d", "#7b1022"] : ["#ff4f9d", "#3fb9ff", "#ffd43d", "#ffffff"];
  const count = type === "bomb" ? 38 : 24 + Math.min(combo, 10);
  for (let i = 0; i < count; i += 1) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 80 + Math.random() * (type === "bomb" ? 320 : 230);
    particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - Math.random() * 70,
      size: 5 + Math.random() * 13,
      rotation: Math.random() * Math.PI,
      spin: (Math.random() - 0.5) * 10,
      color: palette[Math.floor(Math.random() * palette.length)],
      age: 0,
      life: 520 + Math.random() * 420,
      useTexture: Math.random() > 0.48,
    });
  }
}

function popBalloon(balloon) {
  if (balloon.popped || state !== "playing") return;
  balloon.popped = true;
  const points = BALLOON_TYPES[balloon.type].points;
  balloons = balloons.filter((item) => item !== balloon);
  createParticles(balloon.x, balloon.y, balloon.type);

  if (balloon.type === "bomb") {
    score = Math.max(0, score + points);
    lives -= 1;
    combo = 0;
    screenShake = 18;
    playBombExplosion();
    addFloatText("BOOM -1", balloon.x, balloon.y, "#2d2340");
    if (lives <= 0) endGame();
  } else {
    combo += 1;
    const comboBonus = combo > 0 && combo % 5 === 0 ? Math.floor(combo / 5) : 0;
    const totalPoints = points + comboBonus;
    score += totalPoints;
    playPopSound();
    if (comboBonus > 0) {
      playComboJingle();
      addFloatText(`COMBO +${totalPoints}`, balloon.x, balloon.y, "#ffcf32");
    } else {
      addFloatText(`+${points}`, balloon.x, balloon.y, balloon.type === "golden" ? "#ffd43d" : "#ffffff");
    }
  }

  if (score > highScore) {
    highScore = score;
    localStorage.setItem(HIGH_SCORE_KEY, String(highScore));
  }
  updateHud();
}

function missBalloon(balloon) {
  balloons = balloons.filter((item) => item !== balloon);
  if (balloon.type !== "bomb") {
    lives -= 1;
    combo = 0;
    addFloatText("Miss!", balloon.x, 86, "#ff437e");
    screenShake = 8;
    if (lives <= 0) endGame();
  }
  updateHud();
}

function startGame() {
  initAudio();
  state = "playing";
  score = 0;
  lives = 3;
  combo = 0;
  difficulty = 1;
  elapsed = 0;
  spawnTimer = 250;
  spawnEvery = 880;
  balloons = [];
  particles = [];
  floatTexts = [];
  screenShake = 0;
  overlay.classList.add("hidden");
  updateHud();
  lastTime = performance.now();
  cancelAnimationFrame(animationFrame);
  animationFrame = requestAnimationFrame(loop);
}

function showStartScreen() {
  state = "start";
  overlayTitle.textContent = "Balloon Pop 2";
  overlayText.textContent = "Pop pink and blue balloons for +1, golden balloons for +3, and avoid bomb balloons. Keep streaks alive for combo bonuses. You have 3 lives.";
  primaryButton.textContent = "Start popping";
  overlay.classList.remove("hidden");
  updateHud();
}

function endGame() {
  if (state !== "playing") return;
  state = "gameover";
  cancelAnimationFrame(animationFrame);
  playGameOverTune();
  overlayTitle.textContent = "Game Over";
  overlayText.textContent = `Final score: ${score}. Best score: ${highScore}. Pop clean streaks to build combo bonuses, but dodge those bombs!`;
  primaryButton.textContent = "Play again";
  overlay.classList.remove("hidden");
}

function update(delta) {
  elapsed += delta;
  difficulty = 1 + elapsed / 18000 + score / 55;
  spawnEvery = Math.max(285, 930 - difficulty * 58);
  spawnTimer -= delta;

  while (spawnTimer <= 0) {
    spawnBalloon();
    spawnTimer += spawnEvery * (0.72 + Math.random() * 0.56);
  }

  for (const balloon of [...balloons]) {
    balloon.wobble += (delta / 1000) * balloon.wobbleSpeed;
    balloon.y -= (balloon.speed * delta) / 1000;
    balloon.x += Math.sin(balloon.wobble) * (delta / 1000) * 26;
    if (balloon.y + balloon.radius < -20) {
      missBalloon(balloon);
    }
  }

  for (const particle of particles) {
    particle.age += delta;
    particle.x += (particle.vx * delta) / 1000;
    particle.y += (particle.vy * delta) / 1000;
    particle.vy += (360 * delta) / 1000;
    particle.rotation += (particle.spin * delta) / 1000;
  }
  particles = particles.filter((particle) => particle.age < particle.life);

  for (const text of floatTexts) {
    text.age += delta;
    text.y -= (58 * delta) / 1000;
  }
  floatTexts = floatTexts.filter((text) => text.age < text.life);

  screenShake = Math.max(0, screenShake - delta * 0.045);
}

function drawBackground() {
  const image = images.background;
  if (image.complete && image.naturalWidth) {
    const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
    const drawWidth = image.naturalWidth * scale;
    const drawHeight = image.naturalHeight * scale;
    ctx.drawImage(image, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
  } else {
    const gradient = ctx.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, "#87ddff");
    gradient.addColorStop(1, "#ecfaff");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
  }

  ctx.fillStyle = "rgba(255, 255, 255, 0.18)";
  for (let y = 120; y < height; y += 84) {
    ctx.fillRect(0, y, width, 1);
  }
}

function drawBalloon(balloon) {
  const image = images[balloon.type];
  const bob = Math.sin(balloon.wobble) * 5;
  const size = balloon.radius * 2.42;
  ctx.save();
  ctx.translate(balloon.x, balloon.y + bob);
  ctx.rotate(balloon.rotation + Math.sin(balloon.wobble) * 0.07);
  ctx.shadowColor = balloon.type === "bomb" ? "rgba(29, 25, 39, 0.32)" : "rgba(39, 92, 140, 0.26)";
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 8;
  if (image.complete && image.naturalWidth) {
    ctx.drawImage(image, -size / 2, -size / 2, size, size);
  } else {
    ctx.beginPath();
    ctx.fillStyle = balloon.type === "golden" ? "#ffd43d" : balloon.type === "bomb" ? "#30303a" : balloon.type === "blue" ? "#3fb9ff" : "#ff4f9d";
    ctx.ellipse(0, 0, balloon.radius * 0.82, balloon.radius, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawParticles() {
  const texture = images.particles;
  for (const particle of particles) {
    const alpha = Math.max(0, 1 - particle.age / particle.life);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(particle.x, particle.y);
    ctx.rotate(particle.rotation);
    if (particle.useTexture && texture.complete && texture.naturalWidth) {
      ctx.drawImage(texture, -particle.size / 2, -particle.size / 2, particle.size, particle.size);
    } else {
      ctx.fillStyle = particle.color;
      ctx.fillRect(-particle.size / 2, -particle.size / 2, particle.size, particle.size * 0.58);
    }
    ctx.restore();
  }
}

function drawFloatTexts() {
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const text of floatTexts) {
    const progress = text.age / text.life;
    ctx.save();
    ctx.globalAlpha = 1 - progress;
    ctx.font = `900 ${Math.max(22, Math.min(width, height) * 0.052)}px Inter, system-ui, sans-serif`;
    ctx.lineWidth = 6;
    ctx.strokeStyle = "rgba(20, 50, 96, 0.55)";
    ctx.fillStyle = text.color;
    ctx.strokeText(text.text, text.x, text.y);
    ctx.fillText(text.text, text.x, text.y);
    ctx.restore();
  }
}

function drawDifficultyBadge() {
  if (state !== "playing") return;
  ctx.save();
  ctx.globalAlpha = 0.72;
  ctx.fillStyle = "rgba(255, 255, 255, 0.7)";
  ctx.strokeStyle = "rgba(255, 255, 255, 0.88)";
  ctx.lineWidth = 1;
  const label = `Level ${Math.max(1, Math.floor(difficulty))}`;
  ctx.font = "900 14px Inter, system-ui, sans-serif";
  const boxWidth = ctx.measureText(label).width + 28;
  const x = width - boxWidth - 18;
  const y = height - 48;
  roundRect(x, y, boxWidth, 30, 999);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#143260";
  ctx.fillText(label, x + 14, y + 20);
  ctx.restore();
}

function roundRect(x, y, rectWidth, rectHeight, radius) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + rectWidth, y, x + rectWidth, y + rectHeight, radius);
  ctx.arcTo(x + rectWidth, y + rectHeight, x, y + rectHeight, radius);
  ctx.arcTo(x, y + rectHeight, x, y, radius);
  ctx.arcTo(x, y, x + rectWidth, y, radius);
  ctx.closePath();
}

function render() {
  ctx.save();
  const shakeX = screenShake ? (Math.random() - 0.5) * screenShake : 0;
  const shakeY = screenShake ? (Math.random() - 0.5) * screenShake : 0;
  ctx.translate(shakeX, shakeY);
  drawBackground();
  balloons.forEach(drawBalloon);
  drawParticles();
  drawFloatTexts();
  ctx.restore();
  drawDifficultyBadge();
}

function loop(now) {
  const delta = Math.min(34, now - lastTime || 16);
  lastTime = now;
  update(delta);
  render();
  if (state === "playing") {
    animationFrame = requestAnimationFrame(loop);
  }
}

function pointerPosition(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * (width / rect.width),
    y: (event.clientY - rect.top) * (height / rect.height),
  };
}

function handlePointer(event) {
  event.preventDefault();
  if (state !== "playing") return;
  const point = pointerPosition(event);
  for (let i = balloons.length - 1; i >= 0; i -= 1) {
    const balloon = balloons[i];
    const dx = point.x - balloon.x;
    const dy = point.y - balloon.y;
    const hitRadius = balloon.radius * 1.18;
    if (dx * dx + dy * dy <= hitRadius * hitRadius) {
      popBalloon(balloon);
      return;
    }
  }
  combo = 0;
  updateHud();
}

primaryButton.addEventListener("click", startGame);
canvas.addEventListener("pointerdown", handlePointer, { passive: false });
window.addEventListener("keydown", (event) => {
  if (event.code === "Space" && state !== "playing") {
    event.preventDefault();
    startGame();
  }
});
window.addEventListener("resize", () => {
  resizeCanvas();
  render();
});

resizeCanvas();
showStartScreen();
render();
