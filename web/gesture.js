// Resizes only floating file & email draft windows (#doc-card); never touches the core
(function () {
  const MIN_SCALE = 0.50;
  const MAX_SCALE = 2.40;
  const LERP_FACTOR = 0.22; // Smoothness per animation frame (0..1)
  const EPSILON = 0.0005;

  let docScale = 1.0;
  let targetScale = 1.0;
  let rafId = null;

  function clampScale(val) {
    return Math.max(MIN_SCALE, Math.min(MAX_SCALE, val));
  }

  function getDocCard() {
    const el = document.getElementById("doc-card");
    if (!el || !el.classList.contains("open")) return null;
    return el;
  }

  function applyScale(nextScale) {
    const card = getDocCard();
    if (!card) return;
    docScale = clampScale(nextScale);
    card.style.setProperty("--doc-scale", docScale.toFixed(3));
    const pct = document.getElementById("doc-scale-pct");
    if (pct) pct.textContent = `${Math.round(docScale * 100)}%`;
  }

  function stepAnimation() {
    rafId = null;
    const card = getDocCard();
    if (!card) return;

    const diff = targetScale - docScale;
    if (Math.abs(diff) <= EPSILON) {
      applyScale(targetScale);
      return;
    }

    applyScale(docScale + diff * LERP_FACTOR);
    rafId = requestAnimationFrame(stepAnimation);
  }

  function scheduleScaleUpdate() {
    if (rafId === null) {
      rafId = requestAnimationFrame(stepAnimation);
    }
  }

  window.openDocWindow = function (title, content) {
    const card = document.getElementById("doc-card");
    const titleEl = document.getElementById("doc-title");
    const bodyEl = document.getElementById("doc-body");
    const pctEl = document.getElementById("doc-scale-pct");
    if (!card || !titleEl || !bodyEl) return;

    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }

    titleEl.textContent = title || "JARVIS WINDOW";
    bodyEl.textContent = content || "";
    docScale = 1.0;
    targetScale = 1.0;
    card.style.setProperty("--doc-scale", "1.000");
    if (pctEl) pctEl.textContent = "100%";
    card.classList.add("open");
  };

  window.closeDocWindow = function () {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    const card = document.getElementById("doc-card");
    if (card) card.classList.remove("open");
  };

  window.onJarvisTwoHandDelta = function (delta) {
    if (typeof delta !== "number" || Number.isNaN(delta)) return;
    if (!getDocCard()) return;
    targetScale = clampScale(targetScale + delta);
    scheduleScaleUpdate();
  };

  function bindClose() {
    const btn = document.getElementById("doc-close");
    if (btn) btn.addEventListener("click", window.closeDocWindow);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindClose, { once: true });
  } else {
    bindClose();
  }
})();