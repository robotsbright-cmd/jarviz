
(() => {
  "use strict";

  const PINCH_ON = 0.075;
  const PINCH_OFF = 0.105;
  const SENSITIVITY = 5.0;
  const DEADZONE = 0.0015;
  const SMOOTHING = 0.35;
  const MAX_DELTA = 0.12;

  let previousSpan = null;
  let smoothedDelta = 0;
  let lastVideoTime = -1;
  let initializing = false;
  let pinchActive = false;

  const $ = id => document.getElementById(id);

  function isEnabled() {
    const button = $("#t-hands");
    const camera = $("#cam");

    return !!(
      button &&
      button.classList.contains("on") &&
      camera &&
      camera.srcObject &&
      camera.srcObject.active
    );
  }

  function reset() {
    previousSpan = null;
    smoothedDelta = 0;
    pinchActive = false;
  }

  function distance(a, b) {
    return Math.hypot(
      a.x - b.x,
      a.y - b.y,
      (a.z || 0) - (b.z || 0)
    );
  }

  function bothHandsPinching(hands) {
    if (!hands || hands.length < 2) {
      pinchActive = false;
      return false;
    }

    const a = distance(hands[0][4], hands[0][8]);
    const b = distance(hands[1][4], hands[1][8]);

    if (!pinchActive) {
      pinchActive = a < PINCH_ON && b < PINCH_ON;
    } else {
      pinchActive = a < PINCH_OFF && b < PINCH_OFF;
    }

    return pinchActive;
  }

  function getSpan(hands) {
    return distance(hands[0][9], hands[1][9]);
  }

  async function initialize() {
    if (window.handLandmarker || initializing) return;

    if (typeof window.ensureHandLandmarker !== "function") {
      console.error("JARVIS: MediaPipe loader is missing.");
      return;
    }

    initializing = true;

    try {
      await window.ensureHandLandmarker();
    } catch (error) {
      console.error("JARVIS hand tracking initialization:", error);
    } finally {
      initializing = false;
    }
  }

  function frameLoop() {
    requestAnimationFrame(frameLoop);

    const camera = $("#cam");

    if (!isEnabled() || !camera || camera.readyState < 2) {
      reset();
      return;
    }

    const detector = window.handLandmarker;

    if (!detector) {
      initialize();
      return;
    }

    if (camera.currentTime === lastVideoTime) return;
    lastVideoTime = camera.currentTime;

    let result;

    try {
      result = detector.detectForVideo(camera, performance.now());
    } catch (error) {
      console.error("JARVIS hand detection:", error);
      reset();
      return;
    }

    const hands = result?.landmarks;

    if (!bothHandsPinching(hands)) {
      previousSpan = null;
      smoothedDelta = 0;
      return;
    }

    const span = getSpan(hands);

    if (previousSpan !== null) {
      const difference = span - previousSpan;

      if (Math.abs(difference) > DEADZONE) {
        const delta = Math.max(
          -MAX_DELTA,
          Math.min(MAX_DELTA, difference * SENSITIVITY)
        );

        smoothedDelta +=
          (delta - smoothedDelta) * SMOOTHING;

        window.onJarvisTwoHandDelta?.(smoothedDelta);
      }
    }

    previousSpan = span;
  }

  window.resetJarvisHandTracking = reset;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", frameLoop, {
      once: true
    });
  } else {
    frameLoop();
  }
})();
