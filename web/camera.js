// Tracks two hands via #cam + MediaPipe and drives live floating window resize
(function(){
  const MIN_SPAN = 0.03;
  const MAX_SPAN = 0.65;
  let lastVideoTime = -1;
  let prevSpan = null;
  let rafStarted = false;

  function getTwoHandDistance(landmarks){
    if(!Array.isArray(landmarks) || landmarks.length < 2) return null;
    // Measure distance between left and right hand index MCP / middle MCP / wrist
    const a = landmarks[0][9] || landmarks[0][5] || landmarks[0][0];
    const b = landmarks[1][9] || landmarks[1][5] || landmarks[1][0];
    if(!a || !b) return null;
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    return Math.max(MIN_SPAN, Math.min(MAX_SPAN, dist));
  }

  function isCameraAndHandsActive(cam){
    if(!cam || cam.readyState < 2) return false;
    const eyesActive =
      (typeof state !== "undefined" && !!state.eyes) ||
      document.body.classList.contains("eyes") ||
      (cam.srcObject && cam.srcObject.active);
    const handsActive =
      (typeof handEnabled !== "undefined" && !!handEnabled) ||
      (typeof state !== "undefined" && !!state.hands);
    return Boolean(eyesActive && handsActive);
  }

  async function frameLoop(){
    requestAnimationFrame(frameLoop);
    const cam = document.getElementById("cam");
    if(!isCameraAndHandsActive(cam)){
      prevSpan = null;
      return;
    }

    if(typeof ensureHandLandmarker === "function"){
      try{ await ensureHandLandmarker(); }catch(_){}
    }

    const detector = typeof handLandmarker !== "undefined" ? handLandmarker : null;
    if(!detector || typeof detector.detectForVideo !== "function") return;

    if(cam.currentTime === lastVideoTime) return;
    lastVideoTime = cam.currentTime;

    let result = null;
    try{
      result = detector.detectForVideo(cam, performance.now());
    }catch(_){
      return;
    }

    const hands = (result && result.landmarks) || [];
    if(hands.length >= 2){
      const span = getTwoHandDistance(hands);
      if(span !== null){
        if(typeof prevSpan === "number" && typeof window.onJarvisTwoHandDelta === "function"){
          // Hands moving apart => positive delta (bigger window); hands moving together => negative delta (smaller window)
          const delta = (span - prevSpan) * 4.0;
          window.onJarvisTwoHandDelta(delta);
        }
        prevSpan = span;
      }
    }else{
      prevSpan = null;
    }
  }

  function init(){
    if(rafStarted) return;
    rafStarted = true;
    requestAnimationFrame(frameLoop);
  }

  if(document.readyState === "loading"){
    document.addEventListener("DOMContentLoaded", init, { once: true });
  }else{
    init();
  }
})();
