(() => {
  const peaks = JSON.parse(document.getElementById("peaks").textContent);
  const scores = JSON.parse(document.getElementById("scores").textContent);
  const rawScores = JSON.parse(document.getElementById("raw-scores").textContent);
  const tracks = [...document.querySelectorAll(".track")];
  const audio = new Audio();
  audio.preload = "metadata";

  // The backdrop builds its analyser around this element; nothing else moves.
  document.dispatchEvent(new CustomEvent("lithic:media", { detail: { element: audio } }));

  // The backdrop listens for this and keeps the stone bare until a piece runs.
  const signalPlayback = () => {
    document.dispatchEvent(new CustomEvent("lithic:playback", { detail: { playing: !audio.paused } }));
  };
  audio.addEventListener("play", signalPlayback);
  audio.addEventListener("pause", signalPlayback);
  audio.addEventListener("ended", signalPlayback);

  const styles = getComputedStyle(document.documentElement);
  const colourAccent = styles.getPropertyValue("--accent").trim() || "#6fd6c4";
  const colourWave = styles.getPropertyValue("--wave").trim() || "#3a3d36";
  const colourInk = styles.getPropertyValue("--ink").trim() || "#f3f4e1";
  const colourRule = styles.getPropertyValue("--rule").trim() || "#24261f";
  const colourDim = styles.getPropertyValue("--dim").trim() || "#5c5e58";

  const slider = document.getElementById("volume");
  const volumeValue = document.getElementById("volume-value");
  const volumeKey = "lithic.demos.volume";

  const scoreDialog = document.getElementById("score-dialog");
  const scoreText = document.getElementById("score-text");
  const scoreTitle = document.getElementById("score-dialog-title");
  const scoreDownload = document.getElementById("score-download");
  const scoreClose = scoreDialog.querySelector(".dialog-close");

  const transportToggle = document.getElementById("transport-toggle");
  const transportTitle = document.getElementById("transport-title");
  const transportTrack = document.getElementById("transport-track");
  const transportFill = document.getElementById("transport-fill");
  const transportTime = document.getElementById("transport-time");
  const volumeToggle = document.getElementById("volume-toggle");
  const volumePanel = document.getElementById("volume-panel");

  const PITCH_MIN = 32.5;
  const PITCH_MAX = 69.5;

  let current = null;
  let pendingSeek = null;
  let drag = null;
  let switching = false;
  let scoreFrame = 0;
  let transportDrag = null;

  const escapeHtml = (text) => text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  const highlightScore = (text) => text.split("\n").map((line) => {
    const hash = line.indexOf("#");
    const code = hash >= 0 ? line.slice(0, hash) : line;
    const comment = hash >= 0 ? line.slice(hash) : "";
    const trimmed = code.trim();
    let html = "";

    if (trimmed) {
      const token = trimmed.split(/\s+/)[0];
      const at = code.indexOf(token);
      html += escapeHtml(code.slice(0, at));
      html += `<span class="score-directive">${escapeHtml(token)}</span>`;
      html += escapeHtml(code.slice(at + token.length));
    } else {
      html += escapeHtml(code);
    }

    if (comment) html += `<span class="score-comment">${escapeHtml(comment)}</span>`;
    return html;
  }).join("\n");

  const openScore = (el) => {
    const slug = el.dataset.slug;
    const raw = rawScores[slug] || "";
    scoreTitle.textContent = `score / ${el.dataset.title}`;
    scoreText.innerHTML = highlightScore(raw);
    scoreDownload.href = `scores/${slug}.lscore`;
    scoreDownload.setAttribute("download", `${slug}.lscore`);
    scoreText.scrollTop = 0;
    scoreText.scrollLeft = 0;
    if (!scoreDialog.open) scoreDialog.showModal();
  };

  const durationOf = (el) => Number(el.dataset.duration) || 0;
  const fmt = (seconds) => {
    const s = Math.max(0, seconds || 0);
    return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  };

  const canvasOf = (el) => el.querySelector(".wave");
  const buttonOf = (el) => el.querySelector(".toggle");
  const rollButtonOf = (el) => el.querySelector(".roll-toggle");
  const scoreButtonOf = (el) => el.querySelector(".score-open");

  const setVolume = (value, save) => {
    const v = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 1));
    audio.volume = v;
    document.dispatchEvent(new CustomEvent("lithic:volume", { detail: { volume: v } }));
    const percent = Math.round(v * 100);
    slider.value = String(percent);
    volumeValue.textContent = String(percent);
    if (save) {
      try { localStorage.setItem(volumeKey, String(v)); } catch (error) { /* file:// may refuse */ }
    }
  };

  const setPlaying = (el, on) => {
    el.classList.toggle("is-playing", on);
    const button = buttonOf(el);
    button.classList.toggle("playing", on);
    const label = `${on ? "pause" : "play"} ${el.dataset.title}`;
    button.setAttribute("aria-label", label);

    if (el === current) {
      transportToggle.classList.toggle("playing", on);
      transportToggle.setAttribute("aria-label", label);
    }
  };

  const paintTransport = (time, duration) => {
    if (duration <= 0) {
      transportFill.style.width = "0%";
      transportTrack.setAttribute("aria-valuemax", "0");
      transportTrack.setAttribute("aria-valuenow", "0");
      transportTrack.setAttribute("aria-valuetext", "no piece");
      transportTime.textContent = "--:-- / --:--";
      return;
    }

    const progress = Math.min(1, Math.max(0, time / duration));
    transportFill.style.width = `${progress * 100}%`;
    transportTrack.setAttribute("aria-valuemax", String(Math.round(duration)));
    transportTrack.setAttribute("aria-valuenow", String(Math.round(time)));
    transportTrack.setAttribute("aria-valuetext", `${fmt(time)} of ${fmt(duration)}`);
    transportTime.textContent = `${fmt(time)} / ${fmt(duration)}`;
  };

  const paint = (el, time, duration) => {
    if (el === current) paintTransport(time, duration);

    const canvas = canvasOf(el);
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width <= 0 || height <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    const pixelWidth = Math.round(width * dpr);
    const pixelHeight = Math.round(height * dpr);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }

    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const data = peaks[el.dataset.slug] || [];
    const count = data.length;
    if (count === 0) return;

    const mid = height / 2;
    const progress = duration > 0 ? Math.min(1, Math.max(0, time / duration)) : 0;
    const playedX = progress * width;
    const step = width / count;
    const barWidth = Math.max(0.6, step * 0.68);

    for (let i = 0; i < count; i += 1) {
      const amplitude = Math.max(0.5, (data[i] / 100) * mid * 0.88);
      const x = i * step;
      ctx.fillStyle = x < playedX ? colourAccent : colourWave;
      ctx.fillRect(x, mid - amplitude, barWidth, amplitude * 2);
    }

    if (progress > 0) {
      ctx.fillStyle = colourInk;
      ctx.fillRect(Math.min(width - 1, playedX), 0, 1, height);
    }

    el.querySelector(".clock").textContent = fmt(time);
    canvas.setAttribute("aria-valuenow", String(Math.round(time)));
    canvas.setAttribute("aria-valuetext", `${fmt(time)} of ${fmt(duration)}`);
  };

  const scoreCanvasOf = (el) => el.querySelector(".score");
  const drawerOf = (el) => el.querySelector(".drawer");
  const drawerOpen = (el) => {
    const drawer = drawerOf(el);
    return !!drawer && !drawer.hidden;
  };

  const valueAt = (points, time, fallback = 0) => {
    if (!points || points.length === 0) return fallback;
    let value = points[0][1];
    for (const [at, next] of points) {
      if (at > time) break;
      value = next;
    }
    return value;
  };

  const drawScore = (el, time) => {
    const canvas = scoreCanvasOf(el);
    const score = scores[el.dataset.slug];
    if (!canvas || !score) return;

    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width <= 0 || height <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    const pixelWidth = Math.round(width * dpr);
    const pixelHeight = Math.round(height * dpr);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }

    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const duration = durationOf(el);
    if (duration <= 0) return;

    const padLeft = 24;
    const padRight = 10;
    const padTop = 14;
    const padBottom = 18;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;
    if (plotW <= 0 || plotH <= 0) return;

    const xFor = (seconds) => padLeft
      + Math.min(1, Math.max(0, seconds / duration)) * plotW;
    const yFor = (midi) => padTop
      + (1 - Math.min(1, Math.max(0, (midi - PITCH_MIN) / (PITCH_MAX - PITCH_MIN)))) * plotH;

    const bar = score.bpm > 0 ? (4 * 60) / score.bpm : duration / 8;
    ctx.globalAlpha = 0.4;
    ctx.fillStyle = colourRule;
    for (let at = bar; at < duration; at += bar) {
      ctx.fillRect(Math.round(xFor(at)), padTop, 1, plotH);
    }
    ctx.globalAlpha = 1;

    ctx.font = '9px ui-monospace, "SF Mono", Menlo, Consolas, monospace';
    ctx.textBaseline = "middle";
    for (let midi = 36; midi <= 60; midi += 12) {
      const y = Math.round(yFor(midi));
      ctx.globalAlpha = 0.4;
      ctx.fillStyle = colourRule;
      ctx.fillRect(padLeft, y, plotW, 1);
      ctx.globalAlpha = 0.7;
      ctx.fillStyle = colourDim;
      ctx.fillText(`C${midi / 12 - 1}`, 2, y);
    }
    ctx.globalAlpha = 1;

    const densTop = 4;
    const densH = 4;
    for (let x = padLeft; x < padLeft + plotW; x += 1) {
      const at = ((x - padLeft) / plotW) * duration;
      const dens = valueAt(score.dens, at, 0);
      ctx.globalAlpha = 0.12 + (dens / 100) * 0.6;
      ctx.fillStyle = colourAccent;
      ctx.fillRect(x, densTop, 1, densH);
    }
    ctx.globalAlpha = 1;

    const gateY = height - 10;
    ctx.fillStyle = colourRule;
    ctx.fillRect(padLeft, gateY, plotW, 3);

    let gateFrom = 0;
    let gateOn = false;
    for (const [at, state] of score.gate || []) {
      if (gateOn) {
        ctx.fillStyle = colourAccent;
        ctx.fillRect(xFor(gateFrom), gateY, xFor(at) - xFor(gateFrom), 3);
      }
      gateFrom = at;
      gateOn = !!state;
    }
    if (gateOn) {
      ctx.fillStyle = colourAccent;
      ctx.fillRect(xFor(gateFrom), gateY, xFor(duration) - xFor(gateFrom), 3);
    }

    for (const [at, midi, velocity, hold] of score.notes) {
      if (at > duration) continue;
      const x = xFor(at);
      const y = yFor(midi);
      const w = Math.max(2, xFor(at + hold) - x);
      const h = 2 + velocity * 2;
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = at <= time ? colourAccent : colourWave;
      ctx.fillRect(x, y - h / 2, w, h);
    }
    ctx.globalAlpha = 1;

    const playX = Math.min(width - 1, xFor(time));
    ctx.fillStyle = colourInk;
    ctx.fillRect(playX, padTop, 1, plotH);
  };

  const scoreTick = () => {
    scoreFrame = 0;
    if (!current || audio.paused || !drawerOpen(current)) return;
    drawScore(current, audio.currentTime);
    scoreFrame = requestAnimationFrame(scoreTick);
  };

  const startScoreLoop = () => {
    if (current && drawerOpen(current) && !audio.paused && !scoreFrame) {
      scoreFrame = requestAnimationFrame(scoreTick);
    }
  };

  const stopScoreLoop = () => {
    if (scoreFrame) cancelAnimationFrame(scoreFrame);
    scoreFrame = 0;
  };

  const toggleDrawer = (el) => {
    const drawer = drawerOf(el);
    if (!drawer) return;

    const open = drawer.hidden;
    drawer.hidden = !open;
    el.classList.toggle("is-open", open);

    const button = rollButtonOf(el);
    button.setAttribute("aria-expanded", String(open));
    button.textContent = open ? "hide piano roll" : "view piano roll";

    if (open) {
      drawScore(el, current === el ? audio.currentTime : 0);
      if (current === el && !audio.paused) startScoreLoop();
    } else if (current === el) {
      stopScoreLoop();
    }
  };

  const ensureCurrent = (el) => {
    if (current === el) return false;
    if (current) {
      setPlaying(current, false);
      paint(current, 0, durationOf(current));
      if (drawerOpen(current)) drawScore(current, 0);
      current.classList.remove("is-current");
    }
    current = el;
    el.classList.add("is-current");
    pendingSeek = null;
    switching = true;

    const index = tracks.indexOf(el) + 1;
    transportTitle.textContent = `${String(index).padStart(2, "0")} ${el.dataset.title}`;
    transportTitle.classList.remove("is-empty");
    transportTrack.classList.remove("is-empty");
    transportToggle.disabled = false;
    transportToggle.classList.remove("playing");
    transportToggle.setAttribute("aria-label", `play ${el.dataset.title}`);

    audio.src = el.dataset.src;
    audio.load();
    paint(el, 0, durationOf(el));
    if (drawerOpen(el)) drawScore(el, 0);
    return true;
  };

  const start = async (el) => {
    ensureCurrent(el);
    try {
      await audio.play();
      switching = false;
      setPlaying(el, true);
      startScoreLoop();
    } catch (error) {
      switching = false;
      setPlaying(el, false);
    }
  };

  const toggle = (el) => {
    if (current === el && !audio.paused) {
      audio.pause();
      return;
    }
    start(el);
  };

  const seek = (el, fraction) => {
    const duration = durationOf(el);
    const time = Math.min(1, Math.max(0, fraction)) * duration;
    const switched = ensureCurrent(el);
    if (!switched && audio.readyState >= 1) {
      audio.currentTime = time;
    } else {
      pendingSeek = time;
    }
    paint(el, time, duration);
    if (drawerOpen(el)) drawScore(el, time);
  };

  const seekBy = (seconds, track = current) => {
    if (!track) return;
    const duration = durationOf(track);
    if (duration <= 0) return;
    // Before the metadata arrives the element still reports 0; step from the
    // pending position so repeated key presses accumulate.
    const base = track === current
      ? (audio.readyState >= 1 ? audio.currentTime : (pendingSeek !== null ? pendingSeek : 0))
      : 0;
    const time = Math.min(duration, Math.max(0, base + seconds));
    seek(track, time / duration);
  };

  const stepTrack = (direction) => {
    const index = current ? tracks.indexOf(current) : (direction > 0 ? -1 : 0);
    const next = tracks[(index + direction + tracks.length) % tracks.length];
    if (next) start(next);
  };

  const fractionAt = (el, clientX) => {
    const rect = canvasOf(el).getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  for (const el of tracks) {
    const button = buttonOf(el);
    const roll = rollButtonOf(el);
    const scoreButton = scoreButtonOf(el);
    const canvas = canvasOf(el);

    button.addEventListener("click", () => toggle(el));
    if (roll) roll.addEventListener("click", () => toggleDrawer(el));
    if (scoreButton) scoreButton.addEventListener("click", () => openScore(el));

    canvas.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      canvas.focus({ preventScroll: true });
      drag = { el, id: event.pointerId };
      try { canvas.setPointerCapture(event.pointerId); } catch (error) { /* drag still seeks in page */ }
      const fresh = current !== el;
      seek(el, fractionAt(el, event.clientX));
      if (fresh) start(el);
    });

    canvas.addEventListener("pointermove", (event) => {
      if (!drag || drag.el !== el || drag.id !== event.pointerId) return;
      seek(el, fractionAt(el, event.clientX));
    });

    const endDrag = (event) => {
      if (!drag || drag.el !== el || drag.id !== event.pointerId) return;
      drag = null;
    };
    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", endDrag);

    paint(el, 0, durationOf(el));
  }

  audio.addEventListener("loadedmetadata", () => {
    if (pendingSeek !== null) {
      audio.currentTime = pendingSeek;
      pendingSeek = null;
    }
  });

  audio.addEventListener("timeupdate", () => {
    if (!current) return;
    paint(current, audio.currentTime, durationOf(current));
    if (drawerOpen(current) && audio.paused) drawScore(current, audio.currentTime);
  });

  audio.addEventListener("play", () => {
    if (current) setPlaying(current, true);
    startScoreLoop();
  });

  audio.addEventListener("pause", () => {
    if (!switching && current) setPlaying(current, false);
    stopScoreLoop();
    if (drawerOpen(current)) drawScore(current, audio.currentTime);
  });

  audio.addEventListener("ended", () => {
    if (!current) return;
    setPlaying(current, false);
    audio.currentTime = 0;
    paint(current, 0, durationOf(current));
    stopScoreLoop();
    if (drawerOpen(current)) drawScore(current, 0);
  });

  audio.addEventListener("error", () => {
    if (current) setPlaying(current, false);
  });

  scoreClose.addEventListener("click", () => scoreDialog.close());
  scoreDialog.addEventListener("click", (event) => {
    if (event.target === scoreDialog) scoreDialog.close();
  });

  document.addEventListener("keydown", (event) => {
    if (scoreDialog.open) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target;
    if (target.closest("input, button, a, textarea, select, [contenteditable]")) return;

    // A focused waveform is the slider for its own row; elsewhere the keys
    // follow the current piece.
    const focusedTrack = target.classList && target.classList.contains("wave")
      ? target.closest(".track")
      : null;
    const onTransport = target.classList && target.classList.contains("transport-track");

    if (event.key === " ") {
      event.preventDefault();
      if (focusedTrack) toggle(focusedTrack);
      else if (current) toggle(current);
      else if (tracks[0]) start(tracks[0]);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      seekBy(5, focusedTrack || current);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      seekBy(-5, focusedTrack || current);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      stepTrack(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      stepTrack(-1);
    } else if (event.key === "Home" || event.key === "End") {
      const track = focusedTrack || (onTransport ? current : null);
      if (track) {
        event.preventDefault();
        seek(track, event.key === "Home" ? 0 : 1);
      }
    }
  });

  slider.addEventListener("input", () => {
    setVolume(Number(slider.value) / 100, true);
  });

  transportToggle.addEventListener("click", () => {
    if (current) toggle(current);
  });

  const transportFraction = (clientX) => {
    const rect = transportTrack.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  transportTrack.addEventListener("pointerdown", (event) => {
    if (!current) return;
    event.preventDefault();
    transportTrack.focus({ preventScroll: true });
    transportDrag = event.pointerId;
    try { transportTrack.setPointerCapture(event.pointerId); } catch (error) { /* drag still seeks */ }
    seek(current, transportFraction(event.clientX));
  });

  transportTrack.addEventListener("pointermove", (event) => {
    if (transportDrag !== event.pointerId || !current) return;
    seek(current, transportFraction(event.clientX));
  });

  const endTransportDrag = (event) => {
    if (transportDrag === event.pointerId) transportDrag = null;
  };
  transportTrack.addEventListener("pointerup", endTransportDrag);
  transportTrack.addEventListener("pointercancel", endTransportDrag);

  const setVolumeOpen = (open) => {
    volumeToggle.setAttribute("aria-expanded", String(open));
    volumePanel.classList.toggle("is-open", open);
  };

  volumeToggle.addEventListener("click", () => {
    setVolumeOpen(!volumePanel.classList.contains("is-open"));
  });

  document.addEventListener("pointerdown", (event) => {
    if (!volumePanel.classList.contains("is-open")) return;
    if (volumePanel.contains(event.target) || volumeToggle.contains(event.target)) return;
    setVolumeOpen(false);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") setVolumeOpen(false);
  });

  let stored = 1;
  try {
    const raw = localStorage.getItem(volumeKey);
    if (raw !== null) stored = Number(raw);
  } catch (error) { /* first visit or file:// */ }
  setVolume(stored, false);

  const observer = new ResizeObserver(() => {
    for (const el of tracks) {
      const time = current === el ? audio.currentTime : 0;
      paint(el, time, durationOf(el));
      if (drawerOpen(el)) drawScore(el, time);
    }
  });
  for (const el of tracks) {
    observer.observe(canvasOf(el));
    observer.observe(scoreCanvasOf(el));
  }

  // Brand mark: a square whose side is the height of the title block, so its
  // bottom lands on the last strap line. The box is taken out of flow first:
  // if it were a flex item, its own width would push the text narrower, wrap
  // it taller, and the mark would chase that growth. Measuring the titles at
  // their natural width means one pass settles it. Capped at 128 px because
  // on phones the block is tall, and align-self: flex-end pins the bottom.
  const markBox = document.querySelector(".mark-box");
  const titles = document.querySelector(".titles");
  const narrow = window.matchMedia("(max-width: 560px)");

  // Assign only on change: writing the same value from inside the observer
  // callback still counts as a mutation and loops.
  const setStyle = (el, prop, value) => {
    if (el.style[prop] !== value) el.style[prop] = value;
  };

  const fitMark = () => {
    if (!markBox || !titles) return;
    const block = document.querySelector(".title-block");
    if (narrow.matches) {
      /* Stacked layout: the mark is a 72px block above the titles, so the
         absolute geometry and the reserved padding both go away. */
      setStyle(markBox, "position", "");
      setStyle(markBox, "left", "");
      setStyle(markBox, "top", "");
      setStyle(markBox, "width", "72px");
      setStyle(markBox, "height", "72px");
      setStyle(markBox, "visibility", "visible");
      if (block) setStyle(block, "paddingLeft", "");
      return;
    }
    setStyle(markBox, "position", "absolute");
    setStyle(markBox, "left", "0");
    setStyle(markBox, "top", "0");
    const gap = block ? parseFloat(getComputedStyle(block).columnGap || "18") : 18;
    let side = 0;
    for (let i = 0; i < 8; i++) {  /* side -> padding -> wrap -> height -> side */
      if (block) setStyle(block, "paddingLeft", (side + gap) + "px");
      const next = Math.round(Math.min(titles.getBoundingClientRect().height, 128));
      if (next <= 0) return;
      if (next === side) break;
      side = next;
    }
    setStyle(markBox, "width", side + "px");
    setStyle(markBox, "height", side + "px");
    setStyle(markBox, "visibility", "visible");
  };

  // fitMark resizes the element the observer watches, so defer every fit to a
  // frame; with the change guards above it settles after one pass.
  let fitFrame = 0;
  const queueFit = () => {
    if (fitFrame) return;
    fitFrame = requestAnimationFrame(() => {
      fitFrame = 0;
      fitMark();
    });
  };

  fitMark();
  new ResizeObserver(queueFit).observe(titles);
  narrow.addEventListener("change", queueFit);
  if (document.fonts) document.fonts.ready.then(queueFit);
})();
