// Two-hand window resize scoped strictly to created files & email drafts (never the core)
(function(){
  const MIN_SCALE = 0.6;
  const MAX_SCALE = 2.0;
  let currentScale = 1.0;

  function getActiveDocWindow(){
    const card = document.getElementById("doc-card");
    if(!card || !card.classList.contains("open")) return null;
    return card;
  }

  function applyScale(nextScale){
    const win = getActiveDocWindow();
    if(!win) return;
    currentScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, nextScale));
    win.style.setProperty("--doc-scale", currentScale.toFixed(3));
    const handsTog = document.getElementById("t-hands");
    if(handsTog && handsTog.lastElementChild){
      handsTog.lastElementChild.textContent = `on (${Math.round(currentScale * 100)}%)`;
    }
  }

  window.resetDocWindowScale = function(){
    currentScale = 1.0;
    const win = getActiveDocWindow();
    if(win) win.style.setProperty("--doc-scale", "1.000");
  };

  window.openJarvisDocWindow = function(title, content){
    const card = document.getElementById("doc-card");
    const titleEl = document.getElementById("doc-title");
    const bodyEl = document.getElementById("doc-body");
    if(!card || !titleEl || !bodyEl) return;
    titleEl.textContent = title || "JARVIS DOCUMENT";
    bodyEl.textContent = content || "";
    currentScale = 1.0;
    card.style.setProperty("--doc-scale", "1.000");
    card.classList.add("open");
  };

  // Called by camera.js when two hands move apart (+) or together (-)
  window.onTwoHandResize = function(delta){
    if(!getActiveDocWindow()) return;
    applyScale(currentScale + delta);
  };

  // Suppress two-hand core zoom if existing app.js code tries to scale the core
  window.addEventListener("DOMContentLoaded", () => {
    const closeBtn = document.getElementById("doc-close");
    if(closeBtn){
      closeBtn.addEventListener("click", () => {
        const card = document.getElementById("doc-card");
        if(card) card.classList.remove("open");
      });
    }
  });
})();
