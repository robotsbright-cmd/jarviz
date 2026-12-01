
(() => {
"use strict";
const $ = (s) => document.querySelector(s);
const COLORS = { skills:"#c06ad8", tools:"#4aa3ff", worlds:"#f0983c", notes:"#58d08a", files:"#8a97a0" };
const state = { mode:"classic", st:"idle", level:0, voice:true, reflex:true, hands:false, history:[], speaking:false, name:"Jarvis" };

/* ---------------------------------------------------------- status */
function setState(s){ state.st = s; document.body.dataset.state = s; $("#statetxt").textContent = s.toUpperCase(); }
async function loadStatus(){
  try{
    const r = await (await fetch("/api/status")).json();
    state.name = r.name || "Jarvis";
    $("#modelpill").textContent = r.ollama ? "◆ " + String(r.model || "").toUpperCase() : "◆ OLLAMA OFFLINE";
    if(!r.ollama) say("Ollama isn't running. Start it with 'ollama serve', then refresh.", "e");
    else if(!r.models || !r.models.length) say("No models installed. Run: ollama pull qwen3.5:0.8b", "e");
  }catch(e){ $("#modelpill").textContent = "◆ SERVER OFFLINE"; }
}

/* ---------------------------------------------------------- chat log */

const origSay = say;
say = function(text, cls){
  const el = origSay(text, cls);
  if(typeof text === "string" && text.startsWith("I wrote an email to ")){
    openFloatingWindow("EMAIL DRAFT", text);
  }
  return el;
};

function say(text, cls){
  const p = document.createElement("p");
  p.className = cls || "a";
  p.textContent = text;
  $("#log").appendChild(p);
  $("#log").scrollTop = 1e9;
  return p;
}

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

let speakQ = 0, speakGen = 0, micHoldUntil = 0;
const spokenLog = [];
let micLocked = false;

function forceStopMic(){
  micLocked = true;
  listening = false;
  if(rec){ try{ rec.abort(); }catch(e){} }
  if(state.st === "listening") setState("idle");
}

function unlockMicAfterDelay(ms = 2500){
  micHoldUntil = Math.max(micHoldUntil, Date.now() + ms);
  setTimeout(() => {
    if(!state.speaking && Date.now() >= micHoldUntil){
      micLocked = false;
      if(state.hands) resumeMic();
    }
  }, ms + 60);
}

function speak(text){
  if(!state.voice || !synth || !text.trim()) return;
  forceStopMic();
  micHoldUntil = Date.now() + 2500;
  const u = new SpeechSynthesisUtterance(text), gen = speakGen;
  if(voiceObj) u.voice = voiceObj;
  u.rate = 1.03; u.pitch = 0.92;
  speakQ++; state.speaking = true;
  spokenLog.push({t:Date.now(), text});
  u.onstart = () => { if(gen === speakGen) setState("speaking"); };
  let ended = false;
  const fin = () => {
    if(ended || gen !== speakGen) return;
    ended = true; clearTimeout(guard);
    speakQ = Math.max(0, speakQ - 1);
    if(speakQ === 0){
      state.speaking = false;
      unlockMicAfterDelay(2500);
      if(state.st === "speaking") setState("idle");
    }
  };
  const guard = setTimeout(fin, 5000 + text.length * 120);
  u.onend = u.onerror = fin;
  synth.speak(u);
}
function stopSpeaking(){
  speakGen++;
  if(synth) synth.cancel();
  speakQ = 0;
  state.speaking = false;
  micHoldUntil = Date.now() + 500;
}
function isEcho(t){
  if(state.speaking || Date.now() < micHoldUntil) return true;
  const now = Date.now();
  while(spokenLog.length && now - spokenLog[0].t > 12000) spokenLog.shift();
  const normText = s => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  const heardNorm = normText(t);
  if(!heardNorm || spokenLog.length === 0) return false;
  const saidNorm = normText(spokenLog.map(x => x.text).join(" "));
  if(heardNorm.length >= 8 && saidNorm.includes(heardNorm)) return true;
  const heard = heardNorm.split(" ");
  if(heard.length < 3) return false;
  const said = new Set(saidNorm.split(" "));
  const overlap = heard.filter(w => said.has(w)).length / heard.length;
  return overlap >= 0.75;
}

/* ---------------------------------------------------------- ask */
let busy = false;
async function ask(text){
  text = (text || "").trim();
  if(!text || busy) return;
  stopSpeaking();
  if(listening){ try{ rec.abort(); }catch(e){} }
  busy = true; setState("thinking");
  say(text, "u");
  state.history.push({role:"user", content:text});
  const bubble = say("…", "a");
  let full = "", spoken = 0;
  try{
    const res = await fetch("/api/chat", {
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body: JSON.stringify({messages: state.history, reflex: state.reflex})
    });
    const rd = res.body.getReader(), dec = new TextDecoder();
    let buf = "";
    while(true){
      const {value, done} = await rd.read();
      if(done) break;
      buf += dec.decode(value, {stream:true});
      let i;
      while((i = buf.indexOf("\n")) >= 0){
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if(!line) continue;
        const d = JSON.parse(line);
        if(d.error){
          bubble.className = "e";
          bubble.textContent = d.error;
          setState("error");
          busy = false;
          resumeMic();
          return;
        }
        if(d.scene3d){ scene3dData = d.scene3d; }
        if(d.task3d && d.scene3d){ scene3dData = d.scene3d; }
        if(d.open){
          fetch(d.open).then(r => r.text()).then(txt => openFloatingWindow(d.label || "FILE", txt.slice(0, 3000))).catch(() => openFloatingWindow(d.label || "FILE", "Opened file: " + d.label));
          const p = say("", "a"), a = document.createElement("a");
          a.href = d.open; a.target = "_blank"; a.rel = "noopener";
          a.textContent = "↗ open " + d.label; a.style.color = "var(--cyan)";
          p.appendChild(a);
          if(!d.noauto){ try{ window.open(d.open, "_blank", "noopener"); }catch(e){} }
          refreshGraph();
        }
        if(d.t){
          full += d.t;
          const clean = full.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trimStart();
          bubble.textContent = clean;
          if(d.quiet){ spoken = clean.length; }
          else {
            const m = clean.slice(spoken).match(/^[\s\S]*?[.!?](\s|$)/);
            if(m){ speak(m[0]); spoken += m[0].length; }
          }
          $("#log").scrollTop = 1e9;
        }
      }
    }
    const clean = full.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trim();
    if(clean.length > spoken) speak(clean.slice(spoken));
    state.history.push({role:"assistant", content:clean});
    if(!state.speaking) setState("idle");
    if(/remember|note/i.test(text)) refreshGraph();
  }catch(e){
    bubble.className = "e";
    bubble.textContent = "Connection lost: " + e.message;
    setState("error");
  }
  busy = false;
  resumeMic();
}
$("#send").onclick = () => { ask($("#in").value); $("#in").value = ""; };
$("#in").addEventListener("keydown", e => { if(e.key === "Enter"){ ask($("#in").value); $("#in").value = ""; } });

/* ---------------------------------------------------------- speech in */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null, listening = false;
const FATAL = ["not-allowed","service-not-allowed","audio-capture","network"];
const micBtn = $("#mic");
function micUI(){ micBtn.classList.toggle("on", state.hands); micBtn.textContent = state.hands ? "LIVE" : "MIC"; }
function startListening(){
  if(!rec || !state.hands || micLocked || listening || busy) return;
  if(state.speaking){ setTimeout(startListening, 250); return; }
  const wait = micHoldUntil - Date.now();
  if(wait > 0){ setTimeout(startListening, wait + 80); return; }
  try{
    rec.start();
    listening = true;
    if(!state.speaking) setState("listening");
  }catch(e){
    listening = false;
    if(state.hands) setTimeout(startListening, 500);
  }
}
function resumeMic(){ if(state.hands) setTimeout(startListening, 350); }
if(SR){
  rec = new SR();
  rec.lang = "en-US"; rec.interimResults = true; rec.continuous = false;
  rec.onresult = (e) => {
    if(state.speaking || micLocked || busy || Date.now() < micHoldUntil){
      $("#in").value = "";
      return;
    }
    let t = "";
    for(const r of e.results) t += r[0].transcript;
    t = t.trim();
    if(!t) return;
    $("#in").value = t;
    if(e.results[e.results.length-1].isFinal){
      $("#in").value = "";
      const lastH = state.history.filter(m => m.role === "user").slice(-1)[0];
      if(lastH && lastH.content.trim().toLowerCase() === t.toLowerCase()) return;
      if(isEcho(t)) return;
      ask(t);
    }
  };
  rec.onend = () => {
    listening = false;
    if(state.st === "listening") setState("idle");
    resumeMic();
  };
  rec.onerror = (e) => {
    listening = false;
    if(state.st === "listening") setState("idle");
    if(e.error === "no-speech" || e.error === "aborted") return;
    if(FATAL.includes(e.error)){ state.hands = false; micUI(); }
    const why = {
      "not-allowed": "Microphone blocked. Click the lock icon in the address bar, allow Microphone, then reload the page.",
      "service-not-allowed": "Microphone blocked by the browser. Allow it in site settings, then reload.",
      "audio-capture": "No microphone found. Plug one in or pick the right input in your system sound settings.",
      "network": "Speech recognition needs internet in this browser. Check your connection, or just type."
    }[e.error];
    say("Mic error (" + e.error + "): " + (why || "unknown problem."), "e");
  };
}
micBtn.onclick = async () => {
  if(!rec){ say("Speech recognition isn't supported in this browser. Use Chrome or Edge.", "e"); return; }
  if(state.hands){ state.hands = false; micUI(); if(listening){ try{ rec.abort(); }catch(e){} } return; }
  try{
    const s = await navigator.mediaDevices.getUserMedia({audio:true});
    s.getTracks().forEach(t => t.stop());
  }catch(err){
    say("Microphone permission denied or no mic found (" + err.name + "). Allow it in the address bar lock icon, then reload.", "e");
    return;
  }
  state.hands = true; micUI(); stopSpeaking(); startListening();
  if(!micBtn.dataset.tip){ micBtn.dataset.tip = "1"; say("Hands-free is on. Headphones stop Jarvis from hearing itself.", "a"); }
};

/* ---------------------------------------------------------- toggles */
function toggle(id, cb){
  const el = $(id);
  if(!el) return;
  el.onclick = () => {
    const on = !el.classList.contains("on");
    el.classList.toggle("on", on);
    el.lastElementChild.textContent = on ? "on" : "off";
    cb(on);
  };
}
toggle("#t-holo", on => document.body.classList.toggle("holo", on));
toggle("#t-voice", on => { state.voice = on; if(!on) stopSpeaking(); });
toggle("#t-reflex", on => state.reflex = on);
document.querySelectorAll(".pill.mode").forEach(p => p.onclick = () => setMode(p.dataset.mode));

/* ---------------------------------------------------------- 3D core & orb */
const orb = $("#orb");
if(!orb) throw new Error("JARVIS core canvas #orb was not found.");
const oc = orb.getContext("2d");
function fit(c){ const r = c.getBoundingClientRect(), d = devicePixelRatio || 1; c.width = Math.max(1, r.width*d); c.height = Math.max(1, r.height*d); return d; }
let od = fit(orb);
addEventListener("resize", () => od = fit(orb));
const stCol = () => ({idle:"#3df2d0", thinking:"#f2b63d", speaking:"#3df2d0", listening:"#5aa8ff", error:"#ff5a5a"})[state.st];

const V = [[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]];
const E = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
const F = [[0,1,2,3],[4,5,6,7],[0,1,5,4],[2,3,7,6],[1,2,6,5],[0,3,7,4]];

const TAU = Math.PI * 2;
const globeDots = Array.from({length:170}, (_,i) => {
  const y = 1 - 2*(i+0.5)/170, r = Math.sqrt(1-y*y), a = i*2.399963;
  return [Math.cos(a)*r, y, Math.sin(a)*r];
});
function projectCore(x,y,z,yaw,pitch,scale,cx,cy){
  const x1=x*Math.cos(yaw)-z*Math.sin(yaw), z1=x*Math.sin(yaw)+z*Math.cos(yaw);
  const y1=y*Math.cos(pitch)-z1*Math.sin(pitch), z2=y*Math.sin(pitch)+z1*Math.cos(pitch);
  const p=4.8/Math.max(1.3,4.8+z2);
  return [cx+x1*scale*p,cy-y1*scale*p,z2,p];
}
function glowDot(c,x,y,r,color,alpha=1){
  c.save(); c.globalAlpha=alpha; c.fillStyle=color; c.shadowColor=color; c.shadowBlur=r*3;
  c.beginPath(); c.arc(x,y,r,0,TAU); c.fill(); c.restore();
}

function drawCube(c, w, h, col, t){
  // 3D VIRUS CORE: spherical membrane, depth-sorted mesh, radial protein spikes.
  c.translate(w/2, h/2);
  const base = Math.min(w, h) * (0.235 + state.level * 0.025);
  const speed = state.st === "thinking" ? 1.9 : state.st === "speaking" ? 1.25 : 1;
  const yaw = t * 0.00048 * speed;
  const pitch = 0.42 + Math.sin(t * 0.00031) * 0.13;
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const project = (x, y, z) => {
    const rx = x * cy - z * sy;
    const rz = x * sy + z * cy;
    const ry = y * cp - rz * sp;
    const rz2 = y * sp + rz * cp;
    const perspective = 3.8 / (3.8 + rz2 * 0.9);
    return { x:rx * base * perspective, y:ry * base * perspective, z:rz2, scale:perspective };
  };

  c.save();
  const halo = c.createRadialGradient(-base*.28, -base*.34, base*.08, 0, 0, base*2.05);
  halo.addColorStop(0, col + "55");
  halo.addColorStop(.52, col + "19");
  halo.addColorStop(1, col + "00");
  c.fillStyle = halo;
  c.globalAlpha = .9;
  c.beginPath(); c.arc(0, 0, base*2.05, 0, Math.PI*2); c.fill();
  c.globalAlpha = .22;
  c.fillStyle = "#000000";
  c.beginPath(); c.ellipse(base*.12, base*1.22, base*.9, base*.22, 0, 0, Math.PI*2); c.fill();
  c.restore();

  const sphere = c.createRadialGradient(-base*.42, -base*.48, base*.04, base*.08, base*.12, base*1.18);
  sphere.addColorStop(0, "#f0fffd");
  sphere.addColorStop(.12, col + "ee");
  sphere.addColorStop(.48, col + "88");
  sphere.addColorStop(.82, "#062b35");
  sphere.addColorStop(1, "#02090f");
  c.save();
  c.fillStyle = sphere;
  c.globalAlpha = .78;
  c.beginPath(); c.arc(0, 0, base, 0, Math.PI*2); c.fill();
  c.strokeStyle = col; c.globalAlpha = .9; c.lineWidth = 1.5*od; c.stroke();
  c.restore();

  for(let lat=-2; lat<=2; lat++){
    const phi = lat * Math.PI / 6;
    c.beginPath();
    for(let j=0; j<=64; j++){
      const theta = j/64 * Math.PI*2;
      const p = project(Math.cos(phi)*Math.cos(theta), Math.sin(phi), Math.cos(phi)*Math.sin(theta));
      if(j===0) c.moveTo(p.x,p.y); else c.lineTo(p.x,p.y);
    }
    c.strokeStyle = col; c.globalAlpha = .22 + (2-Math.abs(lat))*.10;
    c.lineWidth = (lat===0 ? 1.5 : .8)*od; c.stroke();
  }
  for(let k=0; k<12; k++){
    const theta = k*Math.PI/12 + yaw*.18;
    c.beginPath();
    for(let j=0; j<=48; j++){
      const phi = -Math.PI/2 + j/48*Math.PI;
      const p = project(Math.cos(phi)*Math.cos(theta), Math.sin(phi), Math.cos(phi)*Math.sin(theta));
      if(j===0) c.moveTo(p.x,p.y); else c.lineTo(p.x,p.y);
    }
    c.strokeStyle = col; c.globalAlpha = .28; c.lineWidth = .8*od; c.stroke();
  }

  const spikes = [];
  for(let i=0; i<22; i++){
    const y = 1 - 2*(i+.5)/22;
    const radius = Math.sqrt(Math.max(0, 1-y*y));
    const theta = i * 2.399963229728653 + yaw*.22;
    const dir = [Math.cos(theta)*radius, y, Math.sin(theta)*radius];
    const p = project(dir[0],dir[1],dir[2]);
    const tip = project(dir[0]*1.27,dir[1]*1.27,dir[2]*1.27);
    spikes.push({p,tip,depth:(p.z+tip.z)/2});
  }
  spikes.sort((a,b)=>b.depth-a.depth);
  for(const s of spikes){
    c.beginPath(); c.moveTo(s.p.x,s.p.y); c.lineTo(s.tip.x,s.tip.y);
    c.strokeStyle = col; c.globalAlpha = .45 + (1-s.depth)*.12;
    c.lineWidth = 2.1*od*s.tip.scale; c.stroke();
    c.beginPath(); c.arc(s.tip.x,s.tip.y,Math.max(1.8,3.1*s.tip.scale)*od,0,Math.PI*2);
    c.fillStyle = "#eafffb"; c.globalAlpha = .95; c.fill();
    c.beginPath(); c.arc(s.p.x,s.p.y,Math.max(1.2,2*s.p.scale)*od,0,Math.PI*2);
    c.fillStyle = col; c.globalAlpha = .9; c.fill();
  }

  c.save(); c.rotate(-yaw*.8);
  c.strokeStyle = "#eafffb"; c.globalAlpha = .7; c.lineWidth = 1.1*od;
  c.beginPath(); c.ellipse(-base*.08, -base*.04, base*.42, base*.22, -.55, .15, Math.PI*1.75); c.stroke();
  const core = c.createRadialGradient(-base*.12,-base*.16,1,0,0,base*.42);
  core.addColorStop(0,"#ffffff"); core.addColorStop(.24,col+"ee"); core.addColorStop(1,col+"00");
  c.fillStyle=core; c.globalAlpha=.92; c.beginPath(); c.arc(0,0,base*.42,0,Math.PI*2); c.fill();
  c.restore();

  for(let i=0;i<3;i++){
    c.save(); c.rotate(yaw*(i%2 ? -.32 : .24) + i*1.05);
    c.strokeStyle=col; c.globalAlpha=.28-i*.055; c.lineWidth=1*od;
    c.setLineDash([base*.13,base*.09]);
    c.beginPath(); c.ellipse(0,0,base*(1.42+i*.13),base*(.42+i*.07),i*.18,0,Math.PI*2); c.stroke();
    c.restore();
  }
  c.setLineDash([]); c.globalAlpha=1;
}

function drawDigitalWorld(c,w,h,col,t){
  const cx=w/2,cy=h/2, R=Math.min(w,h)*0.285, yaw=t*0.00022, pitch=-0.22;
  c.save(); c.translate(cx,cy);
  const halo=c.createRadialGradient(0,0,R*.15,0,0,R*1.65);
  halo.addColorStop(0,col+"30"); halo.addColorStop(1,col+"00");
  c.fillStyle=halo; c.fillRect(-w/2,-h/2,w,h);
  c.strokeStyle=col; c.lineWidth=1.2*od; c.globalAlpha=.28;
  c.beginPath(); c.ellipse(0,0,R*1.48,R*.48,-.2,0,TAU); c.stroke();
  c.save(); c.rotate(-.55+t*.00016); c.beginPath(); c.ellipse(0,0,R*1.62,R*.56,.25,0,TAU); c.stroke(); c.restore();
  c.restore();

  for(let lat=-75;lat<=75;lat+=15){
    c.beginPath(); let started=false;
    for(let lon=0;lon<=360;lon+=5){
      const a=lon*Math.PI/180, b=lat*Math.PI/180;
      const p=projectCore(Math.cos(b)*Math.cos(a),Math.sin(b),Math.cos(b)*Math.sin(a),yaw,pitch,R,cx,cy);
      if(!started){c.moveTo(p[0],p[1]);started=true;}else c.lineTo(p[0],p[1]);
    }
    c.strokeStyle=col;c.lineWidth=.85*od;c.globalAlpha=.13;
    c.stroke();
  }
  for(let lon=0;lon<180;lon+=15){
    c.beginPath();
    for(let lat=-90;lat<=90;lat+=4){
      const a=lon*Math.PI/180,b=lat*Math.PI/180;
      const p=projectCore(Math.cos(b)*Math.cos(a),Math.sin(b),Math.cos(b)*Math.sin(a),yaw,pitch,R,cx,cy);
      if(lat===-90)c.moveTo(p[0],p[1]);else c.lineTo(p[0],p[1]);
    }
    c.strokeStyle=col;c.lineWidth=.9*od;c.globalAlpha=.18;c.stroke();
  }
  for(const v of globeDots){
    const p=projectCore(v[0],v[1],v[2],yaw,pitch,R,cx,cy);
    if(p[2]<-.15)continue;
    glowDot(c,p[0],p[1],Math.max(1,1.6*p[3]*od),col,.35+.55*(1+p[2])/2);
  }
  for(let k=0;k<3;k++){
    const a=t*.00028*(k%2?-1:1)+k*1.8;
    c.save();c.translate(cx,cy);c.rotate(a);
    c.strokeStyle=k===1?"#f2b63d":col;c.globalAlpha=.68;c.lineWidth=1.4*od;
    c.setLineDash([R*.12,R*.055]);c.beginPath();c.ellipse(0,0,R*(1.28+k*.13),R*(.42+k*.055),.32,0,TAU);c.stroke();
    const sx=Math.cos(t*.001+k*2.1)*R*(1.28+k*.13), sy=Math.sin(t*.001+k*2.1)*R*(.42+k*.055);
    glowDot(c,cx+sx,cy+sy,3.2*od,k===1?"#f2b63d":col,.95);
    c.restore();
  }
  c.save();c.textAlign="center";c.fillStyle="#eafffb";c.font=`600 ${Math.max(10,w*.032)}px ui-monospace,monospace`;
  c.globalAlpha=.9;c.fillText("J.A.R.V.I.S. // PLANETARY NETWORK",cx,cy+R*1.72);c.restore();
}

function drawWave(c,w,h,col,t){
  const cx=w/2,cy=h/2,R=Math.min(w,h)*.31, yaw=t*.0002,pitch=.82;
  const pulse=1+state.level*.12;
  const aura=c.createRadialGradient(cx,cy,2,cx,cy,R*1.8);
  aura.addColorStop(0,col+"35");aura.addColorStop(1,col+"00");
  c.fillStyle=aura;c.fillRect(0,0,w,h);
  for(let layer=5;layer>=0;layer--){
    const baseR=R*(.34+layer*.115), phase=t*.002-layer*.7;
    c.beginPath();
    for(let i=0;i<=240;i++){
      const a=i/240*TAU;
      const wave=Math.sin(a*5+phase)*.10+Math.sin(a*9-phase*.7)*.035;
      const rr=baseR*(1+wave*pulse);
      const y=Math.sin(a*3+phase)*R*.10 + Math.cos(a*7-phase)*R*.035;
      const p=projectCore(Math.cos(a)*rr/R,y/R,Math.sin(a)*rr/R,yaw,pitch,R,cx,cy);
      if(i===0)c.moveTo(p[0],p[1]);else c.lineTo(p[0],p[1]);
    }
    c.closePath();c.strokeStyle=layer===0?"#eafffb":col;c.globalAlpha=.25+layer*.075;
    c.lineWidth=(layer===0?2.5:1.2)*od;c.stroke();
  }
  for(let strip=0;strip<18;strip++){
    const a=strip/18*TAU+t*.00018;
    c.beginPath();
    for(let j=0;j<=90;j++){
      const u=j/90, rr=R*(.18+u*.78);
      const ang=a+u*.65;
      const yy=(Math.sin(u*TAU*2.4-t*.003+strip*.42)*.16+
        Math.cos(u*TAU*4+t*.002)*.045)*pulse;
      const p=projectCore(Math.cos(ang)*rr/R,yy,Math.sin(ang)*rr/R,yaw,pitch,R,cx,cy);
      if(j===0)c.moveTo(p[0],p[1]);else c.lineTo(p[0],p[1]);
    }
    c.strokeStyle=strip%3===0?"#f2b63d":col;c.globalAlpha=.38;c.lineWidth=1.35*od;c.stroke();
  }
  const coreR=R*(.16+.025*Math.sin(t*.003));
  const g=c.createRadialGradient(cx-coreR*.25,cy-coreR*.3,1,cx,cy,coreR*1.5);
  g.addColorStop(0,"#ffffff");g.addColorStop(.22,col);g.addColorStop(1,col+"00");
  c.globalAlpha=.88;c.fillStyle=g;c.beginPath();c.arc(cx,cy,coreR*1.5,0,TAU);c.fill();
  c.globalAlpha=.8;c.strokeStyle="#eafffb";c.lineWidth=1.4*od;
  c.beginPath();c.ellipse(cx,cy,coreR*1.65,coreR*.65,t*.0005,0,TAU);c.stroke();
  c.save();c.textAlign="center";c.fillStyle="#eafffb";c.font=`600 ${Math.max(10,w*.032)}px ui-monospace,monospace`;
  c.globalAlpha=.9;c.fillText("WAVE CORE // RESONANCE FIELD",cx,cy+R*1.55);c.restore();
}

const CORE_FILES = { voice:"cores/voice.png" };
const cores = {};
function loadCore(mode){
  const img = new Image();
  img.onload = () => {
    const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext("2d"); x.drawImage(img, 0, 0);
    x.globalCompositeOperation = "destination-in"; x.translate(c.width/2, c.height/2); x.scale(c.width/c.height, 1);
    const R = c.height/2, g = x.createRadialGradient(0, 0, R*0.68, 0, 0, R);
    g.addColorStop(0, "rgba(0,0,0,1)"); g.addColorStop(1, "rgba(0,0,0,0)");
    x.fillStyle = g; x.fillRect(-R, -R, R*2, R*2);
    cores[mode] = c;
  };
  img.onerror = () => {
    if(state.mode === mode) setMode("ring");
  };
  img.src = CORE_FILES[mode];
}
Object.keys(CORE_FILES).forEach(loadCore);

function drawPicture(c, w, h, col, t, key){
  const img = cores[key];
  if(!img){ drawCube(c, w, h, col, t); return; }
  const lv = state.level, st = state.st, voice = key === "voice";
  const pulse = 1 + 0.012*Math.sin(t*0.0016) + lv*(voice ? 0.07 : 0.045);
  const fit = Math.max(w/img.width, h/img.height)*0.85;
  c.translate(w/2, h/2);
  const gr = c.createRadialGradient(0, 0, 0, 0, 0, Math.max(w, h)*0.45);
  gr.addColorStop(0, col + "55"); gr.addColorStop(1, col + "00");
  c.globalCompositeOperation = "lighter"; c.globalAlpha = 0.25 + lv*0.5; c.fillStyle = gr; c.fillRect(-w/2, -h/2, w, h);
  c.globalAlpha = st === "idle" ? 0.82 : st === "thinking" ? 0.9 + 0.1*Math.sin(t*0.02) : 1;
  c.save(); c.scale(fit*pulse*(voice ? 1 + lv*0.04 : 1), fit*pulse); c.drawImage(img, -img.width/2, -img.height/2); c.restore();
  if(st === "thinking" || st === "listening"){
    c.globalCompositeOperation = "source-over"; c.globalAlpha = 0.75; c.strokeStyle = col; c.lineWidth = 1.5*od;
    c.rotate(t*0.001*(st === "thinking" ? 3 : 1)); c.setLineDash([h*0.05, h*0.035]);
    c.beginPath(); c.arc(0, 0, h*0.42, 0, Math.PI*2); c.stroke();
  }
}

function setMode(m){
  const requested = String(m || "ring").toLowerCase();
  const aliases = { ring:"ring", classic:"ring", virus:"virus", cube:"virus", wave:"wave", face:"wave", voice:"voice" };
  state.mode = aliases[requested] || "ring";
  document.body.classList.toggle("imgcore", !!CORE_FILES[state.mode]);
  document.querySelectorAll(".pill.mode").forEach(x => {
    const buttonMode = aliases[String(x.dataset.mode || "").toLowerCase()] || String(x.dataset.mode || "").toLowerCase();
    x.classList.toggle("on", buttonMode === state.mode);
  });
  od = fit(orb);
  try{ localStorage.setItem("jarvis-core", state.mode); }catch(e){}
}

function orbLoop(t){
  state.level += (((state.speaking ? 0.5 + 0.5*Math.abs(Math.sin(t*0.017)*Math.sin(t*0.005)) : state.st==="thinking" ? 0.25 : 0.08)) - state.level)*0.2;
  const w = orb.width, h = orb.height; oc.setTransform(1,0,0,1,0,0); oc.clearRect(0,0,w,h); oc.save();
  const col = stCol();
  if(CORE_FILES[state.mode]) drawPicture(oc, w, h, col, t, state.mode);
  else ({ring:drawDigitalWorld, virus:drawCube, wave:drawWave}[state.mode] || drawDigitalWorld)(oc, w, h, col, t);
  oc.restore();
  requestAnimationFrame(orbLoop);
}
requestAnimationFrame(orbLoop);
setMode("ring");

/* ---------------------------------------------------------- knowledge graph */
const gc = $("#graph"), g = gc.getContext("2d");
let gd = fit(gc), nodes = [], links = [], hover = null;
addEventListener("resize", () => gd = fit(gc));

async function refreshGraph(){
  try{
    const d = await (await fetch("/api/graph")).json();
    const old = new Map(nodes.map(n => [n.id, n]));
    nodes = (d.nodes || []).map(n => {
      const o = old.get(n.id), W = innerWidth, H = innerHeight;
      return Object.assign(n, o
        ? {x:o.x, y:o.y, vx:0, vy:0}
        : {x: W*0.5 + (Math.random()-.5)*300, y: H*0.4 + (Math.random()-.5)*300, vx:0, vy:0});
    });
    links = d.links || [];
    if(d.counts){
      $("#counts").innerHTML = ["skills","tools","worlds","notes","files"].map(k =>
        `<div><i style="background:${COLORS[k]}"></i>${k[0].toUpperCase()+k.slice(1)}<b>${d.counts[k] ?? 0}</b></div>`).join("");
    }
  }catch(e){}
}
function physics(){
  const W = innerWidth, H = innerHeight, cx = W*0.5, cy = H*0.43;
  for(let i = 0; i < nodes.length; i++){
    const a = nodes[i];
    for(let j = i+1; j < nodes.length; j++){
      const b = nodes[j];
      let dx = a.x-b.x, dy = a.y-b.y, d2 = dx*dx+dy*dy+30;
      if(d2 > 40000) continue;
      const f = 900/d2, d = Math.sqrt(d2);
      dx = dx/d*f; dy = dy/d*f;
      a.vx += dx; a.vy += dy; b.vx -= dx; b.vy -= dy;
    }
    a.vx += (cx-a.x)*0.0008; a.vy += (cy-a.y)*0.0008;
  }
  for(const [i,j] of links){
    const a = nodes[i], b = nodes[j]; if(!a||!b) continue;
    const dx = b.x-a.x, dy = b.y-a.y, d = Math.hypot(dx,dy)+.01, f = (d-(a.hub||b.hub?70:45))*0.012;
    a.vx += dx/d*f; a.vy += dy/d*f; b.vx -= dx/d*f; b.vy -= dy/d*f;
  }
  for(const n of nodes){ n.vx *= .82; n.vy *= .82; n.x += n.vx; n.y += n.vy; }
}
function graphLoop(){
  physics();
  const d = gd; g.setTransform(d,0,0,d,0,0); g.clearRect(0,0,innerWidth,innerHeight);
  g.lineWidth = 0.6; g.strokeStyle = "rgba(61,242,208,.18)"; g.beginPath();
  for(const [i,j] of links){ const a = nodes[i], b = nodes[j]; if(a&&b){ g.moveTo(a.x,a.y); g.lineTo(b.x,b.y); } }
  g.stroke();
  for(const n of nodes){
    const r = n.hub ? 7 : 4;
    g.fillStyle = COLORS[n.type] || "#fff"; g.globalAlpha = n===hover ? 1 : .85;
    g.beginPath(); g.arc(n.x, n.y, r, 0, 7); g.fill();
  }
  g.globalAlpha = .8; g.font = "10px ui-monospace,monospace"; g.fillStyle = "#cffff5";
  for(const n of nodes){ if(n.hub || n===hover) g.fillText(String(n.label || "").slice(0,28), n.x+9, n.y+3); }
  requestAnimationFrame(graphLoop);
}

gc.style.cursor = "pointer";
addEventListener("mousemove", e => {
  hover = null;
  for(const n of nodes){ if(Math.hypot(n.x-e.clientX, n.y-e.clientY) < 11){ hover = n; break; } }
  gc.style.cursor = hover ? "pointer" : "default";
});
gc.addEventListener("click", e => {
  for(const n of nodes){
    if(Math.hypot(n.x-e.clientX, n.y-e.clientY) < 12){
      ask(`Inspect ${n.type} "${n.label}" and summarize what you know about it.`);
      break;
    }
  }
});
addEventListener("keydown", e => { if(e.key === "Escape") stopSpeaking(); });

let handEnabled = false;
let handZoom = 1.0;
let handLandmarker = null;
let handLoading = false;
let pinchCooldown = 0;
let fistCooldown = 0;

function setTogUI(id, on){
  const el = $(id);
  if(!el) return;
  el.classList.toggle("on", on);
  if(el.lastElementChild) el.lastElementChild.textContent = on ? "on" : "off";
}

async function openCamStream(){
  const v = $("#cam");
  if(!v) return false;
  if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){
    say("Camera API unavailable in this browser context.", "e");
    return false;
  }
  if(v.srcObject && v.srcObject.active) return true;
  try{
    v.srcObject = await navigator.mediaDevices.getUserMedia({video: true});
    return true;
  }catch(err){
    say("Camera blocked or unavailable (" + (err && err.name ? err.name : "error") + ").", "e");
    return false;
  }
}

function closeCamStreamIfIdle(){
  const eyesOn = $("#t-eyes") && $("#t-eyes").classList.contains("on");
  const v = $("#cam");
  if(!eyesOn && !handEnabled && v && v.srcObject){
    v.srcObject.getTracks().forEach(t => t.stop());
    v.srcObject = null;
  }
}

if($("#t-eyes")){
  $("#t-eyes").onclick = async () => {
    const next = !$("#t-eyes").classList.contains("on");
    if(next){
      const ok = await openCamStream();
      setTogUI("#t-eyes", ok);
      document.body.classList.toggle("eyes", ok);
    }else{
      setTogUI("#t-eyes", false);
      document.body.classList.remove("eyes");
      closeCamStreamIfIdle();
    }
  };
}

if($("#t-hands")){
  $("#t-hands").onclick = async () => {
    const next = !handEnabled;
    if(next){
      const ok = await openCamStream();
      handEnabled = ok;
      setTogUI("#t-hands", ok);
      if(ok){
        ensureHandLandmarker();
        say("Hand control on: pinch to click nodes/modes, fist to mute, two hands to zoom.", "a");
      }
    }else{
      handEnabled = false;
      handZoom = 1.0;
      setTogUI("#t-hands", false);
      closeCamStreamIfIdle();
      say("Hand control off.", "a");
    }
  };
}

const hCanvas = document.getElementById("handhud");
const hCtx = hCanvas ? hCanvas.getContext("2d") : null;
function resizeHandHud(){
  if(!hCanvas) return;
  const d = devicePixelRatio || 1;
  hCanvas.width = Math.max(1, innerWidth * d);
  hCanvas.height = Math.max(1, innerHeight * d);
}
addEventListener("resize", resizeHandHud);
resizeHandHud();

async function ensureHandLandmarker(){
  if(handLandmarker || handLoading || !window.FilesetResolver || !window.HandLandmarker) return;
  handLoading = true;
  try{
    const vision = await window.FilesetResolver.forVisionTasks(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
    );
    handLandmarker = await window.HandLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
        delegate: "GPU"
      },
      runningMode: "VIDEO",
      numHands: 2
    });
  }catch(err){
    console.warn("HandLandmarker init skipped:", err);
  }finally{
    handLoading = false;
  }
}

function triggerGestureClick(x, y){
  for(const n of nodes){
    if(Math.hypot(n.x - x, n.y - y) < 36){
      ask(`Inspect ${n.type} "${n.label}" and summarize what you know about it.`);
      return;
    }
  }
  const el = document.elementFromPoint(x, y);
  const modePill = el && el.closest && el.closest(".pill.mode");
  if(modePill && modePill.dataset.mode) modePill.click();
}

function isClosedFist(lm){
  const wrist = lm[0], tips = [8, 12, 16, 20], pips = [6, 10, 14, 18];
  let curled = 0;
  for(let i = 0; i < tips.length; i++){
    if(Math.hypot(lm[tips[i]].x - wrist.x, lm[tips[i]].y - wrist.y) <
       Math.hypot(lm[pips[i]].x - wrist.x, lm[pips[i]].y - wrist.y) * 1.05) curled++;
  }
  return curled >= 4;
}

let handLastVideoTime = -1;
function handLoop(ts = 0){
  requestAnimationFrame(handLoop);
  if(!hCtx || !hCanvas) return;
  hCtx.clearRect(0, 0, hCanvas.width, hCanvas.height);

  const camEl = document.getElementById("cam");
  if(!handEnabled || !camEl || camEl.readyState < 2){
    handLastVideoTime = -1;
    window.__prevTwoHandDist = null;
    return;
  }

  ensureHandLandmarker();
  if(!handLandmarker || camEl.currentTime === handLastVideoTime) return;
  handLastVideoTime = camEl.currentTime;

  let res;
  try{ res = handLandmarker.detectForVideo(camEl, ts); }catch(_){ return; }

  const hands = (res && res.landmarks) || [];
  const now = Date.now();

  if(hands.length >= 2 && isClosedFist(hands[0]) && isClosedFist(hands[1]) && now > gestureCooldown){
    gestureCooldown = now + 1100;
    arModeObj = null;
    scene3dData = { house: null, tasks: [] };
    spawnArParticles("#ff5a5a", 48);
  }

  if(hands.length >= 2){
    const p1 = hands[0][9], p2 = hands[1][9];
    const dist = Math.hypot(p1.x - p2.x, p1.y - p2.y);
    if(typeof window.__prevTwoHandDist === "number"){
      const delta = (dist - window.__prevTwoHandDist) * 2.6;
      const card = $("#doc-card");
      if(card && card.classList.contains("open") && typeof window.onJarvisTwoHandDelta === "function"){
        window.onJarvisTwoHandDelta(delta);
      }
    }
    window.__prevTwoHandDist = dist;
  }else{
    window.__prevTwoHandDist = null;
  }

  for(const lm of hands){
    if(isOpenPalm(lm) && now > palmCooldown){
      palmCooldown = now + 900;
      spawnArParticles("#3df2d0", 36);
    }else if(isLGesture(lm) && now > gestureCooldown){
      gestureCooldown = now + 1000;
      setArGestureObject("butterfly", "#5aa8ff");
    }else if(isPointingOnly(lm) && now > gestureCooldown){
      gestureCooldown = now + 1000;
      setArGestureObject("flowers", "#ff7eb6");
    }else if(isClosedFist(lm) && now > gestureCooldown){
      gestureCooldown = now + 1000;
      const cycle = [["dragon", "#ff5a5a"], ["tree", "#58d08a"], ["house", "#3df2d0"]];
      const [kind, col] = cycle[arCycleIdx % cycle.length];
      arCycleIdx++;
      setArGestureObject(kind, col);
    }

    if(false && isClosedFist(lm) && now > fistCooldown){
      fistCooldown = now + 1200;
      stopSpeaking();
    }

    const ix = (1 - lm[8].x) * innerWidth;
    const iy = lm[8].y * innerHeight;
    const tx = (1 - lm[4].x) * innerWidth;
    const ty = lm[4].y * innerHeight;

    hover = null;
    for(const n of nodes){ if(Math.hypot(n.x - ix, n.y - iy) < 28){ hover = n; break; } }

    const pinched = Math.hypot(ix - tx, iy - ty) < 34;
    updatePinchMove(ix, iy, pinched);
    const dpr = devicePixelRatio || 1;
    hCtx.save();
    hCtx.scale(dpr, dpr);
    hCtx.strokeStyle = pinched ? "#f2b63d" : "#3df2d0";
    hCtx.fillStyle = pinched ? "rgba(242,182,61,.25)" : "rgba(61,242,208,.16)";
    hCtx.lineWidth = 1.5;
    hCtx.beginPath(); hCtx.arc(ix, iy, pinched ? 18 : 13, 0, Math.PI * 2); hCtx.fill(); hCtx.stroke();
    hCtx.beginPath(); hCtx.moveTo(ix, iy); hCtx.lineTo(tx, ty); hCtx.stroke();
    hCtx.restore();

    if(pinched && !draggingPanel3D && now > pinchCooldown){
      pinchCooldown = now + 900;
      triggerGestureClick(ix, iy);
    }
  }
}
requestAnimationFrame(handLoop);

let scene3dData = { house: null, tasks: [] };
const s3Canvas = document.getElementById("scene3d");
const s3Ctx = s3Canvas ? s3Canvas.getContext("2d") : null;
function resizeScene3d(){
  if(!s3Canvas) return;
  const d = devicePixelRatio || 1;
  s3Canvas.width = Math.max(1, innerWidth * d);
  s3Canvas.height = Math.max(1, innerHeight * d);
}
addEventListener("resize", resizeScene3d);
resizeScene3d();

fetch("/api/scene3d").then(r => r.ok ? r.json() : null).then(d => {
  if(d && (d.house || (d.tasks && d.tasks.length))) scene3dData = d;
}).catch(() => {});

function project3D(x, y, z, yaw, pitch, scale, cx, cy){
  const cyaw = Math.cos(yaw), syaw = Math.sin(yaw);
  const cpitch = Math.cos(pitch), spitch = Math.sin(pitch);
  const x1 = x * cyaw - z * syaw;
  const z1 = x * syaw + z * cyaw;
  const y2 = y * cpitch - z1 * spitch;
  const z2 = y * spitch + z1 * cpitch;
  const persp = 5.5 / Math.max(1.5, 5.5 + z2);
  return [cx + x1 * scale * persp, cy - y2 * scale * persp, z2];
}

function drawBox3D(ctx, pos, size, color, yaw, pitch, scale, cx, cy, alpha = 0.25){
  const [px, py, pz] = pos;
  const [sx, sy, sz] = size;
  const corners = [
    [-sx/2, -sy/2, -sz/2], [sx/2, -sy/2, -sz/2], [sx/2, sy/2, -sz/2], [-sx/2, sy/2, -sz/2],
    [-sx/2, -sy/2,  sz/2], [sx/2, -sy/2,  sz/2], [sx/2, sy/2,  sz/2], [-sx/2, sy/2,  sz/2],
  ].map(([dx, dy, dz]) => project3D(px + dx, py + dy, pz + dz, yaw, pitch, scale, cx, cy));

  const faces = [
    [0,1,2,3], [4,5,6,7], [0,1,5,4], [2,3,7,6], [1,2,6,5], [0,3,7,4]
  ].map(idx => ({ idx, z: idx.reduce((a, i) => a + corners[i][2], 0) / 4 }))
   .sort((a, b) => b.z - a.z);

  ctx.save();
  for(const f of faces){
    ctx.beginPath();
    f.idx.forEach((k, i) => i === 0 ? ctx.moveTo(corners[k][0], corners[k][1]) : ctx.lineTo(corners[k][0], corners[k][1]));
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.globalAlpha = alpha;
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.globalAlpha = Math.min(0.9, alpha + 0.35);
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  ctx.restore();
}

(function scene3dLoop(t = 0){
  requestAnimationFrame(scene3dLoop);
  if(!s3Ctx || !s3Canvas) return;
  const dpr = devicePixelRatio || 1;
  s3Ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  s3Ctx.clearRect(0, 0, innerWidth, innerHeight);

  const house = scene3dData && scene3dData.house;
  const tasks = (scene3dData && scene3dData.tasks) || [];
  if(!house && !tasks.length) return;

  const yaw = t * 0.00055;
  const pitch = 0.32;
  const zoom = typeof scene3dZoom === "number" ? scene3dZoom : 1.0;
  const scale = Math.min(innerWidth, innerHeight) * 0.11 * zoom;
  const cx = innerWidth * 0.5 + panel3DOffset.x;
  const cy = innerHeight * 0.42 + panel3DOffset.y;

  if(house && Array.isArray(house.parts)){
    for(const part of house.parts){
      drawBox3D(s3Ctx, part.pos, part.size, part.color || "#3df2d0", yaw, pitch, scale, cx, cy, 0.22);
    }
    s3Ctx.save();
    s3Ctx.fillStyle = "#c9fbf2";
    s3Ctx.font = "11px ui-monospace,monospace";
    s3Ctx.fillText(`3D HOUSE // ${String(house.style || "MODERN").toUpperCase()}`, 24, 104);
    s3Ctx.restore();
  }

  if(arModeObj || arParticles.length){
    drawBox3D(s3Ctx, [0, 0, 0], [2.4, 2.2, 2.2], "#eafffb", yaw, pitch, scale, cx, cy, 0.05);
    for(let i = arParticles.length - 1; i >= 0; i--){
      const pt = arParticles[i];
      pt.x += pt.vx * 0.016;
      pt.y += pt.vy * 0.016;
      pt.z += pt.vz * 0.016;
      pt.life -= 0.022;
      if(pt.life <= 0){ arParticles.splice(i, 1); continue; }
      const [px, py] = project3D(pt.x, pt.y, pt.z, yaw, pitch, scale, cx, cy);
      s3Ctx.save();
      s3Ctx.globalAlpha = Math.max(0, pt.life);
      s3Ctx.fillStyle = pt.color;
      s3Ctx.beginPath();
      s3Ctx.arc(px, py, 3.2, 0, Math.PI * 2);
      s3Ctx.fill();
      s3Ctx.restore();
    }
  }

  tasks.forEach((task, i) => {
    drawBox3D(s3Ctx, task.pos, task.size || [0.5, 0.5, 0.5], task.color || "#f2b63d", yaw, pitch, scale, cx, cy, 0.35);
    const [tx, ty] = project3D(task.pos[0], task.pos[1] + 0.45, task.pos[2], yaw, pitch, scale, cx, cy);
    s3Ctx.save();
    s3Ctx.fillStyle = "#f2b63d";
    s3Ctx.font = "10px ui-monospace,monospace";
    s3Ctx.fillText(`[3D TASK ${i + 1}] ${String(task.title || "").slice(0, 26)}`, tx - 30, ty);
    s3Ctx.restore();
  });
})();

let scene3dZoom = 1.0;

function clampScene3dZoom(z){
  scene3dZoom = Math.max(0.5, Math.min(3.5, z));
}

addEventListener("wheel", e => {
  if(!scene3dData || (!scene3dData.house && !(scene3dData.tasks && scene3dData.tasks.length))) return;
  clampScene3dZoom(scene3dZoom + (e.deltaY < 0 ? 0.14 : -0.14));
}, { passive: true });

addEventListener("keydown", e => {
  if(document.activeElement && ["INPUT", "TEXTAREA"].includes(document.activeElement.tagName)) return;
  if(e.key === "+" || e.key === "=") clampScene3dZoom(scene3dZoom + 0.18);
  else if(e.key === "-" || e.key === "_") clampScene3dZoom(scene3dZoom - 0.18);
  else if(e.key === "0") scene3dZoom = 1.0;
});

async function enableWebcamFor3D(){
  const ok = await openCamStream();
  if(ok){
    setTogUI("#t-eyes", true);
    document.body.classList.add("eyes");
    if(!handEnabled){
      handEnabled = true;
      setTogUI("#t-hands", true);
      ensureHandLandmarker();
    }
  }
  return ok;
}

let panel3DOffset = { x: 0, y: 0 };
let draggingPanel3D = false;
let lastPinchPos = null;

function updatePinchMove(ix, iy, pinched){
  if(pinched){
    if(!draggingPanel3D){
      draggingPanel3D = true;
      lastPinchPos = { x: ix, y: iy };
    }else if(lastPinchPos){
      panel3DOffset.x += ix - lastPinchPos.x;
      panel3DOffset.y += iy - lastPinchPos.y;
      lastPinchPos = { x: ix, y: iy };
    }
  }else{
    draggingPanel3D = false;
    lastPinchPos = null;
  }
}

let arModeObj = null;
let arCycleIdx = 0;
let arParticles = [];
let gestureCooldown = 0;
let palmCooldown = 0;

function spawnArParticles(color = "#3df2d0", count = 36){
  for(let i = 0; i < count; i++){
    const ang = Math.random() * Math.PI * 2;
    const spd = 0.6 + Math.random() * 2.4;
    arParticles.push({
      x: (Math.random() - 0.5) * 1.4,
      y: (Math.random() - 0.5) * 1.4,
      z: (Math.random() - 0.5) * 1.4,
      vx: Math.cos(ang) * spd,
      vy: (Math.random() - 0.3) * spd * 1.4,
      vz: Math.sin(ang) * spd,
      life: 1.0,
      color
    });
  }
}

function setArGestureObject(kind, color){
  arModeObj = kind;
  spawnArParticles(color, 42);
  if(kind === "house"){
    scene3dData.house = {
      style: "gesture-ar",
      parts: [
        { id: "base", label: "Base", pos: [0, -0.65, 0], size: [2.4, 0.2, 1.8], color: "#4a6068" },
        { id: "walls", label: "Walls", pos: [0, 0.0, 0], size: [2.1, 1.1, 1.5], color: "#c9fbf2" },
        { id: "roof", label: "Roof", pos: [0, 0.72, 0], size: [2.3, 0.25, 1.7], color: color || "#3df2d0" }
      ]
    };
  }else if(kind){
    scene3dData.house = {
      style: kind,
      parts: [
        { id: "core_a", label: kind, pos: [0, 0, 0], size: [1.1, 1.1, 1.1], color: color || "#3df2d0" },
        { id: "wing_l", label: "Wing L", pos: [-0.85, 0.15, 0], size: [0.9, 0.35, 0.6], color: color || "#ff5a5a" },
        { id: "wing_r", label: "Wing R", pos: [0.85, 0.15, 0], size: [0.9, 0.35, 0.6], color: color || "#ff5a5a" }
      ]
    };
  }
}

function fingerExtended(lm, tipIdx, pipIdx){
  const wrist = lm[0];
  return Math.hypot(lm[tipIdx].x - wrist.x, lm[tipIdx].y - wrist.y) >
         Math.hypot(lm[pipIdx].x - wrist.x, lm[pipIdx].y - wrist.y) * 1.12;
}

function isOpenPalm(lm){
  const idx = fingerExtended(lm, 8, 6);
  const mid = fingerExtended(lm, 12, 10);
  const rng = fingerExtended(lm, 16, 14);
  const pnk = fingerExtended(lm, 20, 18);
  const thm = Math.hypot(lm[4].x - lm[17].x, lm[4].y - lm[17].y) >
              Math.hypot(lm[3].x - lm[17].x, lm[3].y - lm[17].y) * 1.08;
  return [idx, mid, rng, pnk, thm].filter(Boolean).length >= 4;
}

function isPointingOnly(lm){
  return fingerExtended(lm, 8, 6) &&
         !fingerExtended(lm, 12, 10) &&
         !fingerExtended(lm, 16, 14) &&
         !fingerExtended(lm, 20, 18);
}

function isLGesture(lm){
  const idxExt = fingerExtended(lm, 8, 6);
  const thmExt = Math.hypot(lm[4].x - lm[17].x, lm[4].y - lm[17].y) >
                 Math.hypot(lm[2].x - lm[17].x, lm[2].y - lm[17].y) * 1.12;
  return idxExt && thmExt &&
         !fingerExtended(lm, 12, 10) &&
         !fingerExtended(lm, 16, 14) &&
         !fingerExtended(lm, 20, 18);
}

function openFloatingWindow(title, bodyText){
  const card = $("#doc-card");
  const tEl = $("#doc-title");
  const bEl = $("#doc-body");
  if(!card || !tEl || !bEl) return;
  tEl.textContent = title || "JARVIS WINDOW";
  bEl.textContent = bodyText || "";
  window.resetJarvisDocScale?.();
  card.style.setProperty("--doc-scale", "1");
  card.classList.add("open");
}

window.openJarvisDocWindow = openFloatingWindow;
window.openDocWindow = openFloatingWindow;
window.openFloatingWindow = openFloatingWindow;

if($("#doc-close")){
  $("#doc-close").onclick = () => {
    const card = $("#doc-card");
    if(card) card.classList.remove("open");
  };
}

loadStatus(); refreshGraph(); graphLoop(); setInterval(refreshGraph, 20000);
say("Systems online. Ask me anything, or say “remember …” to teach me something.");
})();
