const socket = io();
let role = null, roomCode = null, groupId = null, state = null, clock = null, revealTimer = null;
let draftCatch = "", draftRound = null; // 學生輸入中／已提交的捕撈數字，畫面重繪時不要歸 0
let myEventChoice = null, myEventRound = null; // 自己組突發狀況的選擇（伺服器不廣播各組選擇值）
const FINAL_ANIMATION_MS = 14000;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* ---------- 背景音樂（只有老師端有音樂，學生端完全沒有） ----------
   Web Audio 合成，不需外部音檔。三種模式：
   calm  登入／等待／結算：原本的海浪聲 + 輕柔琶音（不變）
   battle 捕魚回合：快速鼓點 + 小調琶音，激昂有競爭感
   award 結束頒獎：大調號角式旋律，恭喜得獎的感覺 */
let audioCtx = null, masterGain = null, musicTimer = null, musicOn = false, noteStep = 0, noiseNodes = [];
let musicMode = "calm", oceanGainNode = null, musicPausedByEvent = false;
let eventBeepTimer = null, eventBeepDeadline = null, lastBeepSecond = null;
const MELODY = [261.63, 329.63, 392.0, 493.88, 440.0, 392.0, 329.63, 293.66,
                349.23, 440.0, 523.25, 440.0, 392.0, 329.63, 293.66, 246.94];
const CHORDS = [[130.81, 196.0, 246.94], [110.0, 164.81, 261.63],
                [87.31, 174.61, 220.0], [98.0, 196.0, 246.94]];
const BATTLE_BASS = [110, 110, 110, 130.81, 110, 110, 164.81, 146.83,
                     87.31, 87.31, 87.31, 110, 98, 98, 123.47, 146.83];
const BATTLE_ARP = [220, 261.63, 329.63, 261.63, 220, 261.63, 329.63, 440,
                    349.23, 329.63, 261.63, 220, 246.94, 293.66, 329.63, 392.0];
const AWARD_MELODY = [523.25, 659.25, 783.99, 1046.5, null, 783.99, 1046.5, null,
                      880, 1046.5, 1318.5, 1046.5, 783.99, 659.25, 783.99, null];
const AWARD_CHORDS = [[261.63, 329.63, 392.0], [349.23, 440.0, 523.25],
                      [392.0, 493.88, 587.33], [261.63, 329.63, 392.0]];
const MUSIC_TEMPO = { calm: 480, battle: 220, award: 420 };
const OCEAN_GAIN = { calm: 0.05, battle: 0.018, award: 0.012 };

function updateMusicBtn() {
  const b = $("musicBtn");
  if (!b) return;
  // 只有老師端（或登入畫面選了「老師建立房間」）才顯示音樂按鈕；學生端完全沒有
  const hostTabActive = document.querySelector('[data-tab="host"]')?.classList.contains("active");
  b.style.display = (role === "host" || (!role && hostTabActive)) ? "" : "none";
  b.textContent = musicOn ? "🔊 背景音樂：開" : "🔇 背景音樂：關";
}
function ensureAudio() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = 0.9;
    masterGain.connect(audioCtx.destination);
  }
  if (audioCtx.state === "suspended") audioCtx.resume();
  return audioCtx;
}
function playTone(freq, dur, vol, type = "sine") {
  const t = audioCtx.currentTime;
  const osc = audioCtx.createOscillator(), g = audioCtx.createGain();
  osc.type = type; osc.frequency.value = freq;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.08);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(masterGain);
  osc.start(t); osc.stop(t + dur + 0.1);
}
function playKick() {
  const t = audioCtx.currentTime;
  const osc = audioCtx.createOscillator(), g = audioCtx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(150, t);
  osc.frequency.exponentialRampToValueAtTime(48, t + 0.16);
  g.gain.setValueAtTime(0.22, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
  osc.connect(g).connect(masterGain);
  osc.start(t); osc.stop(t + 0.25);
}
function playHat(open = false) {
  const t = audioCtx.currentTime, dur = open ? 0.18 : 0.05;
  const len = Math.floor(audioCtx.sampleRate * dur);
  const buffer = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = audioCtx.createBufferSource(); src.buffer = buffer;
  const filter = audioCtx.createBiquadFilter(); filter.type = "highpass"; filter.frequency.value = 4500;
  const g = audioCtx.createGain(); g.gain.value = 0.022;
  src.connect(filter).connect(g).connect(masterGain);
  src.start(t);
}
function startOcean() {
  const len = audioCtx.sampleRate * 2;
  const buffer = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) { const white = Math.random() * 2 - 1; last = (last + 0.02 * white) / 1.02; data[i] = last * 3.2; }
  const src = audioCtx.createBufferSource(); src.buffer = buffer; src.loop = true;
  const filter = audioCtx.createBiquadFilter(); filter.type = "lowpass"; filter.frequency.value = 420;
  const g = audioCtx.createGain(); g.gain.value = OCEAN_GAIN[musicMode];
  oceanGainNode = g;
  const lfo = audioCtx.createOscillator(); lfo.frequency.value = 0.09;
  const lfoGain = audioCtx.createGain(); lfoGain.gain.value = 0.028;
  lfo.connect(lfoGain).connect(g.gain);
  src.connect(filter).connect(g).connect(masterGain);
  src.start(); lfo.start();
  noiseNodes = [src, lfo];
}
function scheduleStep() {
  if (musicMode === "battle") {
    const s = noteStep % 16;
    if (s % 4 === 0) playKick();
    if (s % 4 === 2) playHat(s === 14);
    playTone(BATTLE_BASS[s], 0.22, 0.13, "triangle");
    playTone(BATTLE_ARP[s], 0.24, 0.055, "sine");
    if (s % 8 === 0) playTone(BATTLE_BASS[s] * 2, 0.5, 0.05, "triangle");
  } else if (musicMode === "award") {
    const s = noteStep % 16;
    if (s % 4 === 0) {
      AWARD_CHORDS[(s / 4) % AWARD_CHORDS.length].forEach(f => playTone(f, 1.9, 0.045, "triangle"));
      playKick();
    }
    const note = AWARD_MELODY[s];
    if (note) { playTone(note, 0.65, 0.07, "triangle"); playTone(note * 2, 0.4, 0.018, "sine"); }
  } else {
    if (noteStep % 8 === 0) {
      CHORDS[(noteStep / 8) % CHORDS.length].forEach(f => playTone(f, 4.2, 0.035, "triangle"));
    }
    playTone(MELODY[noteStep % MELODY.length], 1.1, 0.055, "sine");
  }
  noteStep++;
}
function setMusicMode(mode) {
  if (musicMode === mode) return;
  musicMode = mode;
  noteStep = 0;
  if (oceanGainNode) oceanGainNode.gain.value = OCEAN_GAIN[mode];
  if (musicOn && !musicPausedByEvent) {
    clearInterval(musicTimer);
    scheduleStep();
    musicTimer = setInterval(scheduleStep, MUSIC_TEMPO[mode]);
  }
}
/* 突發狀況期間暫停老師音樂（保留 musicOn 設定），結束進入捕魚後再恢復 */
function pauseMusicForEvent() {
  if (!musicOn || musicPausedByEvent) return;
  clearInterval(musicTimer); musicTimer = null;
  noiseNodes.forEach(n => { try { n.stop(); } catch (e) {} });
  noiseNodes = []; oceanGainNode = null;
  musicPausedByEvent = true;
}
function resumeMusicAfterEvent() {
  if (!musicPausedByEvent) return;
  musicPausedByEvent = false;
  if (!musicOn) return;
  try {
    ensureAudio();
    startOcean();
    scheduleStep();
    musicTimer = setInterval(scheduleStep, MUSIC_TEMPO[musicMode]);
  } catch (e) { /* 裝置不支援時靜默略過 */ }
}
/* 老師端突發狀況倒數逼聲：每一秒一次，不受音樂開關影響；學生端不呼叫 */
function playEventBeep() {
  try {
    ensureAudio();
    const t = audioCtx.currentTime;
    const osc = audioCtx.createOscillator(), g = audioCtx.createGain();
    osc.type = "sine"; osc.frequency.value = 880;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.14, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    osc.connect(g).connect(masterGain);
    osc.start(t); osc.stop(t + 0.22);
  } catch (e) { /* 裝置不支援時靜默略過 */ }
}
function syncEventBeep() {
  const active = role === "host" && state && state.status === "emergency" && state.deadline;
  if (!active) {
    clearInterval(eventBeepTimer); eventBeepTimer = null;
    eventBeepDeadline = null; lastBeepSecond = null;
    return;
  }
  if (eventBeepDeadline !== state.deadline) { eventBeepDeadline = state.deadline; lastBeepSecond = null; }
  const tick = () => {
    if (role !== "host" || !state || state.status !== "emergency") return;
    const sec = timerText();
    if (sec > 0 && sec !== lastBeepSecond) { lastBeepSecond = sec; playEventBeep(); }
  };
  tick();
  if (!eventBeepTimer) eventBeepTimer = setInterval(tick, 200);
}
/* 依遊戲狀態切換老師端音樂：捕魚回合激昂、結束頒獎、其餘維持原本輕音樂；突發狀況暫停 */
function syncMusicWithState() {
  if (role !== "host") {
    if (musicOn) stopMusic();
    return;
  }
  if (!state) return setMusicMode("calm");
  if (state.status === "emergency") { pauseMusicForEvent(); return; }
  if (state.status === "playing") setMusicMode("battle");
  else if (state.status === "finished") setMusicMode("award");
  else setMusicMode("calm");
  resumeMusicAfterEvent();
}
function startMusic(manual = false) {
  if (musicOn) {
    if (manual) localStorage.setItem("fishMusic", "on");
    if (!musicPausedByEvent) updateMusicBtn();
    return;
  }
  try {
    ensureAudio();
    if (state && state.status === "emergency" && role === "host") {
      musicOn = true; musicPausedByEvent = true; // 突發狀況中先不播，結束後恢復
    } else {
      startOcean();
      scheduleStep();
      musicTimer = setInterval(scheduleStep, MUSIC_TEMPO[musicMode]);
      musicOn = true;
    }
    if (manual) localStorage.setItem("fishMusic", "on");
  } catch (e) { /* 裝置不支援時靜默略過 */ }
  updateMusicBtn();
}
function stopMusic(manual = false) {
  clearInterval(musicTimer); musicTimer = null;
  noiseNodes.forEach(n => { try { n.stop(); } catch (e) {} });
  noiseNodes = []; oceanGainNode = null;
  musicPausedByEvent = false;
  if (audioCtx) audioCtx.suspend();
  musicOn = false;
  if (manual) localStorage.setItem("fishMusic", "off");
  updateMusicBtn();
}
$("musicBtn").onclick = () => musicOn ? stopMusic(true) : startMusic(true);
// 老師端曾經開啟音樂時，點畫面自動恢復（瀏覽器規定要有使用者操作才能播聲音）；學生端永遠不播
document.addEventListener("pointerdown", () => {
  if (role === "player") return;
  const hostTabActive = document.querySelector('[data-tab="host"]')?.classList.contains("active");
  if (role === "host" || hostTabActive) { try { ensureAudio(); } catch (e) {} } // 解鎖老師端逼聲
  if (state && state.status === "emergency") return; // 突發狀況期間不啟動音樂
  if (!musicOn && localStorage.getItem("fishMusic") === "on" && (role === "host" || hostTabActive)) startMusic();
});
updateMusicBtn();

/* ---------- 畫面切換 ---------- */
document.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => {
  document.querySelectorAll("[data-tab]").forEach(x => x.classList.toggle("active", x === b));
  $("joinForm").hidden = b.dataset.tab !== "join";
  $("hostForm").hidden = b.dataset.tab !== "host";
  if (!role) {
    // 登入畫面：選老師才有原本的輕音樂，選學生就停掉
    if (b.dataset.tab === "host") {
      setMusicMode("calm");
      if (!musicOn && localStorage.getItem("fishMusic") === "on") startMusic();
    } else if (musicOn) stopMusic();
  }
  updateMusicBtn();
});
function err(t) { $("error").textContent = t || ""; }

$("createBtn").onclick = () => {
  // 只有老師端有音樂：建立房間時自動播放原本的輕音樂（除非老師之前手動關閉）
  setMusicMode("calm");
  if (localStorage.getItem("fishMusic") !== "off") startMusic();
  socket.emit("host:create", {}, res => {
    if (!res.ok) return err(res.error);
    role = "host"; roomCode = res.code; state = res.state;
    localStorage.setItem("fishHost", roomCode);
    updateMusicBtn();
    showRoom();
  });
};
$("joinBtn").onclick = () => {
  const code = $("roomCode").value.trim().toUpperCase(), group = +$("group").value, name = $("teamName").value.trim();
  if (!code || !group) return err("請輸入房間代碼並選擇組別");
  socket.emit("player:join", { code, group, name }, res => {
    if (!res.ok) return err(res.error);
    role = "player"; roomCode = code; groupId = group;
    localStorage.setItem("fishPlayer", JSON.stringify({ code, group }));
    state = res.state;
    stopMusic(); // 學生端完全沒有音樂
    updateMusicBtn();
    showRoom();
  });
};
socket.on("state", s => { if (roomCode && s.code === roomCode) { state = s; render(); } });
socket.on("connect", () => {
  const h = localStorage.getItem("fishHost");
  if (h && !role) socket.emit("host:resume", h, res => {
    if (res.ok) { role = "host"; roomCode = h; state = res.state; updateMusicBtn(); showRoom(); }
  });
  const p = JSON.parse(localStorage.getItem("fishPlayer") || "null");
  if (p && !role) socket.emit("player:rejoin", p, res => {
    if (res.ok) { role = "player"; roomCode = p.code; groupId = p.group; state = res.state; stopMusic(); updateMusicBtn(); showRoom(); }
  });
});
function showRoom() { $("home").hidden = true; $("room").hidden = false; render(); }

/* 點標題回到開頭，重新選擇老師或學生 */
function goHome({ confirmFirst = true, notifyServer = true } = {}) {
  const inRoom = !!role && !!roomCode;
  if (confirmFirst && inRoom && state?.status !== "finished" &&
      !confirm("回到開頭重新選擇老師或學生？\n目前的房間畫面將會離開。")) return;
  if (notifyServer && inRoom) socket.emit("session:leave", roomCode);
  localStorage.removeItem("fishHost");
  localStorage.removeItem("fishPlayer");
  role = null; roomCode = null; groupId = null; state = null;
  draftCatch = ""; draftRound = null;
  myEventChoice = null; myEventRound = null;
  syncEventBeep();
  setMusicMode("calm"); // 回到登入畫面，音樂回到原本的輕音樂
  resumeMusicAfterEvent();
  updateMusicBtn();
  clearInterval(clock); clearTimeout(revealTimer);
  $("room").hidden = true;
  $("room").innerHTML = "";
  $("home").hidden = false;
  err("");
  window.scrollTo({ top: 0, behavior: "smooth" });
}
$("brandTitle").onclick = () => goHome();
$("brandTitle").onkeydown = e => {
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); goHome(); }
};
socket.on("room:closed", code => {
  if (roomCode && code === roomCode) {
    goHome({ confirmFirst: false, notifyServer: false });
    err("老師已回到開頭，這個房間已關閉，請重新選擇老師或學生。");
  }
});

function pond(n) {
  const count = Math.max(1, Math.min(12, Math.ceil(n / 3)));
  return `<div class="fishpond">${Array.from({ length: count }, (_, i) =>
    `<span class="fish" style="top:${10 + (i * 37) % 118}px;animation-delay:${i * -0.9}s;animation-duration:${6 + i % 4}s">🐟</span>`).join("")}</div>`;
}
function timerText() { return state.deadline ? Math.max(0, Math.ceil((state.deadline - Date.now()) / 1000)) : 0; }

function render() {
  if (!state) return;
  syncMusicWithState();
  syncEventBeep();
  const r = $("room");
  if (role === "host") { r.innerHTML = hostView(); bindHost(); }
  else { r.innerHTML = playerView(); bindPlayer(); }
  clearInterval(clock); clearTimeout(revealTimer);
  if (state.status === "playing" || state.status === "emergency") {
    const total = state.status === "emergency" ? 15 : 30;
    clock = setInterval(() => {
      const t = $("timer"); if (t) t.textContent = timerText();
      const b = $("progress"); if (b) b.style.width = (timerText() / total * 100) + "%";
    }, 200);
  }
  if (state.status === "finished" && state.finalRevealAt) {
    const remaining = state.finalRevealAt - Date.now();
    if (remaining > 0) revealTimer = setTimeout(render, remaining + 30);
  }
}

function eventResultText(x) {
  if (x.type === "clean" || x.type === "skip") {
    const parts = [];
    if (x.cost > 0) parts.push(`扣 ${x.cost} 元`);
    if (x.loss > 0) parts.push(`損失 ${x.loss} 隻魚`);
    return parts.length ? parts.join("＋") : "沒有扣錢，也沒有損失魚";
  }
  return x.type === "fence" ? `已花費 ${x.cost} 元修築漁具` : `颱風損失 ${x.loss} 隻魚`;
}
function garbageSummary(z) {
  return `共有 ${z.contributors} 組出錢，清理${z.success ? '成功' : '失敗'}（至少需要 ${z.threshold} 組）`;
}
function hostEventResultBanner() {
  const z = state.eventResults;
  if (!z || z.round !== state.round || state.status !== "playing") return "";
  if (z.eventType === "garbage") {
    return `<div class="card wide event-result"><h2>大量垃圾清理結果</h2><p class="stat">${garbageSummary(z)}</p><div class="table-wrap"><table class="table"><tr><th>組別</th><th>選擇</th><th>結果</th></tr>${z.players.map(x => `<tr><td>${esc(x.name)}</td><td>${x.type === "clean" ? '花費 30 元一起清理垃圾' : '不出錢'}</td><td>${eventResultText(x)}</td></tr>`).join("")}</table></div></div>`;
  }
  return `<div class="card wide event-result"><h2>颱風突發狀況結果</h2><div class="table-wrap"><table class="table"><tr><th>組別</th><th>結果</th></tr>${z.players.map(x => `<tr><td>${esc(x.name)}</td><td>${eventResultText(x)}</td></tr>`).join("")}</table></div></div>`;
}
function hostView() {
  const p = state.players;
  const active = p.filter(x => x.joined);
  let content = `<div class="topline"><div><div class="muted">老師控制台 · 房間代碼</div><div class="code">${esc(state.code)}</div></div><div class="stat">${state.round}/9 回合</div></div>`;
  if (state.status === "lobby") content += `<div class="card"><h2>等待學生加入（已加入 ${active.length} / 6 組）</h2><div class="grid">${p.map(x => `<div class="card"><h3>${x.id} 組</h3><b>${esc(x.name)}</b><p class="${x.joined ? 'submitted' : 'waiting'}">${x.joined ? '● 已加入' : '○ 等待加入'}</p></div>`).join("")}</div><p class="muted">未滿六組也可以開始；未加入的組別不會參與遊戲。</p><button id="start" class="primary" ${active.length === 0 ? 'disabled' : ''}>${active.length === 0 ? '至少一組加入後才能開始' : `開始遊戲（${active.length} 組參加）`}</button></div>`;
  if (state.status === "emergency") {
    const garbage = state.eventType === "garbage";
    const heading = garbage
      ? `<h2 class="emergency-title">!!突發狀況，海面出現大量垃圾!!</h2><p class="emergency-subtitle">至少一半的組要一起清理，才能清理成功</p><p class="emergency-warning">清理失敗：全組扣 30 元＋損失 3 條魚</p><p class="muted">第 ${state.round} 天即將開始，各組正在選擇：花費 30 元一起清理垃圾，或不出錢。全部選完或倒數結束後開始捕魚。</p>`
      : `<h2 class="emergency-title">!!突發狀況，颱風來襲魚都被嚇跑了!!</h2><p class="muted">第 ${state.round} 天即將開始，各組正在選擇：花費 50 元修築漁具，或不必理會（隨機損失 2～6 隻魚，最少保留 2 隻）。全部選完或倒數結束後開始捕魚。</p>`;
    content += `<div class="card emergency">${heading}<div class="timer danger" id="timer">${timerText()}</div><div class="bar"><i id="progress" style="width:${timerText() / 15 * 100}%"></i></div><div class="table-wrap"><table class="table"><tr><th>組別</th><th>選擇狀態</th></tr>${active.map(x => `<tr><td>${esc(x.name)}</td><td class="${x.eventChosen ? 'submitted' : 'waiting'}">${x.eventChosen ? '已選擇' : '尚未選擇'}</td></tr>`).join("")}</table></div></div>`;
  }
  if (state.status === "playing") content += hostEventResultBanner() + `<div class="grid"><div class="card"><div class="muted">當前回合</div><div class="stat">DAY ${state.round} / 09</div></div><div class="card"><div class="muted">倒數時間</div><div class="timer" id="timer">${timerText()}</div><div class="bar"><i id="progress" style="width:${timerText() / 30 * 100}%"></i></div></div><div class="card"><div class="muted">已提交</div><div class="stat">${active.filter(x => x.submitted).length} / ${active.length}</div></div><div class="card wide"><h2>參賽組別漁場即時狀態</h2><div class="table-wrap"><table class="table"><tr><th>組別</th><th>魚群</th><th>累積金幣</th><th>提交</th></tr>${active.map(x => `<tr><td>${esc(x.name)}</td><td>${x.fish}</td><td>${x.gold}</td><td class="${x.submitted ? 'submitted' : 'waiting'}">${x.submitted ? '已鎖定' : '決策中'}</td></tr>`).join("")}</table></div></div></div>`;
  if (state.status === "result") content += resultView(true);
  if (state.status === "finished") content += finalView(true);
  return content;
}

/* 每回合結算：老師看參賽組別完整結算表（不顯示分數）；學生只看自己組的捕撈、收入、剩餘魚群、累積金幣。
   到最後總結算（finalView）才公布分數，學生與老師同步看完整排名表。 */
function resultView(isHost) {
  const z = state.roundResults;
  if (!isHost) {
    const me = z.players.find(x => x.id === groupId) || z.players[groupId - 1];
    return `<div class="result"><h2>DAY ${z.round} 結算 — ${esc(me.name)}</h2>
    <div class="own-result">
      <div><div class="muted">捕撈</div><div class="stat">${me.catch} 隻</div></div>
      <div><div class="muted">收入</div><div class="stat">+${me.income} 金幣</div></div>
      <div><div class="muted">剩餘魚群</div><div class="stat">${me.fish} 隻</div></div>
      <div><div class="muted">累積金幣</div><div class="stat">${me.gold}</div></div>
    </div>
    <p class="muted">等待老師${z.round === 9 ? '公布最終排名' : '進入下一回合'}……</p>
    </div>`;
  }
  return `<div class="result"><h2>DAY ${z.round} 市場結算</h2>
  <div class="grid"><div><div class="muted">全村捕撈總量</div><div class="stat">${z.totalCatch} 隻</div></div>
  <div><div class="muted">今日魚價</div><div class="stat">${z.price} 金幣／隻</div></div></div>
  <div class="table-wrap"><table class="table"><tr><th>組別</th><th>捕撈</th><th>收入</th><th>剩餘魚群</th><th>累積金幣</th></tr>
  ${z.players.map(x => `<tr><td>${esc(x.name)}</td><td>${x.catch}</td><td>+${x.income}</td><td>${x.fish}</td><td>${x.gold}</td></tr>`).join("")}
  </table></div>
  ${isHost
    ? `<button id="next" class="primary">${z.round === 9 ? '公布最終排名' : '進入下一天'}</button>`
    : `<p class="muted">等待老師${z.round === 9 ? '公布最終排名' : '進入下一回合'}……</p>`}
  </div>`;
}

/* 最終結算：所有螢幕同步播放排名動畫（依伺服器時間對齊），結束後自動換成分數表 */
function finalView(isHost) {
  const a = state.players.filter(x => x.joined).map(x => ({ ...x, score: x.gold + x.fish * 12 })).sort((x, y) => y.score - x.score);
  const remaining = state.finalRevealAt ? state.finalRevealAt - Date.now() : 0;
  if (remaining > 0) {
    const elapsed = Math.max(0, FINAL_ANIMATION_MS - remaining);
    return `<div class="crawl"><div class="crawlinner" style="animation-duration:${FINAL_ANIMATION_MS}ms;animation-delay:${-elapsed}ms">
      <h1>漁村經營結果</h1><p>九日經營結束，市場歸於平靜……</p>
      ${a.map((x, i) => `<div class="rank">第 ${i + 1} 名｜${esc(x.name)}<br>總分 ${x.score}</div>`).join("")}
    </div></div>
    ${isHost
      ? `<button id="skipFinal" class="primary">跳過動畫，直接看分數表（所有螢幕同步）</button>`
      : `<p class="muted" style="text-align:center">結算動畫播放中，結束後將顯示各組分數表……</p>`}`;
  }
  return `<div class="card wide"><h2>🏆 最終分數表</h2>
  <div class="table-wrap"><table class="table final-table"><tr><th>名次</th><th>組別</th><th>總分</th><th>累積金幣</th><th>剩餘魚群</th><th>永續分數</th></tr>
  ${a.map((x, i) => `<tr class="${!isHost && x.id === groupId ? 'own' : ''}"><td>${i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : i + 1}</td><td>${esc(x.name)}</td><td><b>${x.score}</b></td><td>${x.gold}</td><td>${x.fish}</td><td>${x.fish * 12}</td></tr>`).join("")}
  </table></div>
  <button id="homeBtn" class="primary">返回首頁</button></div>`;
}

function playerView() {
  const p = state.players[groupId - 1];
  if (state.status === "finished") return finalView(false);
  let body = `<div class="topline"><div><div class="muted">漁場經營者</div><h2>${esc(p.name)}</h2></div><div class="stat">第 ${state.round} / 9 天</div></div>
  <div class="grid"><div class="card player-card wide">${pond(p.fish)}
  <div class="grid"><div><div class="muted">目前魚群</div><div class="stat">${p.fish} 隻</div></div>
  <div><div class="muted">累積金幣</div><div class="stat">${p.gold}</div></div></div></div>`;
  if (state.status === "lobby") body += `<div class="card wide"><h2>等待老師開始遊戲</h2><p>房間：${esc(state.code)} · ${esc(p.name)}</p></div>`;
  if (state.status === "emergency") {
    const chosen = !!p.eventChosen;
    const mine = myEventRound === state.round ? myEventChoice : null;
    const garbage = state.eventType === "garbage";
    const labels = { fence: "修築漁具", ignore: "不必理會", clean: "一起清理垃圾", skip: "不出錢" };
    const heading = garbage
      ? `<h2 class="emergency-title">!!突發狀況，海面出現大量垃圾!!</h2><p class="emergency-subtitle">至少一半的組要一起清理，才能清理成功</p><p class="emergency-warning">清理失敗：全組扣 30 元＋損失 3 條魚</p>`
      : `<h2 class="emergency-title">!!突發狀況，颱風來襲魚都被嚇跑了!!</h2>`;
    const options = garbage
      ? `<button id="eventOption1" data-choice="clean" class="event-option" ${chosen || p.gold < 30 ? 'disabled' : ''}>1. 花費 30 元一起清理垃圾${p.gold < 30 ? '（金幣不足 30 元）' : ''}</button>
      <button id="eventOption2" data-choice="skip" class="event-option" ${chosen ? 'disabled' : ''}>2. 不出錢</button>`
      : `<button id="eventOption1" data-choice="fence" class="event-option" ${chosen || p.gold < 50 ? 'disabled' : ''}>1. 花費 50 元修築漁具${p.gold < 50 ? '（金幣不足 50 元）' : ''}</button>
      <button id="eventOption2" data-choice="ignore" class="event-option" ${chosen ? 'disabled' : ''}>2. 不必理會(隨機損失2~6條魚)</button>`;
    body += `<div class="card wide emergency">${heading}
    <div class="grid"><div><div class="muted">目前金幣</div><div class="stat">${p.gold}</div></div>
    <div><div class="muted">目前魚數量</div><div class="stat">${p.fish} 隻</div></div></div>
    <div class="timer danger" id="timer">${timerText()}</div><div class="bar"><i id="progress" style="width:${timerText() / 15 * 100}%"></i></div>
    <div class="event-options">${options}</div>
    <p class="muted">${chosen ? `已鎖定選擇${labels[mine] ? '：' + labels[mine] : ''}，等待其他組或倒數結束。選擇後不可更改。` : garbage ? '請在倒數結束前選擇；逾時未選擇將自動視為不出錢。選擇後不可更改。' : '請在倒數結束前選擇；逾時未選擇將自動視為不必理會。選擇後不可更改。'}</p></div>`;
  }
  if (state.status === "playing") {
    const z = state.eventResults;
    const mine = z && z.round === state.round ? z.players.find(x => x.id === groupId) : null;
    if (mine && z.eventType === "garbage") body += `<div class="card wide event-result"><h2>大量垃圾清理結果</h2><p class="stat">${garbageSummary(z)}</p><p class="stat">你這組：${eventResultText(mine)}</p></div>`;
    else if (mine) body += `<div class="card wide event-result"><h2>颱風突發狀況結果</h2><p class="stat">${eventResultText(mine)}</p></div>`;
    if (draftRound !== state.round) { draftRound = state.round; draftCatch = ""; }
    const shownAmount = p.submitted ? p.catch : draftCatch;
    body += `<div class="card"><div class="muted">捕撈決策倒數</div><div class="timer" id="timer">${timerText()}</div><div class="bar"><i id="progress" style="width:${timerText() / 30 * 100}%"></i></div><p class="muted">市場價格將在所有參賽組提交後公布</p><label>今天要捕撈幾隻？（0～${p.fish}）</label><div class="catchrow"><input id="amount" type="number" min="0" max="${p.fish}" value="${shownAmount}" placeholder="0" ${p.submitted ? 'disabled' : ''}><span>隻</span></div><button id="submit" class="primary" ${p.submitted ? 'disabled' : ''}>${p.submitted ? `已鎖定提交：捕撈 ${p.catch} 隻` : '確認捕撈數量'}</button><p class="muted">${p.submitted ? `已提交捕撈 ${p.catch} 隻，等待其他組。提交後不可修改。` : '未提交且時間到，系統將自動視為捕撈 0 隻。'}</p></div>`;
  }
  if (state.status === "result") body += `<div class="wide">${resultView(false)}</div>`;
  body += `</div>`;
  return body;
}

function bindFinal() {
  const skip = $("skipFinal");
  if (skip) skip.onclick = () => socket.emit("host:skip-final", roomCode, res => { if (!res.ok) alert(res.error); });
  const home = $("homeBtn");
  if (home) home.onclick = () => goHome({ confirmFirst: false });
}
function bindHost() {
  const ensureMusic = () => { if (localStorage.getItem("fishMusic") !== "off") startMusic(); };
  const s = $("start");
  if (s) s.onclick = () => { ensureMusic(); socket.emit("host:start", roomCode, res => { if (!res.ok) alert(res.error); }); };
  const n = $("next");
  if (n) n.onclick = () => { try { ensureAudio(); } catch (e) {} ensureMusic(); socket.emit("host:next", roomCode, res => { if (!res.ok) alert(res.error); }); };
  bindFinal();
}
function bindPlayer() {
  const chooseEvent = choice => {
    ["eventOption1", "eventOption2"].forEach(id => { const b = $(id); if (b) b.disabled = true; });
    myEventChoice = choice; myEventRound = state.round;
    socket.emit("player:event-choice", choice, res => {
      if (!res.ok) { myEventChoice = null; myEventRound = null; alert(res.error); render(); }
    });
  };
  ["eventOption1", "eventOption2"].forEach(id => {
    const b = $(id);
    if (b) b.onclick = () => chooseEvent(b.dataset.choice);
  });
  const input = $("amount");
  if (input) input.oninput = () => { draftCatch = input.value; draftRound = state.round; };
  const b = $("submit");
  if (b) b.onclick = () => {
    const p = state.players[groupId - 1], v = Number($("amount").value);
    draftCatch = String(v); draftRound = state.round;
    if (!Number.isInteger(v) || v < 0 || v > p.fish) return alert(`請輸入 0 至 ${p.fish} 的整數`);
    b.disabled = true;
    socket.emit("player:submit", v, res => { if (!res.ok) { alert(res.error); render(); } });
  };
  bindFinal();
}
