// Tracks two hands via #cam + MediaPipe and drives live floating window resize
(function () {
  const MIN_SPAN = 0.03;
  const MAX_SPAN = 0.65;
  const SENSITIVITY = 4.2;
  const DEADZONE = 0.004;     // Ignores minor landmark jitter
  const SMOOTHING = 0.35;     // 0..1 (higher = snappier, lower = smoother)
  const MAX_STEP_DELTA = 0.25;

  let lastVideoTime = -1;
  let prevSpan = null;
  let smoothedDelta = 0;
  let rafStarted = false;

  function getTwoHandDistance(landmarks) {
    if (!Array.isArray(landmarks) || landmarks.length < 2) return null;
    // Measure distance between left and right hand middle MCP / index MCP / wrist
    const a = landmarks[0]?.[9] || landmarks[0]?.[5] || landmarks[0]?.[0];
    const b = landmarks[1]?.[9] || landmarks[1]?.[5] || landmarks[1]?.[0];
    if (!a || !b || typeof a.x !== "number" || typeof b.x !== "number") return null;

    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    return Math.max(MIN_SPAN, Math.min(MAX_SPAN, dist));
  }

  function isCameraAndHandsActive(cam) {
    if (!cam || cam.readyState < 2) return false;
    const eyesActive =
      (typeof state !== "undefined" && !!state.eyes) ||
      document.body.classList.contains("eyes") ||
      Boolean(cam.srcObject && cam.srcObject.active);
    const handsActive =
      (typeof handEnabled !== "undefined" && !!handEnabled) ||
      (typeof state !== "undefined" && !!state.hands);
    return Boolean(eyesActive && handsActive);
  }

  function resetTracking() {
    prevSpan = null;
    smoothedDelta = 0;
  }

  async function frameLoop() {
    requestAnimationFrame(frameLoop);

    const cam = document.getElementById("cam");
    if (!isCameraAndHandsActive(cam)) {
      resetTracking();
      return;
    }

    if (typeof ensureHandLandmarker === "function") {
      try {
        await ensureHandLandmarker();
      } catch (_) {}
    }

    const detector = typeof handLandmarker !== "undefined" ? handLandmarker : null;
    if (!detector || typeof detector.detectForVideo !== "function") return;

    if (cam.currentTime === lastVideoTime) return;
    lastVideoTime = cam.currentTime;

    let result = null;
    try {
      result = detector.detectForVideo(cam, performance.now());
    } catch (_) {
      return;
    }

    const hands = (result && result.landmarks) || [];
    if (hands.length >= 2) {
      const span = getTwoHandDistance(hands);
      if (span !== null) {
        if (typeof prevSpan === "number" && typeof window.onJarvisTwoHandDelta === "function") {
          const rawDiff = span - prevSpan;
          const meaningfulDiff = Math.abs(rawDiff) >= DEADZONE ? rawDiff : 0;
          const rawDelta = Math.max(
            -MAX_STEP_DELTA,
            Math.min(MAX_STEP_DELTA, meaningfulDiff * SENSITIVITY)
          );

          smoothedDelta = smoothedDelta + (rawDelta - smoothedDelta) * SMOOTHING;

          if (Math.abs(smoothedDelta) > 0.0005) {
            // Hands moving apart => positive delta (bigger window)
            // Hands moving together => negative delta (smaller window)
            window.onJarvisTwoHandDelta(smoothedDelta);
          }
        }
        prevSpan = span;
      }
    } else {
      resetTracking();
    }
  }

  function init() {
    if (rafStarted) return;
    rafStarted = true;
    requestAnimationFrame(frameLoop);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();