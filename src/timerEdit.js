export function parseTimerInput(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = /^(\d{2}):(\d{2}):(\d{2})$/.exec(trimmed);
  if (!match) return null;

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);

  if (
    !Number.isInteger(hours) || hours < 0 || hours > 99 ||
    !Number.isInteger(minutes) || minutes < 0 || minutes > 59 ||
    !Number.isInteger(seconds) || seconds < 0 || seconds > 59
  ) {
    return null;
  }

  return hours * 3600 + minutes * 60 + seconds;
}

export function validateEditedTimerSeconds({ editedSeconds, lastMeasurementMinutes = 0 }) {
  if (!Number.isFinite(editedSeconds) || editedSeconds < 0) {
    return {
      valid: false,
      message: 'Masukkan waktu valid dalam format HH:MM:SS.'
    };
  }

  const minSeconds = Number.isFinite(lastMeasurementMinutes) && lastMeasurementMinutes > 0
    ? lastMeasurementMinutes * 60
    : 0;

  if (editedSeconds <= minSeconds) {
    return {
      valid: false,
      message: 'Waktu baru harus lebih besar daripada waktu pengukuran terakhir.'
    };
  }

  return { valid: true, message: '' };
}
