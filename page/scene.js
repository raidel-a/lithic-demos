// The demos page backdrop: the struck mineral from experiments/crystal-genesis,
// raymarched behind the page. It is dormant until audio plays: the core sits
// alone, and the seven spikes emerge only while a piece is running.

(() => {
  "use strict";

  const canvas = document.getElementById("backdrop");
  if (!canvas) return;

  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "low-power",
  });

  // Without WebGL2 the page is exactly what it was before: plain dark ground.
  if (!gl) {
    canvas.remove();
    return;
  }

  // ---- constants ---------------------------------------------------------

  const SPIKES = 7;
  const BUDS = 5;
  const SEED = 12345;
  const TAN_HALF = Math.tan((15 * Math.PI) / 180);
  const DISTANCE = 5.4;
  const BUDGET = 520000;
  const GROW_RATE = 0.8;
  const FADE_RATE = 1.6;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---- seed --------------------------------------------------------------

  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function unit(rand) {
    for (;;) {
      const x = rand() * 2 - 1;
      const y = rand() * 2 - 1;
      const z = rand() * 2 - 1;
      const len = Math.hypot(x, y, z);
      if (len > 0.2 && len <= 1) return [x / len, y / len, z / len];
    }
  }

  function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  function smoothstep(a, b, x) {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  }

  const rand = mulberry32(SEED);
  const axis = new Float32Array(SPIKES * 3);
  const phase = new Float32Array(SPIKES);
  const rate = new Float32Array(SPIKES);
  const reach = new Float32Array(SPIKES);
  const girth = new Float32Array(SPIKES);
  const len = new Float32Array(SPIKES);
  const wide = new Float32Array(SPIKES);

  for (let i = 0; i < SPIKES; i += 1) {
    const d = unit(rand);
    axis[i * 3] = d[0];
    axis[i * 3 + 1] = d[1];
    axis[i * 3 + 2] = d[2];
    phase[i] = rand() * Math.PI * 2;
    rate[i] = 0.11 + rand() * 0.24;
    reach[i] = 1.05 + rand() * 0.72;
    girth[i] = 0.085 + rand() * 0.065;
  }

  const budAxis = new Float32Array(BUDS * 3);
  const budLen = new Float32Array(BUDS);
  const budWide = new Float32Array(BUDS);
  const budAmt = new Float32Array(BUDS);
  let buds = [];

  const GROW = 0.18;

  function budShape(age, hold, shrink) {
    if (age < GROW) return age / GROW;
    if (age < GROW + hold) return 1;
    if (age < GROW + hold + shrink) return 1 - (age - GROW - hold) / shrink;
    return 0;
  }

  // ---- shaders -----------------------------------------------------------

  const VERT = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

  const MARCH = `#version 300 es
precision highp float;

out vec4 outColour;

uniform vec2 uRes;
uniform float uTime;
uniform float uGrowth;
uniform float uExposure;
uniform float uTanHalf;
uniform vec3 uEye;
uniform vec3 uFwd;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uAxis[${SPIKES}];
uniform float uLen[${SPIKES}];
uniform float uWide[${SPIKES}];
uniform vec3 uBudAxis[${BUDS}];
uniform float uBudLen[${BUDS}];
uniform float uBudWide[${BUDS}];
uniform float uBudAmt[${BUDS}];

const float CORE = 0.5;
const float ROUND = 0.02;
const float FILLET = 0.07;

float octahedron(vec3 p, float r) {
  p = abs(p);
  return (p.x + p.y + p.z - r) * 0.57735027;
}

float spike(vec3 p, vec3 dir, float reach, float girth) {
  vec3 d = normalize(dir);
  vec3 helper = abs(d.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 ex = normalize(cross(helper, d));
  vec3 ez = cross(d, ex);
  vec3 q = vec3(dot(p, ex), dot(p, d), dot(p, ez));
  q.y -= clamp(q.y, 0.0, reach);
  return octahedron(q, girth);
}

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

float field(vec3 p) {
  float d = octahedron(p, CORE);

  // The stone is bare while nothing plays, and the loop is not even running.
  if (uGrowth > 0.001) {
    for (int i = 0; i < ${SPIKES}; i++) {
      d = smin(d, spike(p, uAxis[i], uLen[i] * uGrowth, uWide[i] * uGrowth), FILLET);
    }
  }

  // Strikes land here, one lobe per detected onset.
  for (int i = 0; i < ${BUDS}; i++) {
    float amt = uBudAmt[i];
    if (amt > 0.001) {
      d = smin(d, spike(p, uBudAxis[i], max(0.02, uBudLen[i] * amt), max(0.015, uBudWide[i] * amt)), FILLET);
    }
  }

  return d - ROUND;
}

// Distance to the strike spikes alone, so a fresh hit can carry more light
// than the resting body without needing a second material.
float budField(vec3 p) {
  float d = 10.0;
  for (int i = 0; i < ${BUDS}; i++) {
    float amt = uBudAmt[i];
    if (amt > 0.001) {
      d = min(d, spike(p, uBudAxis[i], max(0.02, uBudLen[i] * amt), max(0.015, uBudWide[i] * amt)));
    }
  }
  return d;
}

vec3 normalAt(vec3 p) {
  const float e = 0.0018;
  const vec2 k = vec2(1.0, -1.0);
  return normalize(
    k.xyy * field(p + k.xyy * e) +
    k.yyx * field(p + k.yyx * e) +
    k.yxy * field(p + k.yxy * e) +
    k.xxx * field(p + k.xxx * e)
  );
}

vec3 sheen(float t) {
  vec3 bias = vec3(0.79, 0.78, 0.82);
  vec3 gain = vec3(0.21, 0.20, 0.26);
  vec3 phase = vec3(0.24, 0.46, 0.66);
  return bias + gain * cos(6.28318 * (vec3(t) + phase));
}

void main() {
  float aspect = uRes.x / uRes.y;
  vec2 uv = gl_FragCoord.xy / uRes * 2.0 - 1.0;
  uv.x *= aspect;

  float fit = min(1.0, aspect);
  vec3 rd = normalize(uFwd + (uv.x / fit) * uTanHalf * uRight + (uv.y / fit) * uTanHalf * uUp);
  vec3 ro = uEye;

  float t = 0.0;
  float clearance = 1e5;
  for (int i = 0; i < 64; i++) {
    float d = field(ro + rd * t);
    clearance = min(clearance, d);
    if (d < 0.0012) break;
    t += d * 0.94;
    if (t > 16.0) break;
  }

  vec3 p = ro + rd * t;
  vec3 n = normalAt(p);
  vec3 v = normalize(ro - p);
  vec3 l = normalize(vec3(0.45, 0.7, 0.25));
  vec3 h = normalize(l + v);

  float tight = pow(max(dot(n, h), 0.0), 90.0);
  float broad = pow(max(dot(n, h), 0.0), 32.0);
  float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);

  vec3 ambient = mix(vec3(0.17, 0.16, 0.19), vec3(0.42, 0.40, 0.48), n.y * 0.5 + 0.5);
  vec3 stone = vec3(0.50, 0.46, 0.58);

  // Backlit: the body stays near black so the page sits inside the silhouette,
  // and the stone is drawn by its rim and a thin glint.
  float rim = pow(1.0 - max(dot(n, v), 0.0), 1.8);

  vec3 lit = stone * ambient * 0.22;
  lit += sheen(fres * 1.2 + uTime * 0.03) * rim * 0.75;
  lit += vec3(1.0) * tight * 0.2;
  lit += vec3(0.9, 0.85, 1.0) * broad * 0.06;

  // A strike reads brighter than the body for as long as it lives.
  float strike = 1.0 - smoothstep(0.012, 0.055, budField(p));
  lit += sheen(0.15 + uTime * 0.02) * strike * 0.55;
  lit += vec3(1.0) * tight * strike * 0.35;

  lit *= uExposure;

  vec2 centre = gl_FragCoord.xy / uRes - 0.5;
  float dist = length(centre);
  vec3 bg = vec3(0.012, 0.011, 0.015) * (1.0 - dist * 0.6);
  bg += vec3(0.05, 0.042, 0.062) * exp(-dist * dist * 3.0);

  float cover = 1.0 - smoothstep(0.0, 0.012, max(clearance, 0.0));
  outColour = vec4(mix(bg, lit, cover), 1.0);
}
`;

  const BLUR = `#version 300 es
precision highp float;

out vec4 outColour;

uniform sampler2D uTex;
uniform vec2 uRes;
uniform vec2 uStep;

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec4 sum = texture(uTex, uv) * 0.18;
  sum += (texture(uTex, uv - uStep) + texture(uTex, uv + uStep)) * 0.15;
  sum += (texture(uTex, uv - uStep * 2.0) + texture(uTex, uv + uStep * 2.0)) * 0.12;
  sum += (texture(uTex, uv - uStep * 3.0) + texture(uTex, uv + uStep * 3.0)) * 0.09;
  sum += (texture(uTex, uv - uStep * 4.0) + texture(uTex, uv + uStep * 4.0)) * 0.05;
  outColour = sum;
}
`;

  const COMPOSITE = `#version 300 es
precision highp float;

out vec4 outColour;

uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform vec2 uRes;

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 colour = texture(uScene, uv).rgb + texture(uBloom, uv).rgb * 1.1;
  vec2 v = uv - 0.5;
  colour *= 1.0 - dot(v, v) * 0.5;
  colour = pow(colour, vec3(0.93));
  outColour = vec4(colour, 1.0);
}
`;

  // ---- programs ----------------------------------------------------------

  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(`backdrop shader: ${log}`);
    }
    return shader;
  }

  function program(fragSource) {
    const vert = compile(gl.VERTEX_SHADER, VERT);
    const frag = compile(gl.FRAGMENT_SHADER, fragSource);
    const prog = gl.createProgram();
    gl.attachShader(prog, vert);
    gl.attachShader(prog, frag);
    gl.linkProgram(prog);
    gl.deleteShader(vert);
    gl.deleteShader(frag);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog);
      gl.deleteProgram(prog);
      throw new Error(`backdrop program: ${log}`);
    }
    return { prog, u: new Proxy({}, { get: (cache, name) => {
      if (!(name in cache)) cache[name] = gl.getUniformLocation(prog, name);
      return cache[name];
    } }) };
  }

  let march;
  let blur;
  let composite;

  try {
    march = program(MARCH);
    blur = program(BLUR);
    composite = program(COMPOSITE);
  } catch (error) {
    canvas.remove();
    console.error(error);
    return;
  }

  // ---- targets -----------------------------------------------------------

  const halfFloat = gl.getExtension("EXT_color_buffer_float") !== null;
  const COLOUR = halfFloat
    ? { internal: gl.RGBA16F, type: gl.HALF_FLOAT }
    : { internal: gl.RGBA8, type: gl.UNSIGNED_BYTE };

  function target(w, h) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, COLOUR.internal, w, h, 0, gl.RGBA, COLOUR.type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!complete) throw new Error("backdrop target incomplete");
    return { tex, fbo, w, h };
  }

  function drop(rt) {
    if (!rt) return;
    gl.deleteTexture(rt.tex);
    gl.deleteFramebuffer(rt.fbo);
  }

  let scene = null;
  let bloomA = null;
  let bloomB = null;
  const view = { w: 1, h: 1 };

  // The stone is atmosphere: render it well under device resolution and let the
  // upscale soften it. That keeps the raymarch off the page's budget.
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const raw = Math.max(1, Math.round(window.innerWidth * dpr)) * Math.max(1, Math.round(window.innerHeight * dpr));
    const fit = Math.min(1, Math.sqrt(BUDGET / raw));

    view.w = Math.max(1, Math.round(window.innerWidth * dpr * fit));
    view.h = Math.max(1, Math.round(window.innerHeight * dpr * fit));
    canvas.width = view.w;
    canvas.height = view.h;

    drop(scene);
    drop(bloomA);
    drop(bloomB);
    scene = target(view.w, view.h);
    bloomA = target(Math.max(1, Math.round(view.w / 2)), Math.max(1, Math.round(view.h / 2)));
    bloomB = target(Math.max(1, Math.round(view.w / 2)), Math.max(1, Math.round(view.h / 2)));
  }

  // ---- camera ------------------------------------------------------------

  const eye = [0, 0.2, DISTANCE];
  const fwd = [0, -0.038, -0.999];
  const right = [1, 0, 0];
  const up = [0, 0.999, -0.038];

  let angle = 0.6;
  let breath = 0;

  function placeCamera() {
    eye[0] = Math.sin(angle) * DISTANCE;
    eye[1] = 0.2;
    eye[2] = Math.cos(angle) * DISTANCE;

    const eyeLen = Math.hypot(eye[0], eye[1], eye[2]) || 1;
    fwd[0] = -eye[0] / eyeLen;
    fwd[1] = -eye[1] / eyeLen;
    fwd[2] = -eye[2] / eyeLen;

    right[0] = -fwd[2];
    right[1] = 0;
    right[2] = fwd[0];
    const rightLen = Math.hypot(right[0], right[1], right[2]) || 1;
    right[0] /= rightLen;
    right[2] /= rightLen;

    up[0] = right[1] * fwd[2] - right[2] * fwd[1];
    up[1] = right[2] * fwd[0] - right[0] * fwd[2];
    up[2] = right[0] * fwd[1] - right[1] * fwd[0];
  }

  function morphSpikes(time) {
    for (let i = 0; i < SPIKES; i += 1) {
      const breathe = smoothstep(0.15, 0.85, 0.5 + 0.5 * Math.sin(time * rate[i] + phase[i]));
      len[i] = reach[i] * (0.3 + 0.7 * breathe);
      wide[i] = girth[i] * (0.35 + 0.65 * breathe);
    }
  }

  // ---- playback gate -----------------------------------------------------

  let playing = false;
  let growth = 0;
  let running = false;
  let visible = !document.hidden;
  let raf = 0;
  let last = 0;

  document.addEventListener("lithic:playback", (event) => {
    playing = Boolean(event.detail && event.detail.playing);
    if (playing) {
      startAudio();
      if (audioContext && audioContext.state === "suspended") audioContext.resume();
      start();
    }
  });

  // ---- analysis ----------------------------------------------------------

  let media = null;
  let audioContext = null;
  let analyser = null;
  let gainNode = null;
  let volume = 1;
  let spectrum = null;
  let previous = null;
  let time = null;
  let level = 0;
  let levelTarget = 0;
  let lastOnset = 0;
  let onsetCount = 0;
  let lastStrength = 0;
  let lastCentroid = 0.5;
  let lastFlux = 0;

  const fluxHistory = [];
  const FLUX_WINDOW = 43;
  const REFRACTORY = 0.1;
  const MAX_BIN = 430;

  document.addEventListener("lithic:media", (event) => {
    media = event.detail && event.detail.element ? event.detail.element : null;
  });

  // Routing the element through the graph detaches its own volume, so the
  // slider drives a gain node instead.
  document.addEventListener("lithic:volume", (event) => {
    volume = clamp(Number(event.detail && event.detail.volume), 0, 1);
    if (Number.isNaN(volume)) volume = 1;
    if (gainNode) gainNode.gain.value = volume;
  });

  // From file:// the media element is cross-origin to the page, and Chrome will
  // not hand its samples to Web Audio: routing it outputs zeroes and silences
  // playback outright. So leave the element on its own output and follow the
  // peaks baked into the page instead; only a served page gets live analysis.
  let direct = null;
  let peakSets = null;

  function bindDirectTrack() {
    if (!peakSets) {
      try {
        peakSets = JSON.parse(document.getElementById("peaks").textContent) || {};
      } catch (error) {
        peakSets = {};
      }
    }
    const track = document.querySelector(".track.is-current");
    const data = track && peakSets[track.dataset.slug];
    const duration = track ? Number(track.dataset.duration) || 0 : 0;
    direct = data && data.length && duration > 0
      ? { data, duration, rise: 0, history: [] }
      : null;
  }

  function startAudio() {
    if (!media) return;
    if (location.protocol === "file:") {
      bindDirectTrack();
      return;
    }
    if (audioContext) return;
    try {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      audioContext = new Ctor();
      const source = audioContext.createMediaElementSource(media);
      analyser = audioContext.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0;
      gainNode = audioContext.createGain();
      gainNode.gain.value = volume;
      source.connect(analyser);
      analyser.connect(gainNode);
      gainNode.connect(audioContext.destination);
      spectrum = new Uint8Array(analyser.frequencyBinCount);
      previous = new Uint8Array(analyser.frequencyBinCount);
      time = new Uint8Array(analyser.fftSize);
    } catch (error) {
      audioContext = null;
      analyser = null;
      gainNode = null;
      console.warn("backdrop: live analysis unavailable", error);
    }
  }

  // A context may only start inside a gesture, and the play event arrives after
  // the click, so open it on the first pointer press or key.
  document.addEventListener("pointerdown", startAudio, { once: true, capture: true });
  document.addEventListener("keydown", startAudio, { once: true, capture: true });

  function strike(centroid, strength) {
    const azimuth = centroid * Math.PI * 4;
    const elevation = (0.5 - centroid) * 1.5;
    const flat = Math.cos(elevation);

    buds.push({
      age: 0,
      axis: [flat * Math.sin(azimuth), Math.sin(elevation), flat * Math.cos(azimuth)],
      hold: 0.25 + strength * 0.45,
      shrink: 0.45 + strength * 0.55,
      length: 0.45 + strength * 1.0,
      girth: 0.03 + strength * 0.05 * (1.1 - centroid * 0.6),
    });
    if (buds.length > BUDS) buds = buds.slice(-BUDS);
  }

  // Spectral flux with an adaptive threshold: cheap, and it fires on the
  // instrument's transients rather than on sustained level.
  // A local envelope of the baked peaks gives the level; a rise above its own
  // recent mean is a strike. Coarser than spectral flux, but the same reaction.
  function detectFromPeaks(now) {
    if (!direct || !media) return;
    const { data, duration } = direct;
    const at = clamp(media.currentTime / duration, 0, 1) * (data.length - 1);
    const centre = Math.round(at);
    const radius = Math.max(1, Math.round(data.length / 600));
    let sum = 0;
    let count = 0;
    let peak = 0;
    for (let i = centre - radius; i <= centre + radius; i += 1) {
      if (i < 0 || i >= data.length) continue;
      sum += data[i];
      count += 1;
      if (data[i] > peak) peak = data[i];
    }
    const envelope = count > 0 ? sum / count / 100 : 0;
    levelTarget = Math.min(1, envelope * 2.4);

    const height = peak / 100;
    const rise = Math.max(0, height - direct.rise);
    direct.rise = height;
    lastFlux = rise;

    direct.history.push(rise);
    if (direct.history.length > FLUX_WINDOW) direct.history.shift();
    if (direct.history.length < 12) return;

    let mean = 0;
    for (const value of direct.history) mean += value;
    mean /= direct.history.length;

    let variance = 0;
    for (const value of direct.history) variance += (value - mean) ** 2;
    variance /= direct.history.length;

    const threshold = mean + 1.4 * Math.sqrt(variance) + 0.04;
    const seconds = now / 1000;
    if (rise <= threshold || seconds - lastOnset < REFRACTORY) return;

    lastOnset = seconds;
    lastStrength = Math.min(1, (rise - threshold) / (threshold + 0.35));
    // no spectrum to take a centroid from: fan the strikes across the front
    lastCentroid = 0.5 + 0.3 * Math.sin(onsetCount * 1.7);
    onsetCount += 1;
    strike(lastCentroid, lastStrength);
  }

  function detectOnsets(now) {
    if (direct) {
      detectFromPeaks(now);
      return;
    }
    if (!analyser || !spectrum) return;
    analyser.getByteFrequencyData(spectrum);
    analyser.getByteTimeDomainData(time);

    let sum = 0;
    for (let i = 0; i < time.length; i += 1) {
      const v = (time[i] - 128) / 128;
      sum += v * v;
    }
    levelTarget = Math.min(1, Math.sqrt(sum / time.length) * 3.4);

    const limit = Math.min(spectrum.length, MAX_BIN);
    let flux = 0;
    let weighted = 0;
    let total = 0;

    for (let i = 1; i < limit; i += 1) {
      const delta = spectrum[i] - previous[i];
      if (delta > 0) flux += delta;
      weighted += spectrum[i] * i;
      total += spectrum[i];
    }
    previous.set(spectrum);

    flux /= limit;
    lastFlux = flux;

    fluxHistory.push(flux);
    if (fluxHistory.length > FLUX_WINDOW) fluxHistory.shift();
    if (fluxHistory.length < 12) return;

    let mean = 0;
    for (const value of fluxHistory) mean += value;
    mean /= fluxHistory.length;

    let variance = 0;
    for (const value of fluxHistory) variance += (value - mean) ** 2;
    variance /= fluxHistory.length;

    const threshold = mean + 1.55 * Math.sqrt(variance) + 0.5;
    const seconds = now / 1000;
    if (flux <= threshold || total <= 0 || seconds - lastOnset < REFRACTORY) return;

    lastOnset = seconds;
    lastStrength = Math.min(1, (flux - threshold) / (threshold + 1.5));
    lastCentroid = total > 0 ? weighted / total / limit : 0.5;
    onsetCount += 1;
    strike(lastCentroid, lastStrength);
  }

  // ---- frame -------------------------------------------------------------

  function schedule() {
    if (!running) return;
    raf = requestAnimationFrame(frame);
  }

  function frame(now) {
    raf = 0;
    if (!running) return;

    const dt = clamp((now - last) / 1000, 0, 0.1);
    last = now;

    if (playing) {
      growth = Math.min(1, growth + dt * GROW_RATE);
      breath += dt;
      if (!still) angle += dt * 0.045;
      detectOnsets(now);
    } else {
      growth = Math.max(0, growth - dt * FADE_RATE);
      levelTarget = 0;
    }

    const rate = levelTarget > level ? 22 : 3.2;
    level += (levelTarget - level) * (1 - Math.exp(-rate * dt));

    morphSpikes(breath);

    for (const bud of buds) bud.age += dt;
    buds = buds.filter((bud) => bud.age < GROW + bud.hold + bud.shrink);

    for (let i = 0; i < BUDS; i += 1) {
      const bud = buds[i];
      budAmt[i] = bud ? budShape(bud.age, bud.hold, bud.shrink) * growth : 0;
      budAxis[i * 3] = bud ? bud.axis[0] : 0;
      budAxis[i * 3 + 1] = bud ? bud.axis[1] : 1;
      budAxis[i * 3 + 2] = bud ? bud.axis[2] : 0;
      budLen[i] = bud ? bud.length : 0;
      budWide[i] = bud ? bud.girth : 0;
    }

    placeCamera();
    draw();

    if (!playing && growth === 0) {
      stop();
      return;
    }

    schedule();
  }

  function draw() {
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.fbo);
    gl.viewport(0, 0, scene.w, scene.h);
    gl.useProgram(march.prog);
    gl.uniform2f(march.u.uRes, scene.w, scene.h);
    gl.uniform1f(march.u.uTime, breath);
    gl.uniform1f(march.u.uGrowth, growth);
    gl.uniform1f(march.u.uExposure, (0.55 + 0.45 * growth) * (0.84 + 0.38 * level));
    gl.uniform1f(march.u.uTanHalf, TAN_HALF);
    gl.uniform3fv(march.u.uEye, eye);
    gl.uniform3fv(march.u.uFwd, fwd);
    gl.uniform3fv(march.u.uRight, right);
    gl.uniform3fv(march.u.uUp, up);
    gl.uniform3fv(march.u.uAxis, axis);
    gl.uniform1fv(march.u.uLen, len);
    gl.uniform1fv(march.u.uWide, wide);
    gl.uniform3fv(march.u.uBudAxis, budAxis);
    gl.uniform1fv(march.u.uBudLen, budLen);
    gl.uniform1fv(march.u.uBudWide, budWide);
    gl.uniform1fv(march.u.uBudAmt, budAmt);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    let source = scene.tex;
    for (let pass = 0; pass < 2; pass += 1) {
      blurInto(source, bloomA, 1, 0);
      blurInto(bloomA.tex, bloomB, 0, 1);
      source = bloomB.tex;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, view.w, view.h);
    gl.useProgram(composite.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, scene.tex);
    gl.uniform1i(composite.u.uScene, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, source);
    gl.uniform1i(composite.u.uBloom, 1);
    gl.uniform2f(composite.u.uRes, view.w, view.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function blurInto(source, dest, dx, dy) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, dest.fbo);
    gl.viewport(0, 0, dest.w, dest.h);
    gl.useProgram(blur.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, source);
    gl.uniform1i(blur.u.uTex, 0);
    gl.uniform2f(blur.u.uRes, dest.w, dest.h);
    gl.uniform2f(blur.u.uStep, dx / dest.w, dy / dest.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // ---- lifecycle ---------------------------------------------------------

  function start() {
    if (running || !visible) return;
    running = true;
    last = performance.now();
    schedule();
  }

  function stop() {
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  document.addEventListener("visibilitychange", () => {
    visible = !document.hidden;
    if (!visible) {
      stop();
      return;
    }
    if (playing || growth > 0) start();
    // The idle stone is a still image with no loop running, so repaint it in
    // case the browser dropped the canvas while the tab was away.
    else draw();
  });

  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    stop();
  });

  canvas.addEventListener("webglcontextrestored", () => {
    resize();
    placeCamera();
    morphSpikes(breath);
    draw();
  });

  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      resize();
      placeCamera();
      morphSpikes(breath);
      draw();
    }, 80);
  });

  // First paint: the bare core, and then the loop stays off until audio starts.
  morphSpikes(0);
  placeCamera();
  resize();
  draw();

  // ---- study hook --------------------------------------------------------

  window.backdrop = {
    read() {
      return {
        buffer: [view.w, view.h],
        css: [window.innerWidth, window.innerHeight],
        growth,
        playing,
        running,
        motion: still ? "reduced" : "full",
        audio: {
          ready: analyser !== null,
          state: audioContext ? audioContext.state : "none",
          mode: direct ? "peaks" : (analyser ? "spectrum" : "none"),
          volume: gainNode ? +gainNode.gain.value.toFixed(2) : null,
          onsets: onsetCount,
          buds: buds.length,
          flux: +lastFlux.toFixed(2),
          level: +level.toFixed(2),
          strength: +lastStrength.toFixed(2),
          centroid: +lastCentroid.toFixed(2),
        },
      };
    },
    bench(frames = 20) {
      const n = Math.max(1, Math.min(200, Math.round(frames) || 20));
      const wasRunning = running;
      if (wasRunning) stop();
      draw();
      const t0 = performance.now();
      for (let i = 0; i < n; i += 1) draw();
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      const ms = (performance.now() - t0) / n;
      if (wasRunning) start();
      return +ms.toFixed(2);
    },
  };
})();
