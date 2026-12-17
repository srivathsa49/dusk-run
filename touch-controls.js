"use strict";

function swipeDirection(dx, dy) {
  const horizontal = Math.abs(dx);
  const vertical = Math.abs(dy);
  if (Math.max(horizontal, vertical) < 24) return null;
  if (horizontal >= vertical * 1.25) return dx < 0 ? "left" : "right";
  if (vertical >= horizontal * 1.25) return dy < 0 ? "jump" : "slide";
  return null;
}

function bindTrailSwipes(canvas, isRunning, perform, release) {
  const input = "trail-swipe";
  let swipe = null;
  canvas.addEventListener("pointerdown", event => {
    if (event.pointerType === "mouse" || !event.isPrimary || swipe || !isRunning()) return;
    swipe = { id: event.pointerId, x: event.clientX, y: event.clientY, started: event.timeStamp, fired: false, moved: false };
    canvas.setPointerCapture(event.pointerId);
  });
  function move(event) {
    if (swipe?.id !== event.pointerId || swipe.fired || !isRunning()) return;
    if (Math.hypot(event.clientX - swipe.x, event.clientY - swipe.y) >= 12) swipe.moved = true;
    const direction = swipeDirection(event.clientX - swipe.x, event.clientY - swipe.y);
    if (!direction) return;
    swipe.fired = true;
    perform[direction](input);
  }
  function cancel(event) {
    if (swipe?.id !== event.pointerId) return;
    swipe = null;
    release(input);
  }
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", event => {
    move(event);
    if (swipe?.id === event.pointerId && !swipe.moved && event.timeStamp - swipe.started < 450 && isRunning()) {
      perform.tap?.(input);
    }
    cancel(event);
  });
  canvas.addEventListener("pointercancel", cancel);
  canvas.addEventListener("lostpointercapture", cancel);
  return () => {
    swipe = null;
    release(input);
  };
}
