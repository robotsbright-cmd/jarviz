// Resizes only floating file, image & email draft windows (#doc-card); never touches the core.
// Uses two-hand outward/inward spread & facing/depth motion (no pinch required).
(function () {
  const MIN_SCALE = 0.50;
  const MAX_SCALE = 2.40;
  const LERP_FACTOR = 0.22; // Smoothness per animation frame (0..1)
  const EPSILON = 0.0005;
  const SENSITIVITY = 2.1;

  let docScale = 1.0;
  let targetScale = 1.0;
  let rafId = null;

  // Tracks previous two-hand frame state when landmarks are fed in
  let prevTwoHandState = null;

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

  function setTargetFromDelta(delta) {
    if (typeof delta !== "number" || Number.isNaN(delta) || !Number.isFinite(delta)) return;
    if (!getDocCard()) return;
    targetScale = clampScale(targetScale + delta);
    scheduleScaleUpdate();
  }

  function landmarkCenter(hand) {
    if (!Array.isArray(hand) || hand.length === 0) return null;
    // Use wrist (0) and middle MCP (9) when available for stable palm center
    const p0 = hand[0];
    const p9 = hand[9] || p0;
    if (!p0 || !p9) return null;
    return {
      x: (p0.x + p9.x) * 0.5,
      y: (p0.y + p9.y) * 0.5,
      z: ((p0.z || 0) + (p9.z || 0)) * 0.5,
    };
  }

  function handsFacingEachOther(leftHand, rightHand) {
    // Compare index MCP (5) to pinky MCP (17) horizontal span vs wrist-to-middle span
    const lIdx = leftHand[5] || leftHand[0];
    const lPnk = leftHand[17] || leftHand[0];
    const rIdx = rightHand[5] || rightHand[0];
    const rPnk = rightHand[17] || rightHand[0];
    if (!lIdx || !lPnk || !rIdx || !rPnk) return false;
    const lWidth = Math.abs(lIdx.x - lPnk.x);
    const rWidth = Math.abs(rIdx.x - rPnk.x);
    return lWidth < 0.09 && rWidth < 0.09;
  }

  window.openDocWindow = function (title, content, options) {
    const card = document.getElementById("doc-card");
    const titleEl = document.getElementById("doc-title");
    const bodyEl = document.getElementById("doc-body");
    const pctEl = document.getElementById("doc-scale-pct");
    if (!card || !titleEl || !bodyEl) return;

    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }

    const opts = typeof options === "boolean" ? { isImage: options } : (options || {});
    const isImage = Boolean(opts.isImage || opts.image);

    titleEl.textContent = title || "JARVIS WINDOW";
    bodyEl.innerHTML = "";

    if (isImage && content) {
      const img = document.createElement("img");
      img.src = content;
      img.alt = title || "Generated HUD image";
      img.style.maxWidth = "100%";
      img.style.height = "auto";
      img.style.display = "block";
      img.style.borderRadius = "8px";
      bodyEl.appendChild(img);
    } else {
      bodyEl.textContent = content || "";
    }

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
    prevTwoHandState = null;
    const card = document.getElementById("doc-card");
    if (card) card.classList.remove("open");
  };

  // Direct delta hook: positive = hands moving apart (larger), negative = hands moving together (smaller)
  window.onJarvisTwoHandDelta = function (delta) {
    setTargetFromDelta(delta);
  };

  // Optional direct two-hand landmark hook if your tracker calls it with [handA, handB]
  window.onJarvisTwoHandsUpdate = function (hands) {
    if (!Array.isArray(hands) || hands.length < 2) {
      prevTwoHandState = null;
      return;
    }
    if (!getDocCard()) return;

    const cA = landmarkCenter(hands[0]);
    const cB = landmarkCenter(hands[1]);
    if (!cA || !cB) return;

    // Order left/right by x coordinate
    const [leftHand, rightHand, leftC, rightC] =
      cA.x <= cB.x ? [hands[0], hands[1], cA, cB] : [hands[1], hands[0], cB, cA];

    const spread = Math.hypot(rightC.x - leftC.x, rightC.y - leftC.y);
    const avgZ = (leftC.z + rightC.z) * 0.5;
    const facingBoost = handsFacingEachOther(leftHand, rightHand) ? 1.25 : 1.0;

    if (prevTwoHandState) {
      const spreadDelta = spread - prevTwoHandState.spread;
      // Pulling hands back (more negative z in camera space) or spreading apart increases scale;
      // bringing hands together or pushing forward decreases scale.
      const depthDelta = prevTwoHandState.avgZ - avgZ;
      const combinedDelta = (spreadDelta + depthDelta * 0.45) * SENSITIVITY * facingBoost;

      if (Math.abs(combinedDelta) > 0.002) {
        setTargetFromDelta(combinedDelta);
      }
    }

    prevTwoHandState = { spread, avgZ };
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