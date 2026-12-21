/**
 * Noodle Cooling Predictor - mathematical engine
 * Newton's Law of Cooling with two estimators:
 * 1) Log-linear regression constrained through the origin.
 * 2) Nonlinear least squares over k > 0, optimized in log(k).
 */

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function assertNumber(value, label) {
  if (!isFiniteNumber(value)) {
    throw new TypeError(`${label} harus berupa angka finite.`);
  }
}

export function validateExperiment({ initialTemp, roomTemp, measurements }) {
  assertNumber(initialTemp, 'Suhu awal');
  assertNumber(roomTemp, 'Suhu ruangan');

  if (initialTemp <= roomTemp) {
    throw new RangeError('Suhu awal harus lebih tinggi daripada suhu ruangan.');
  }
  if (!Array.isArray(measurements) || measurements.length < 3) {
    throw new RangeError('Minimal diperlukan tiga pengukuran setelah waktu awal.');
  }

  let previousTime = 0;
  const normalized = measurements.map((item, index) => {
    if (!item || typeof item !== 'object') {
      throw new TypeError(`Data pengukuran ${index + 1} tidak valid.`);
    }
    const { time, temperature } = item;
    assertNumber(time, `Waktu pengukuran ${index + 1}`);
    assertNumber(temperature, `Suhu pengukuran ${index + 1}`);

    if (time <= previousTime) {
      throw new RangeError('Waktu pengukuran harus meningkat dan tidak boleh duplikat.');
    }
    if (temperature <= roomTemp || temperature >= initialTemp) {
      throw new RangeError('Suhu pengukuran harus berada di antara suhu ruangan dan suhu awal.');
    }
    previousTime = time;
    return { time, temperature };
  });

  return { initialTemp, roomTemp, measurements: normalized };
}

export function predictTemperature({ initialTemp, roomTemp, coolingConstant, time }) {
  assertNumber(initialTemp, 'Suhu awal');
  assertNumber(roomTemp, 'Suhu ruangan');
  assertNumber(coolingConstant, 'Konstanta pendinginan');
  assertNumber(time, 'Waktu');

  if (initialTemp <= roomTemp || coolingConstant <= 0 || time < 0) {
    throw new RangeError('Parameter prediksi tidak valid.');
  }

  return roomTemp + (initialTemp - roomTemp) * Math.exp(-coolingConstant * time);
}

export function estimateCoolingConstantLinear(config) {
  const data = validateExperiment(config);
  const { initialTemp, roomTemp, measurements } = data;
  const initialDifference = initialTemp - roomTemp;
  let numerator = 0;
  let denominator = 0;

  for (const { time, temperature } of measurements) {
    const y = Math.log((temperature - roomTemp) / initialDifference);
    numerator += time * y;
    denominator += time ** 2;
  }

  const k = -numerator / denominator;
  if (!Number.isFinite(k) || k <= 0) {
    throw new RangeError('Estimasi konstanta pendinginan Linear tidak valid. Periksa urutan dan nilai suhu.');
  }
  return k;
}

function calculateSSE(config, k) {
  let sse = 0;
  for (const { time, temperature } of config.measurements) {
    const predicted = predictTemperature({
      initialTemp: config.initialTemp,
      roomTemp: config.roomTemp,
      coolingConstant: k,
      time
    });
    const residual = temperature - predicted;
    sse += residual ** 2;
  }
  return sse;
}

function goldenSectionMinimize(fn, left, right, tolerance = 1e-12, maxIterations = 400) {
  const ratio = (Math.sqrt(5) - 1) / 2;
  let x1 = right - ratio * (right - left);
  let x2 = left + ratio * (right - left);
  let f1 = fn(x1);
  let f2 = fn(x2);

  for (let iteration = 0; iteration < maxIterations && Math.abs(right - left) > tolerance; iteration++) {
    if (f1 <= f2) {
      right = x2;
      x2 = x1;
      f2 = f1;
      x1 = right - ratio * (right - left);
      f1 = fn(x1);
    } else {
      left = x1;
      x1 = x2;
      f1 = f2;
      x2 = left + ratio * (right - left);
      f2 = fn(x2);
    }
  }
  return (left + right) / 2;
}

export function estimateCoolingConstantNLS(config) {
  const data = validateExperiment(config);
  const initialGuess = estimateCoolingConstantLinear(data);
  const center = Math.log(initialGuess);
  const objective = logK => {
    const k = Math.exp(logK);
    return Number.isFinite(k) && k > 0 ? calculateSSE(data, k) : Infinity;
  };

  let bracket = null;
  let span = 2;
  const intervals = 240;

  for (let expansion = 0; expansion < 14; expansion++) {
    let bestIndex = -1;
    let bestValue = Infinity;
    for (let i = 0; i <= intervals; i++) {
      const x = center - span + (2 * span * i) / intervals;
      const value = objective(x);
      if (value < bestValue) {
        bestValue = value;
        bestIndex = i;
      }
    }
    if (bestIndex > 0 && bestIndex < intervals) {
      const step = (2 * span) / intervals;
      const left = center - span + (bestIndex - 1) * step;
      const right = center - span + (bestIndex + 1) * step;
      bracket = [left, right];
      break;
    }
    span *= 2;
  }

  if (!bracket) {
    throw new RangeError('Optimasi NLS gagal menemukan rentang minimum.');
  }

  const k = Math.exp(goldenSectionMinimize(objective, bracket[0], bracket[1]));
  if (!Number.isFinite(k) || k <= 0) {
    throw new RangeError('Estimasi konstanta pendinginan NLS tidak valid.');
  }
  return k;
}

export function calculateModelError({ initialTemp, roomTemp, coolingConstant, measurements }) {
  if (!Array.isArray(measurements) || measurements.length === 0) {
    throw new RangeError('Data pengukuran untuk evaluasi kosong.');
  }
  assertNumber(initialTemp, 'Suhu awal');
  assertNumber(roomTemp, 'Suhu ruangan');
  assertNumber(coolingConstant, 'Konstanta pendinginan');
  if (initialTemp <= roomTemp || coolingConstant <= 0) {
    throw new RangeError('Parameter model tidak valid.');
  }

  let absoluteSum = 0;
  let squaredSum = 0;
  let previousTime = 0;
  for (const [index, item] of measurements.entries()) {
    if (!item || typeof item !== 'object') {
      throw new TypeError(`Data pengukuran ${index + 1} tidak valid.`);
    }
    const { time, temperature } = item;
    assertNumber(time, `Waktu pengukuran ${index + 1}`);
    assertNumber(temperature, `Suhu pengukuran ${index + 1}`);
    if (time <= previousTime) {
      throw new RangeError('Waktu pengukuran harus meningkat dan tidak boleh duplikat.');
    }
    if (temperature <= roomTemp || temperature >= initialTemp) {
      throw new RangeError('Suhu pengukuran harus berada di antara suhu ruangan dan suhu awal.');
    }
    previousTime = time;

    const predicted = predictTemperature({ initialTemp, roomTemp, coolingConstant, time });
    const error = temperature - predicted;
    absoluteSum += Math.abs(error);
    squaredSum += error ** 2;
    if (!Number.isFinite(absoluteSum) || !Number.isFinite(squaredSum)) {
      throw new RangeError('Metrik error model tidak dapat dihitung sebagai angka finite.');
    }
  }
  const result = {
    mae: absoluteSum / measurements.length,
    rmse: Math.sqrt(squaredSum / measurements.length),
    sse: squaredSum,
    count: measurements.length
  };
  if (![result.mae, result.rmse, result.sse].every(Number.isFinite)) {
    throw new RangeError('Metrik error model tidak dapat dihitung sebagai angka finite.');
  }
  return result;
}

export function calculateTargetTime({ initialTemp, roomTemp, coolingConstant, targetTemp }) {
  assertNumber(initialTemp, 'Suhu awal');
  assertNumber(roomTemp, 'Suhu ruangan');
  assertNumber(coolingConstant, 'Konstanta pendinginan');
  assertNumber(targetTemp, 'Suhu target');

  if (initialTemp <= roomTemp || coolingConstant <= 0) {
    throw new RangeError('Parameter model tidak valid.');
  }
  if (targetTemp <= roomTemp) {
    throw new RangeError('Suhu target harus lebih tinggi daripada suhu ruangan.');
  }
  if (targetTemp > initialTemp) {
    throw new RangeError('Suhu target tidak boleh lebih tinggi daripada suhu awal.');
  }
  if (targetTemp === initialTemp) return 0;

  return -Math.log((targetTemp - roomTemp) / (initialTemp - roomTemp)) / coolingConstant;
}

export function calculateTargetProgress({ initialTemp, targetTemp, currentTemp }) {
  assertNumber(initialTemp, 'Suhu awal');
  assertNumber(targetTemp, 'Suhu target');
  assertNumber(currentTemp, 'Suhu sekarang');
  if (targetTemp >= initialTemp) {
    throw new RangeError('Suhu target harus lebih rendah daripada suhu awal.');
  }
  return Math.max(0, Math.min(1, (initialTemp - currentTemp) / (initialTemp - targetTemp)));
}

export function calculateRemainingTime({ targetTime, currentTime }) {
  assertNumber(targetTime, 'Waktu target');
  assertNumber(currentTime, 'Waktu sekarang');
  if (targetTime < 0 || currentTime < 0) throw new RangeError('Waktu tidak boleh negatif.');
  return Math.max(0, targetTime - currentTime);
}

export function compareEstimators(config) {
  const data = validateExperiment(config);
  const methods = {
    linear: estimateCoolingConstantLinear(data),
    nls: estimateCoolingConstantNLS(data)
  };
  return Object.fromEntries(Object.entries(methods).map(([method, coolingConstant]) => [
    method,
    {
      coolingConstant,
      ...calculateModelError({ ...data, coolingConstant })
    }
  ]));
}

export function createCoolingModel({ initialTemp, roomTemp, measurements, method = 'nls' }) {
  const config = validateExperiment({ initialTemp, roomTemp, measurements });
  if (!['linear', 'nls'].includes(method)) {
    throw new RangeError('Metode harus "linear" atau "nls".');
  }

  const coolingConstant = method === 'linear'
    ? estimateCoolingConstantLinear(config)
    : estimateCoolingConstantNLS(config);
  const calibrationError = calculateModelError({ ...config, coolingConstant });

  return {
    initialTemp,
    roomTemp,
    method,
    coolingConstant,
    calibrationError,
    predictTemperature: time => predictTemperature({ initialTemp, roomTemp, coolingConstant, time }),
    calculateTargetTime: targetTemp => calculateTargetTime({ initialTemp, roomTemp, coolingConstant, targetTemp }),
    calculateRemainingTime
  };
}

export function getTargetStatus({ targetTime, currentTime, targetTemp, lastMeasuredTemp }) {
  assertNumber(targetTime, 'Waktu target');
  assertNumber(currentTime, 'Waktu sekarang');
  assertNumber(targetTemp, 'Suhu target');
  assertNumber(lastMeasuredTemp, 'Suhu terakhir');
  if (targetTime < 0 || currentTime < 0) throw new RangeError('Waktu tidak boleh negatif.');
  if (lastMeasuredTemp <= targetTemp) return 'target_observed_reached';
  if (currentTime >= targetTime) return 'estimated_target_time_passed_verify_temperature';
  return 'cooling_in_progress';
}
