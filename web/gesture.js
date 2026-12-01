
(() => {
  "use strict";

  const MIN_SCALE = 0.50;
  const MAX_SCALE = 2.40;
  const SMOOTHING = 0.22;

  let scale = 1;
  let targetScale = 1;
  let animation = null;

  const clamp = value =>
    Math.max(MIN_SCALE, Math.min(MAX_SCALE, value));

  function getCard() {
    const card = document.getElementById("doc-card");
    return card?.classList.contains("open") ? card : null;
  }

  function render() {
    animation = null;

    const card = getCard();
    if (!card) return;

    const difference = targetScale - scale;

    if (Math.abs(difference) < 0.0005) {
      scale = targetScale;
    } else {
      scale += difference * SMOOTHING;
    }

    card.style.setProperty("--doc-scale", scale.toFixed(3));

    const percentage = document.getElementById("doc-scale-pct");

    if (percentage) {
      percentage.textContent =
        `${Math.round(scale * 100)}%`;
    }

    if (Math.abs(targetScale - scale) >= 0.0005) {
      animation = requestAnimationFrame(render);
    }
  }

  function resizeWindow(delta) {
    if (!Number.isFinite(delta) || !getCard()) return;

    if (delta === 0) return;

    targetScale = clamp(targetScale + delta);

    if (animation === null) {
      animation = requestAnimationFrame(render);
    }
  }

  function resetScale() {
    if (animation !== null) {
      cancelAnimationFrame(animation);
    }

    animation = null;
    scale = 1;
    targetScale = 1;

    const card = document.getElementById("doc-card");

    if (card) {
      card.style.setProperty("--doc-scale", "1");
    }

    const percentage = document.getElementById("doc-scale-pct");

    if (percentage) {
      percentage.textContent = "100%";
    }
  }

  window.onJarvisTwoHandDelta = resizeWindow;
  window.resetJarvisDocScale = resetScale;
  window.resetJarvisHandZoom = resetScale;

  window.closeDocWindow = function() {
    resetScale();

    const card = document.getElementById("doc-card");

    if (card) {
      card.classList.remove("open");
    }

    window.resetJarvisHandTracking?.();
  };

  function bindClose() {
    const button = document.getElementById("doc-close");

    if (button && !button.dataset.jarvisResizeBound) {
      button.dataset.jarvisResizeBound = "1";

      button.addEventListener(
        "click",
        window.closeDocWindow
      );
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindClose, {
      once: true
    });
  } else {
    bindClose();
  }
})();
