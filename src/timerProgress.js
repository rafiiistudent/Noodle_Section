export const AUTO_SCALE_STEPS_MINUTES = [20, 30, 45, 60, 90, 120, 180, 240, 360];
export const DEFAULT_TIMER_SCALE_MINUTES = 20;

export function resolveAutoScaleMinutes(elapsedMinutes) {
  const safeMinutes = Number.isFinite(elapsedMinutes) && elapsedMinutes > 0 ? elapsedMinutes : 0;
  for (const step of AUTO_SCALE_STEPS_MINUTES) {
    if (safeMinutes <= step) return step;
  }
  return Math.ceil(safeMinutes / 60) * 60;
}

export function formatScaleDuration(totalSeconds) {
  const safe = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const pad = value => String(value).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function calculateTimerProgress({
  elapsedSeconds = 0,
  predictedTargetMinutes = null,
  actualTargetMinutes = null
} = {}) {
  const safeElapsed = Number.isFinite(elapsedSeconds) && elapsedSeconds > 0 ? elapsedSeconds : 0;
  const elapsedMinutes = safeElapsed / 60;

  if (Number.isFinite(actualTargetMinutes) && actualTargetMinutes > 0) {
    const scaleSeconds = actualTargetMinutes * 60;
    return {
      source: 'target_reached',
      scaleMinutes: actualTargetMinutes,
      scaleSeconds,
      percent: 100,
      displayPercent: 100,
      overScale: false,
      overSeconds: 0,
      targetReached: true,
      expanded: actualTargetMinutes > DEFAULT_TIMER_SCALE_MINUTES,
      label: `Target reached · ${formatScaleDuration(scaleSeconds)}`
    };
  }

  if (Number.isFinite(predictedTargetMinutes) && predictedTargetMinutes > 0) {
    const predictedSeconds = predictedTargetMinutes * 60;
    if (safeElapsed <= predictedSeconds) {
      const rawPercent = (safeElapsed / predictedSeconds) * 100;
      return {
        source: 'predicted',
        scaleMinutes: predictedTargetMinutes,
        scaleSeconds: predictedSeconds,
        percent: Math.min(100, rawPercent),
        displayPercent: Math.round(rawPercent),
        overScale: false,
        overSeconds: 0,
        targetReached: false,
        expanded: predictedTargetMinutes > DEFAULT_TIMER_SCALE_MINUTES,
        label: `Auto · est. target ${formatScaleDuration(predictedSeconds)}`
      };
    }

    const scaleMinutes = resolveAutoScaleMinutes(elapsedMinutes);
    const scaleSeconds = scaleMinutes * 60;
    const rawPercent = (safeElapsed / scaleSeconds) * 100;
    return {
      source: 'auto_past_prediction',
      scaleMinutes,
      scaleSeconds,
      percent: Math.min(100, rawPercent),
      displayPercent: Math.round(rawPercent),
      overScale: true,
      overSeconds: safeElapsed - predictedSeconds,
      targetReached: false,
      expanded: scaleMinutes > DEFAULT_TIMER_SCALE_MINUTES,
      label: `Est. passed · scale ${formatScaleDuration(scaleSeconds)}`
    };
  }

  const scaleMinutes = resolveAutoScaleMinutes(elapsedMinutes);
  const scaleSeconds = scaleMinutes * 60;
  const rawPercent = (safeElapsed / scaleSeconds) * 100;
  const expanded = scaleMinutes > DEFAULT_TIMER_SCALE_MINUTES;

  return {
    source: 'auto',
    scaleMinutes,
    scaleSeconds,
    percent: Math.min(100, rawPercent),
    displayPercent: Math.round(rawPercent),
    overScale: false,
    overSeconds: 0,
    targetReached: false,
    expanded,
    label: expanded
      ? `Auto · expanded to ${formatScaleDuration(scaleSeconds)}`
      : `Auto · 0–${formatScaleDuration(scaleSeconds)}`
  };
}
