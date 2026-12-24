import { parseObservationTemperature } from './measurementManagement.js';

export function validateTargetTemperature(rawValue, roomTemp, initialTemp) {
  if (!Number.isFinite(roomTemp) || !Number.isFinite(initialTemp) || roomTemp >= initialTemp) {
    throw new TypeError('Experiment temperatures are not valid.');
  }

  const targetTemp = parseObservationTemperature(rawValue);
  if (targetTemp === null) {
    throw new TypeError('Enter a valid temperature with no more than four decimal places.');
  }
  if (targetTemp <= roomTemp) {
    throw new RangeError('Target temperature must be higher than room temperature.');
  }
  if (targetTemp >= initialTemp) {
    throw new RangeError('Target temperature must be lower than initial temperature.');
  }
  return targetTemp;
}

export function setSessionTargetTemperature(session, rawValue) {
  if (!session || typeof session !== 'object') {
    throw new TypeError('An active experiment session is required.');
  }
  const targetTemp = validateTargetTemperature(rawValue, session.roomTemp, session.initialTemp);
  session.targetTemp = targetTemp;
  return targetTemp;
}
