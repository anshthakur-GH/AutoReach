/** Uniform integer in [min, max]. */
export function rand(min, max) {
  return Math.floor(min + Math.random() * (max - min + 1));
}

/**
 * Skewed draw across [min, max]: most values cluster low, with a long tail.
 * A uniform distribution is itself a detectable signature - real humans produce
 * many short gaps and occasional long ones.
 */
export function skewed(min, max, exponent = 1.8) {
  return Math.floor(min + (max - min) * Math.pow(Math.random(), exponent));
}

export function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function chance(p) {
  return Math.random() < p;
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Interruptible sleep. Polls `shouldStop()` every second so a STOP file or a
 * Ctrl-C flag takes effect during a 2-minute gap instead of after it.
 */
export async function sleepUnlessStopped(ms, shouldStop) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (shouldStop && (await shouldStop())) return false;
    await sleep(Math.min(1000, deadline - Date.now()));
  }
  return true;
}

export function humanDelay(settings) {
  const [lo, hi] = settings.delayBetweenPeopleMs;
  return skewed(lo, hi);
}

export function longPauseDelay(settings) {
  const [lo, hi] = settings.longPauseMs;
  return rand(lo, hi);
}

export function typingDelay(settings) {
  const [lo, hi] = settings.typingDelayMs;
  return rand(lo, hi);
}

export function scrollPause(settings) {
  const [lo, hi] = settings.scrollPauseMs;
  return rand(lo, hi);
}

export function dwell(settings) {
  const [lo, hi] = settings.dwellAfterLoadMs;
  return rand(lo, hi);
}

/**
 * Today's cap. New installs ramp up over the first days rather than jumping
 * straight to the steady-state number - a sudden behaviour change is itself
 * an anomaly, even when the destination number is modest.
 */
export function capForDay(settings, dayIndex) {
  const ramp = settings.rampSchedule || [];
  if (dayIndex < ramp.length) return Math.min(ramp[dayIndex], settings.dailyCap);
  return settings.dailyCap;
}

export function sessionWindowMs(settings) {
  const [lo, hi] = settings.sessionWindowMin;
  return rand(lo, hi) * 60 * 1000;
}
