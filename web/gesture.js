// Resizes only floating file & email draft windows (#doc-card); never touches the core
(function(){
  const MIN_SCALE = 0.50;
  const MAX_SCALE = 2.40;
  let docScale = 1.0;

  function getDocCard(){
    const el = document.getElementById("doc-card");
    if(!el || !el.classList.contains("open")) return null;
    return el;
  }

  function setScale(nextScale){
    const card = getDocCard();
    if(!card) return;
    docScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, nextScale));
    card.style.setProperty("--doc-scale", docScale.toFixed(3));
    const pct = document.getElementById("doc-scale-pct");
    if(pct) pct.textContent = `${Math.round(docScale * 100)}%`;
  }

  window.openDocWindow = function(title, content){
    const card = document.getElementById("doc-card");
    const titleEl = document.getElementById("doc-title");
    const bodyEl = document.getElementById("doc-body");
    const pctEl = document.getElementById("doc-scale-pct");
    if(!card || !titleEl || !bodyEl) return;
    titleEl.textContent = title || "JARVIS WINDOW";
    bodyEl.textContent = content || "";
    docScale = 1.0;
    card.style.setProperty("--doc-scale", "1.000");
    if(pctEl) pctEl.textContent = "100%";
    card.classList.add("open");
  };

  window.closeDocWindow = function(){
    const card = document.getElementById("doc-card");
    if(card) card.classList.remove("open");
  };

  window.onJarvisTwoHandDelta = function(delta){
    if(!getDocCard()) return;
    setScale(docScale + delta);
  };

  function bindClose(){
    const btn = document.getElementById("doc-close");
    if(btn) btn.addEventListener("click", window.closeDocWindow);
  }

  if(document.readyState === "loading"){
    document.addEventListener("DOMContentLoaded", bindClose, { once: true });
  }else{
    bindClose();
  }
})();
