// Live camera & MediaPipe hand landmark loop for Jarvis
(function(){
  const MIN_DIST = 0.04;
  const MAX_DIST = 0.55;
  let rafId = null;
  let lastVideoTime = -1;
  let prevTwoHandSpan = null;

  function getHandSpan(hands){
    if(!hands || hands.length < 2) return null;
    // Use wrist (0) or middle MCP (9) across left and right hands
    const a = hands[0][9] || hands[0][0];
    const b = hands[1][9] || hands[1][0];
    if(!a || !b) return null;
    const raw = Math.hypot(a.x - b.x, a.y - b.y);
    return Math.max(MIN_DIST, Math.min(MAX_DIST, raw));
  }

  async function processFrame(){
    rafId = requestAnimationFrame(processFrame);
    const camEl = document.getElementById("cam");
    const eyesOn = typeof state !== "undefined" ? !!state.eyes : document.body.classList.contains("eyes");
    const handsOn = typeof handEnabled !== "undefined" ? !!handEnabled : (typeof state !== "undefined" ? !!state.hands : false);

    if(!eyesOn || !handsOn || !camEl || camEl.readyState < 2){
      prevTwoHandSpan = null;
      return;
    }

    if(typeof ensureHandLandmarker === "function"){
      try{ await ensureHandLandmarker(); }catch(_){}
    }
    const lmModel = typeof handLandmarker !== "undefined" ? handLandmarker : null;
    if(!lmModel || typeof lmModel.detectForVideo !== "function") return;

    if(camEl.currentTime === lastVideoTime) return;
    lastVideoTime = camEl.currentTime;

    let res = null;
    try{
      res = lmModel.detectForVideo(camEl, performance.now());
    }catch(_){
      return;
    }

    const hands = (res && res.landmarks) || [];
    if(hands.length >= 2){
      const span = getHandSpan(hands);
      if(span !== null){
        if(typeof prevTwoHandSpan === "number" && typeof window.onTwoHandResize === "function"){
          // Positive delta when hands spread apart, negative when brought closer
          const delta = (span - prevTwoHandSpan) * 3.4;
          window.onTwoHandResize(delta);
        }
        prevTwoHandSpan = span;
      }
    }else{
      prevTwoHandSpan = null;
    }
  }

  window.startJarvisCameraGestureLoop = function(){
    if(rafId !== null) return;
    rafId = requestAnimationFrame(processFrame);
  };

  window.startJarvisCameraGestureLoop();
})();
