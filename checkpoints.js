"use strict";

const CAMP_INTERVAL = 10000;
const CHECKPOINT_KEY = "dusk-run-overnight-camp";

function campDistanceLabel(distance, nextCamp) {
  const remaining = Math.max(0, nextCamp - distance);
  if (remaining === 0) return "CLEARING AHEAD";
  return remaining < 1000 ? `${remaining} m` : `${(remaining / 1000).toFixed(2)} km`;
}

function trailNight(progress, dayStart) {
  const fraction = Math.max(0, Math.min(1, (progress - dayStart) / (CAMP_INTERVAL * 52)));
  const fade = 1 - (1 - fraction) ** 3;
  const opening = dayStart > 0 ? .035 : .17;
  return opening + (1 - opening) * fade;
}

function loadCheckpoint(storageValue) {
  try {
    const data = JSON.parse(storageValue);
    const run = data?.run;
    if (data?.version !== 1 || typeof data.name !== "string" || !Array.isArray(run?.segments) ||
      !Number.isInteger(run.current) || !run.segments[run.current]?.sections?.length ||
      !Number.isFinite(run.progress) || !Number.isInteger(run.distance) || run.distance < CAMP_INTERVAL ||
      !Number.isInteger(run.nextCamp) || run.nextCamp <= run.distance) return null;
    return data;
  } catch {
    return null;
  }
}
