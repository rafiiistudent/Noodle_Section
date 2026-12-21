export function findActualTargetObservation(rawMeasurements, targetTemp) {
  if (!Array.isArray(rawMeasurements) || !Number.isFinite(targetTemp)) {
    throw new TypeError('Raw measurements and a finite target temperature are required.');
  }
  return rawMeasurements.find(point => point.time > 0 && point.temperature <= targetTemp) || null;
}

export function selectForecastMeasurements(fittingMeasurements, actualTargetTime) {
  if (!Array.isArray(fittingMeasurements) ||
      (actualTargetTime !== null && !Number.isFinite(actualTargetTime))) {
    throw new TypeError('Fitting measurements and a valid actual target time are required.');
  }
  return actualTargetTime === null
    ? fittingMeasurements
    : fittingMeasurements.filter(point => point.time < actualTargetTime);
}
