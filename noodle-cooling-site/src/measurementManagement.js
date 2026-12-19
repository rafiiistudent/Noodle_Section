export function parseObservationTemperature(value) {
  const text = String(value).trim();
  if (!/^-?\d+(?:\.\d{1,4})?$/.test(text)) return null;
  const temperature = Number(text);
  return Number.isFinite(temperature) ? temperature : null;
}

export function updateSessionMeasurementTemperature(session, time, temperature) {
  const update = measurements => measurements.map(point =>
    point.time === time ? { ...point, temperature } : point
  );
  session.rawMeasurements = update(session.rawMeasurements);
  session.fittingMeasurements = update(session.fittingMeasurements);
  session.measurements = session.fittingMeasurements;
}

export function removeSessionMeasurement(session, time) {
  const remove = measurements => {
    const remaining = [...measurements];
    const index = remaining.findIndex(point => point.time === time);
    if (index !== -1) remaining.splice(index, 1);
    return remaining;
  };
  session.rawMeasurements = remove(session.rawMeasurements);
  session.fittingMeasurements = remove(session.fittingMeasurements);
  session.measurements = session.fittingMeasurements;
}
