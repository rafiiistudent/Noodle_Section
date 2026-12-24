export function shouldTriggerTargetAlarm({
  elapsedSeconds,
  targetTimeMinutes,
  actualTargetTimeMinutes = null,
  alreadyTriggered = false
}) {
  return !alreadyTriggered &&
    actualTargetTimeMinutes === null &&
    Number.isFinite(elapsedSeconds) &&
    elapsedSeconds >= 0 &&
    Number.isFinite(targetTimeMinutes) &&
    targetTimeMinutes > 0 &&
    elapsedSeconds >= targetTimeMinutes * 60;
}

export function buildTargetNotificationContent({
  predictedTargetTimeMinutes,
  formattedTimeText,
  formattedTargetTemp
}) {
  const targetTimeText = Number.isFinite(predictedTargetTimeMinutes) && formattedTimeText
    ? `Target time ${formattedTimeText}`
    : 'Target time';
  return {
    title: 'Noodle Cooling Predictor',
    body: `Estimated ${targetTimeText} at ${formattedTargetTemp}°C has arrived. Check the actual food temperature with a thermometer.`
  };
}
