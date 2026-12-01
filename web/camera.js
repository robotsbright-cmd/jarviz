// Tracks two hands via #cam + MediaPipe and drives live floating window resize
(function () {
  const MIN_SPAN = 0.03;
  const MAX_SPAN = 0.65;
  const SENSITIVITY = 4.2;
  const DEPTH_WEIGHT = 0.45;
  const FACING_BOOST = 1.25;
  const DEADZONE = 0.004;     // Ignores minor landmark jitter
  const SMOOTHING = 0.35;     // 0..1 (higher = snappier, lower = smoother)
  const MAX_STEP_DELTA = 0.25;

  let lastVideoTime = -1;
  let prevSpan = null;
  let prevAvgZ = null;
  let smoothedDelta = 0;
  let rafStarted = false;
  let ensuringDetector = false;

  function getLandmarkPoint(landmarks, handIndex) {
    const hand = landmarks?.[handIndex];
    if (!Array.isArray(hand) || hand.length === 0) return null;
    // Prefer middle MCP (9), then index MCP (5), then wrist (0)
    const pt = hand[9] || hand[5] || hand[0];
    if (!pt || typeof pt.x !== "number" || typeof pt.y !== "number") return null;
    return {
      x: pt.x,
      y: pt.y,
      z: typeof pt.z === "number" ? pt.z : 0,
    };
  }

  function handsFacingEachOther(handA, handB) {
    if (!Array.isArray(handA) || !Array.isArray(handB)) return false;
    const aIdx = handA[5] || handA[0];
    const aPnk = handA[17] || handA[0];
    const bIdx = handB[5] || handB[0];
    const bPnk = handB[17] || handB[0];
    if (!aIdx || !aPnk || !bIdx || !bPnk) return false;
    const widthA = Math.abs(aIdx.x - aPnk.x);
    const widthB = Math.abs(bIdx.x - bPnk.x);
    return widthA < 0.09 && widthB < 0.09;
  }

  function getTwoHandMetrics(landmarks) {
    if (!Array.isArray(landmarks) || landmarks.length < 2) return null;
    const pA = getLandmarkPoint(landmarks, 0);
    const pB = getLandmarkPoint(landmarks, 1);
    if (!pA || !pB) return null;

    const rawDist = Math.hypot(pA.x - pB.x, pA.y - pB.y);
    const span = Math.max(MIN_SPAN, Math.min(MAX_SPAN, rawDist));
    const avgZ = (pA.z + pB.z) * 0.5;
    const facingBoost = handsFacingEachOther(landmarks[0], landmarks[1]) ? FACING_BOOST : 1.0;

    return { span, avgZ, facingBoost };
  }

  function resolveState() {
    const appState =
      typeof state !== "undefined"
        ? state
        : typeof window.state !== "undefined"
          ? window.state
          : null;

    const enabledHands =
      typeof handEnabled !== "undefined"
        ? !!handEnabled
        : typeof window.handEnabled !== "undefined"
          ? !!window.handEnabled
          : Boolean(appState && appState.hands);

    const activeEyes =
      Boolean(appState && appState.eyes) ||
      document.body.classList.contains("eyes");

    return { activeEyes, enabledHands };
  }

  function resolveDetector() {
    if (typeof handLandmarker !== "undefined" && handLandmarker) return handLandmarker;
    if (typeof window.handLandmarker !== "undefined" && window.handLandmarker) {
      return window.handLandmarker;
    }
    return null;
  }

  function resolveEnsureFn() {
    if (typeof ensureHandLandmarker === "function") return ensureHandLandmarker;
    if (typeof window.ensureHandLandmarker === "function") return window.ensureHandLandmarker;
    return null;
  }

  function isCameraAndHandsActive(cam) {
    if (!cam || cam.readyState < 2) return false;
    const { activeEyes, enabledHands } = resolveState();
    const streamActive = Boolean(cam.srcObject && cam.srcObject.active);
    return Boolean((activeEyes || streamActive) && enabledHands);
  }

  function resetTracking() {
    prevSpan = null;
    prevAvgZ = null;
    smoothedDelta = 0;
  }

  async function frameLoop() {
    requestAnimationFrame(frameLoop);

    const cam = document.getElementById("cam");
    if (!isCameraAndHandsActive(cam)) {
      resetTracking();
      return;
    }

    const ensureFn = resolveEnsureFn();
    if (ensureFn && !resolveDetector() && !ensuringDetector) {
      ensuringDetector = true;
      try {
        await ensureFn();
      } catch (_) {
        // Hand tracker initialization error will surface in Console if thrown elsewhere
      } finally {
        ensuringDetector = false;
      }
    }

    const detector = resolveDetector();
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
      const metrics = getTwoHandMetrics(hands);
      if (metrics) {
        const { span, avgZ, facingBoost } = metrics;

        if (
          typeof prevSpan === "number" &&
          typeof prevAvgZ === "number" &&
          typeof window.onJarvisTwoHandDelta === "function"
        ) {
          const spanDiff = span - prevSpan;
          const depthDiff = prevAvgZ - avgZ;
          const rawDiff = spanDiff + depthDiff * DEPTH_WEIGHT;
          const meaningfulDiff = Math.abs(rawDiff) >= DEADZONE ? rawDiff : 0;

          const rawDelta = Math.max(
            -MAX_STEP_DELTA,
            Math.min(MAX_STEP_DELTA, meaningfulDiff * SENSITIVITY * facingBoost)
          );

          smoothedDelta = smoothedDelta + (rawDelta - smoothedDelta) * SMOOTHING;

          if (Math.abs(smoothedDelta) > 0.0005) {
            // Hands apart / pulled back => positive delta (larger window)
            // Hands together / pushed forward => negative delta (smaller window)
            window.onJarvisTwoHandDelta(smoothedDelta);
          }
        }

        prevSpan = span;
        prevAvgZ = avgZ;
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