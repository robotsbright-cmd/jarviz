(() => {
"use strict";
const $ = (s) => document.querySelector(s);
const COLORS = { skills:"#c06ad8", tools:"#4aa3ff", worlds:"#f0983c", notes:"#58d08a", files:"#8a97a0" };
const state = { mode:"voice", st:"idle", level:0, voice:true, reflex:true, history:[], speaking:false, name:"Jarvis" };

/* ---------------------------------------------------------- status */
function setState(s){ state.st = s; document.body.dataset.state = s; $("#statetxt").textContent = s.toUpperCase(); }
async function loadStatus(){
  try{
    const r = await (await fetch("/api/status")).json();
    state.name = r.name;
    $("#modelpill").textContent = r.ollama ? "◆ " + r.model.toUpperCase() : "◆ OLLAMA OFFLINE";
    if(!r.ollama) say("Ollama isn't running. Start it with 'ollama serve', then refresh.", "e");
    else if(!r.models.length) say("No models installed. Run: ollama pull qwen3.5:9b", "e");
  }catch(e){ $("#modelpill").textContent = "◆ SERVER OFFLINE"; }
}

/* ---------------------------------------------------------- chat log */
function say(text, cls){ const p = document.createElement("p"); p.className = cls || "a"; p.textContent = text;
  $("#log").appendChild(p); $("#log").scrollTop = 1e9; return p; }

/* ---------------------------------------------------------- speech out */
const synth = window.speechSynthesis;
let voiceObj = null;
function pickVoice(){
  const vs = synth ? synth.getVoices() : [];
  voiceObj = vs.find(v => /en-GB.*(Male|Daniel|Arthur)/i.test(v.name+v.lang)) ||
             vs.find(v => /Daniel|Google UK English Male|Microsoft (Ryan|George)/i.test(v.name)) ||
             vs.find(v => /^en/i.test(v.lang)) || null;
}
if(synth){ pickVoice(); synth.onvoiceschanged = pickVoice; }
/* Echo-loop fix: the mic is OFF from the moment a sentence is queued until the whole queue has
   finished plus a short quiet period. (Before, "speaking" only became true when a sentence
   actually started, so the mic could slip back on between two sentences and hear Jarvis.) */
let speakQ = 0, speakGen = 0, micHoldUntil = 0;
const spokenLog = [];   // what Jarvis said recently, so its own echo can be recognised and dropped
function speak(text){
  if(!state.voice || !synth || !text.trim()) return;
  const u = new SpeechSynthesisUtterance(text), gen = speakGen;
  if(voiceObj) u.voice = voiceObj; u.rate = 1.03; u.pitch = 0.92;
  speakQ++; state.speaking = true; spokenLog.push({t:Date.now(), text});
  if(listening){ try{ rec.abort(); }catch(e){} }
  u.onstart = () => { if(gen === speakGen) setState("speaking"); };
  let ended = false;
  const fin = () => {
    if(ended || gen !== speakGen) return;        // already finished, or belongs to speech that was cancelled
    ended = true; clearTimeout(guard);
    speakQ = Math.max(0, speakQ - 1);
    if(speakQ === 0){ state.speaking = false; micHoldUntil = Date.now() + 900;
      if(state.st==="speaking") setState("idle"); resumeMic(); }
  };
  const guard = setTimeout(fin, 5000 + text.length*120);   // some browsers never fire onend; don't leave the mic off forever
  u.onend = u.onerror = fin;
  synth.speak(u);
}
function stopSpeaking(){ speakGen++; if(synth) synth.cancel(); speakQ = 0; state.speaking = false; micHoldUntil = Date.now() + 500; }
function isEcho(t){   // long phrase made almost entirely of words Jarvis just said = its own voice
  const now = Date.now(); while(spokenLog.length && now - spokenLog[0].t > 20000) spokenLog.shift();
  const words = s => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  const heard = words(t); if(spokenLog.length === 0 || heard.length < 6) return false;
  const said = new Set(words(spokenLog.map(x => x.text).join(" ")));
  return heard.filter(w => said.has(w)).length / heard.length >= 0.8;
}

/* ---------------------------------------------------------- ask */
let busy = false;
async function ask(text){
  text = text.trim(); if(!text || busy) return;
  stopSpeaking(); if(listening){ try{ rec.abort(); }catch(e){} } busy = true; setState("thinking");
  say(text, "u"); state.history.push({role:"user", content:text});
  const bubble = say("…", "a"); let full = "", spoken = 0;
  try{
    const res = await fetch("/api/chat", {method:"POST", headers:{"Content-Type":"application/json"},
      body: JSON.stringify({messages: state.history, reflex: state.reflex})});
    const rd = res.body.getReader(), dec = new TextDecoder(); let buf = "";
    while(true){
      const {value, done} = await rd.read(); if(done) break;
      buf += dec.decode(value, {stream:true});
      let i; while((i = buf.indexOf("\n")) >= 0){
        const line = buf.slice(0, i).trim(); buf = buf.slice(i+1); if(!line) continue;
        const d = JSON.parse(line);
        if(d.error){ bubble.className = "e"; bubble.textContent = d.error; setState("error"); busy = false; resumeMic(); return; }
        if(d.open){ const p = say("", "a"), a = document.createElement("a"); a.href = d.open; a.target = "_blank"; a.rel = "noopener";
          a.textContent = "↗ open " + d.label; a.style.color = "var(--cyan)"; p.appendChild(a); if(!d.noauto){ try{ window.open(d.open, "_blank", "noopener"); }catch(e){} } refreshGraph(); }
        if(d.t){ full += d.t;
          const clean = full.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trimStart();
          bubble.textContent = clean;
          // speak sentence by sentence as they arrive
          if(d.quiet){ spoken = clean.length; }   // file text being written: show it, don't read it aloud
          else { const m = clean.slice(spoken).match(/^[\s\S]*?[.!?](\s|$)/);
            if(m){ speak(m[0]); spoken += m[0].length; } }
          $("#log").scrollTop = 1e9; }
      }
    }
    const clean = full.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trim();
    if(clean.length > spoken) speak(clean.slice(spoken));
    state.history.push({role:"assistant", content:clean});
    if(!state.speaking) setState("idle");
    if(/remember|note/i.test(text)) refreshGraph();
  }catch(e){ bubble.className = "e"; bubble.textContent = "Connection lost: " + e.message; setState("error"); }
  busy = false; resumeMic();
}
$("#send").onclick = () => { ask($("#in").value); $("#in").value = ""; };
$("#in").addEventListener("keydown", e => { if(e.key === "Enter"){ ask($("#in").value); $("#in").value = ""; } });

/* ---------------------------------------------------------- speech in */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null, listening = false;
state.hands = false;
const FATAL = ["not-allowed","service-not-allowed","audio-capture","network"];
const micBtn = $("#mic");
function micUI(){ micBtn.classList.toggle("on", state.hands); micBtn.textContent = state.hands ? "LIVE" : "MIC"; }
function startListening(){
  if(!rec || !state.hands || listening || busy || state.speaking) return;
  const wait = micHoldUntil - Date.now();
  if(wait > 0){ setTimeout(startListening, wait + 60); return; }   // let the room go quiet after Jarvis speaks
  try{ rec.start(); listening = true; setState("listening"); }catch(e){}
}
// resume hands-free listening once Jarvis has finished thinking and speaking
function resumeMic(){ if(state.hands) setTimeout(startListening, 350); }
if(SR){
  rec = new SR(); rec.lang = "en-US"; rec.interimResults = true; rec.continuous = false;
  rec.onresult = (e) => { let t = ""; for(const r of e.results) t += r[0].transcript;
    if(state.speaking) return;                       // never take dictation from Jarvis's own voice
    $("#in").value = t;
    if(e.results[e.results.length-1].isFinal){ $("#in").value = "";
      if(isEcho(t)) return;                          // that was Jarvis's own voice coming back through the speakers
      ask(t); } };
  rec.onend = () => {
    listening = false; if(state.st==="listening") setState("idle");
    resumeMic();   // no-op unless hands-free is on and Jarvis is idle
  };
  rec.onerror = (e) => {
    listening = false; if(state.st==="listening") setState("idle");
    if(e.error === "no-speech" || e.error === "aborted") return;   // normal in hands-free: just listen again
    if(FATAL.includes(e.error)){ state.hands = false; micUI(); }
    const why = {
      "not-allowed": "Microphone blocked. Click the lock icon in the address bar, allow Microphone, then reload the page.",
      "service-not-allowed": "Microphone blocked by the browser. Allow it in site settings, then reload.",
      "audio-capture": "No microphone found. Plug one in or pick the right input in your system sound settings.",
      "network": "Speech recognition needs internet in this browser (Chrome/Edge send audio to their speech service). Check your connection, or just type."
    }[e.error];
    say("Mic error (" + e.error + "): " + (why || "unknown problem."), "e");
  };
}
// click MIC once = hands-free on; click again = off
micBtn.onclick = async () => {
  if(!rec){ say("Speech recognition isn't supported in this browser. Use Chrome or Edge (not Firefox or Brave).", "e"); return; }
  if(state.hands){ state.hands = false; micUI(); if(listening){ try{ rec.abort(); }catch(e){} } return; }
  try{ // ask for mic permission explicitly so the browser shows its prompt
    const s = await navigator.mediaDevices.getUserMedia({audio:true}); s.getTracks().forEach(t => t.stop());
  }catch(err){ say("Microphone permission denied or no mic found (" + err.name + "). Allow it in the address bar lock icon, then reload.", "e"); return; }
  state.hands = true; micUI(); stopSpeaking(); startListening();
  if(!micBtn.dataset.tip){ micBtn.dataset.tip = "1"; say("Hands-free is on. Headphones stop Jarvis from hearing itself.", "a"); }
};

/* ---------------------------------------------------------- toggles */
function toggle(id, cb){ const el = $(id); el.onclick = () => { const on = !el.classList.contains("on");
  el.classList.toggle("on", on); el.lastElementChild.textContent = on ? "on" : "off"; cb(on); }; }
toggle("#t-holo", on => document.body.classList.toggle("holo", on));
toggle("#t-voice", on => { state.voice = on; if(!on) stopSpeaking(); });
toggle("#t-reflex", on => state.reflex = on);
toggle("#t-eyes", async on => {
  document.body.classList.toggle("eyes", on);
  const v = $("#cam");
  if(on){ try{ v.srcObject = await navigator.mediaDevices.getUserMedia({video:true}); }
          catch(e){ say("Camera blocked or unavailable.", "e"); $("#t-eyes").click(); } }
  else if(v.srcObject){ v.srcObject.getTracks().forEach(t => t.stop()); v.srcObject = null; }
});
document.querySelectorAll(".pill.mode").forEach(p => p.onclick = () => setMode(p.dataset.mode));

/* ---------------------------------------------------------- orb */
const orb = $("#orb"), oc = orb.getContext("2d");
function fit(c){ const r = c.getBoundingClientRect(), d = devicePixelRatio || 1; c.width = r.width*d; c.height = r.height*d; return d; }
let od = fit(orb); addEventListener("resize", () => od = fit(orb));
const stCol = () => ({idle:"#3df2d0", thinking:"#f2b63d", speaking:"#3df2d0", listening:"#5aa8ff", error:"#ff5a5a"})[state.st];
let t0 = 0;

function drawRing(c, w, col, t){
  c.lineCap = "round"; c.translate(w/2, w/2); const R = w*0.46;
  const spin = state.st === "thinking" ? 3 : 1;
  for(let i = 0; i < 3; i++){
    c.save(); c.rotate(t*0.0004*spin*(i%2 ? -1 : 1)*(i+1)); c.strokeStyle = col; c.globalAlpha = .75 - i*.18; c.lineWidth = 2.2;
    c.setLineDash([R*0.12, R*0.05 + i*4]); c.beginPath(); c.arc(0, 0, R - i*14, 0, Math.PI*2); c.stroke(); c.restore();
  }
  c.setLineDash([]); c.strokeStyle = "#f2b63d"; c.lineWidth = 4; c.globalAlpha = .95;
  c.beginPath(); c.arc(0, 0, R*0.68, Math.PI*0.15, Math.PI*(0.15 + 0.9*(0.5 + 0.5*Math.sin(t*.0012)))); c.stroke();
  // reactive core
  const lv = state.level; c.globalAlpha = .9; c.strokeStyle = col; c.lineWidth = 2;
  c.beginPath(); c.arc(0, 0, R*0.38 + lv*10, 0, Math.PI*2); c.stroke();
  const g = c.createRadialGradient(0,0,0,0,0,R*0.36); g.addColorStop(0, col+"cc"); g.addColorStop(1, col+"10");
  c.fillStyle = g; c.globalAlpha = .7; c.beginPath(); c.arc(0,0,R*0.36 + lv*8,0,Math.PI*2); c.fill();
  c.globalAlpha = 1; c.fillStyle = "#eafffb"; c.font = `600 ${w*0.045}px ui-monospace,monospace`; c.textAlign = "center"; c.textBaseline = "middle";
  c.fillText("J.A.R.V.I.S.", 0, 0);
}
const V = [[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]];
const E = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
function drawCube(c, w, col, t){
  c.translate(w/2, w/2); c.strokeStyle = col; c.lineWidth = 2; const s = w*(0.2 + state.level*0.03), a = t*0.0006*(state.st==="thinking"?3:1), b = a*0.7;
  const P = V.map(([x,y,z]) => { let X = x*Math.cos(a) - z*Math.sin(a), Z = x*Math.sin(a) + z*Math.cos(a);
    let Y = y*Math.cos(b) - Z*Math.sin(b); Z = y*Math.sin(b) + Z*Math.cos(b); const f = 3/(3 + Z*0.5); return [X*s*f, Y*s*f]; });
  for(const k of [1, .55]){ c.globalAlpha = k; c.save(); c.scale(k===1?1:.55, k===1?1:.55);
    c.beginPath(); E.forEach(([i,j]) => { c.moveTo(...P[i]); c.lineTo(...P[j]); }); c.stroke(); c.restore(); }
  c.globalAlpha = 1; P.forEach(p => { c.beginPath(); c.arc(p[0], p[1], 3, 0, 7); c.fillStyle = col; c.fill(); });
}
function drawFace(c, w, col, t){
  c.translate(w/2, w/2); c.strokeStyle = col; c.fillStyle = col; c.lineWidth = 3;
  c.beginPath(); c.arc(0, 0, w*0.44, 0, 7); c.globalAlpha = .4; c.stroke(); c.globalAlpha = 1;
  const blink = (t % 4200) < 140 ? 0.12 : 1, ey = w*0.04*blink + 1;
  [-1, 1].forEach(sx => { c.beginPath(); c.ellipse(sx*w*0.15, -w*0.08, w*0.045, ey*(state.st==="thinking"?0.6:1.2), 0, 0, 7); c.fill(); });
  const open = state.speaking ? 4 + state.level*w*0.07 : (state.st==="thinking" ? 2 : 3);
  c.beginPath(); c.moveTo(-w*0.14, w*0.15); c.quadraticCurveTo(0, w*0.15 + open*2 + (state.speaking?0:6), w*0.14, w*0.15);
  if(state.speaking){ c.quadraticCurveTo(0, w*0.15 - open*1.2, -w*0.14, w*0.15); c.globalAlpha = .35; c.fill(); c.globalAlpha = 1; }
  c.stroke();
}
/* ---------------------------------------------------------- picture cores: Voice + Ring */
const CORE_FILES = { voice:"cores/voice.png", ring:"cores/ring.png" };
const cores = {};   // mode -> feathered offscreen canvas, once the picture has loaded
function loadCore(mode){
  const img = new Image();
  img.onload = () => {
    const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext("2d"); x.drawImage(img, 0, 0);
    // feather the edges so the rectangular picture melts into the HUD
    x.globalCompositeOperation = "destination-in"; x.translate(c.width/2, c.height/2); x.scale(c.width/c.height, 1);
    const R = c.height/2, g = x.createRadialGradient(0, 0, R*0.68, 0, 0, R);
    g.addColorStop(0, "rgba(0,0,0,1)"); g.addColorStop(1, "rgba(0,0,0,0)");
    x.fillStyle = g; x.fillRect(-R, -R, R*2, R*2);
    cores[mode] = c;
  };
  img.onerror = () => { say("Core picture " + CORE_FILES[mode] + " is missing, using the classic core.", "e"); if(state.mode === mode) setMode("classic"); };
  img.src = CORE_FILES[mode];
}
Object.keys(CORE_FILES).forEach(loadCore);
function drawPicture(c, w, h, col, t, key){
  const img = cores[key]; if(!img) return;
  const lv = state.level, st = state.st, voice = key === "voice";
  const pulse = 1 + 0.012*Math.sin(t*0.0016) + lv*(voice ? 0.07 : 0.045);
  const fit = Math.min(w/img.width, h/img.height);
  c.translate(w/2, h/2);
  // soft glow in the current state colour behind the picture
  const gr = c.createRadialGradient(0, 0, 0, 0, 0, Math.max(w, h)*0.45);
  gr.addColorStop(0, col + "55"); gr.addColorStop(1, col + "00");
  c.globalCompositeOperation = "lighter"; c.globalAlpha = 0.25 + lv*0.5; c.fillStyle = gr; c.fillRect(-w/2, -h/2, w, h);
  // the picture itself: brighter and bigger while Jarvis talks, flickers while it thinks
  c.globalAlpha = st === "idle" ? 0.82 : st === "thinking" ? 0.9 + 0.1*Math.sin(t*0.02) : 1;
  c.save(); c.scale(fit*pulse*(voice ? 1 + lv*0.04 : 1), fit*pulse); c.drawImage(img, -img.width/2, -img.height/2); c.restore();
  // a spinning dashed ring shows that Jarvis is listening or thinking
  if(st === "thinking" || st === "listening"){
    c.globalCompositeOperation = "source-over"; c.globalAlpha = 0.75; c.strokeStyle = col; c.lineWidth = 1.5*od;
    c.rotate(t*0.001*(st === "thinking" ? 3 : 1)); c.setLineDash([h*0.05, h*0.035]);
    c.beginPath(); c.arc(0, 0, h*0.42, 0, Math.PI*2); c.stroke();
  }
}
function setMode(m){
  state.mode = m; document.body.classList.toggle("imgcore", !!CORE_FILES[m]);
  document.querySelectorAll(".pill.mode").forEach(x => x.classList.toggle("on", x.dataset.mode === m));
  od = fit(orb);   // the box is wide for pictures and square for the drawn cores
  try{ localStorage.setItem("jarvis-core", m); }catch(e){}
}
function orbLoop(t){
  state.level += (((state.speaking ? 0.5 + 0.5*Math.abs(Math.sin(t*0.017)*Math.sin(t*0.005)) : state.st==="thinking" ? 0.25 : 0.08)) - state.level)*0.2;
  const w = orb.width, h = orb.height; oc.setTransform(1,0,0,1,0,0); oc.clearRect(0,0,w,h); oc.save();
  const col = stCol();
  if(CORE_FILES[state.mode]) drawPicture(oc, w, h, col, t, state.mode);
  else ({classic:drawRing, cube:drawCube, face:drawFace})[state.mode](oc, w, col, t);
  oc.restore();
  requestAnimationFrame(orbLoop);
}
requestAnimationFrame(orbLoop);
{ let saved = null; try{ saved = localStorage.getItem("jarvis-core"); }catch(e){}
  setMode(["voice","ring","classic","cube","face"].includes(saved) ? saved : "voice"); }

/* ---------------------------------------------------------- knowledge graph */
const gc = $("#graph"), g = gc.getContext("2d"); let gd = fit(gc), nodes = [], links = [], hover = null;
addEventListener("resize", () => gd = fit(gc));
async function refreshGraph(){
  try{
    const d = await (await fetch("/api/graph")).json();
    const old = new Map(nodes.map(n => [n.id, n]));
    nodes = d.nodes.map(n => { const o = old.get(n.id); const W = innerWidth, H = innerHeight;
      return Object.assign(n, o ? {x:o.x, y:o.y, vx:0, vy:0} : {x: W*0.25 + (Math.random()-.5)*300, y: H*0.4 + (Math.random()-.5)*300, vx:0, vy:0}); });
    links = d.links;
    $("#counts").innerHTML = ["skills","tools","worlds","notes","files"].map(k =>
      `<div><i style="background:${COLORS[k]}"></i>${k[0].toUpperCase()+k.slice(1)}<b>${d.counts[k]}</b></div>`).join("");
  }catch(e){}
}
function physics(){
  const W = innerWidth, H = innerHeight, cx = W*0.3, cy = H*0.42;
  for(let i = 0; i < nodes.length; i++){ const a = nodes[i];
    for(let j = i+1; j < nodes.length; j++){ const b = nodes[j]; let dx = a.x-b.x, dy = a.y-b.y, d2 = dx*dx+dy*dy+30;
      if(d2 > 40000) continue; const f = 900/d2, d = Math.sqrt(d2); dx = dx/d*f; dy = dy/d*f; a.vx += dx; a.vy += dy; b.vx -= dx; b.vy -= dy; }
    a.vx += (cx-a.x)*0.0008; a.vy += (cy-a.y)*0.0008; }
  for(const [i,j] of links){ const a = nodes[i], b = nodes[j]; if(!a||!b) continue;
    const dx = b.x-a.x, dy = b.y-a.y, d = Math.hypot(dx,dy)+.01, f = (d-(a.hub||b.hub?70:45))*0.012;
    a.vx += dx/d*f; a.vy += dy/d*f; b.vx -= dx/d*f; b.vy -= dy/d*f; }
  for(const n of nodes){ n.vx *= .82; n.vy *= .82; n.x += n.vx; n.y += n.vy; }
}
function graphLoop(){
  physics(); const d = gd; g.setTransform(d,0,0,d,0,0); g.clearRect(0,0,innerWidth,innerHeight);
  g.lineWidth = 0.6; g.strokeStyle = "rgba(61,242,208,.18)"; g.beginPath();
  for(const [i,j] of links){ const a = nodes[i], b = nodes[j]; if(a&&b){ g.moveTo(a.x,a.y); g.lineTo(b.x,b.y); } } g.stroke();
  for(const n of nodes){ const r = n.hub ? 7 : 4; g.fillStyle = COLORS[n.type] || "#fff"; g.globalAlpha = n===hover ? 1 : .85;
    g.beginPath(); g.arc(n.x, n.y, r, 0, 7); g.fill(); }
  g.globalAlpha = .8; g.font = "10px ui-monospace,monospace"; g.fillStyle = "#cffff5";
  for(const n of nodes){ if(n.hub || n===hover) g.fillText(n.label.slice(0,28), n.x+9, n.y+3); }
  requestAnimationFrame(graphLoop);
}
addEventListener("mousemove", e => { hover = null; for(const n of nodes){ if(Math.hypot(n.x-e.clientX, n.y-e.clientY) < 9){ hover = n; break; } } });
addEventListener("keydown", e => { if(e.key === "Escape") stopSpeaking(); });

loadStatus(); refreshGraph(); graphLoop(); setInterval(refreshGraph, 20000);
say("Systems online. Ask me anything, or say “remember …” to teach me something.");
})();