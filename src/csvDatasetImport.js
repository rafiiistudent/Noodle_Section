import { parseObservationTemperature } from './measurementManagement.js';

function parseCsvRows(text) {
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('Berkas CSV kosong.');
  }

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];

    if (inQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (character === '"') {
      if (field.length !== 0) throw new Error('Berkas CSV memiliki tanda kutip yang tidak valid.');
      inQuotes = true;
    } else if (character === ',') {
      row.push(field);
      field = '';
    } else if (character === '\n' || character === '\r') {
      row.push(field);
      if (row.some(value => value.trim() !== '')) rows.push(row);
      row = [];
      field = '';
      if (character === '\r' && text[index + 1] === '\n') index += 1;
    } else {
      field += character;
    }
  }

  if (inQuotes) throw new Error('Berkas CSV memiliki tanda kutip yang tidak berpasangan.');
  row.push(field);
  if (row.some(value => value.trim() !== '')) rows.push(row);
  return rows;
}

function readTemperature(value, label, rowNumber) {
  const text = value?.trim() ?? '';
  const temperature = parseObservationTemperature(text);
  if (temperature === null) {
    throw new Error(`Baris ${rowNumber}: ${label} harus berupa suhu valid dengan maksimal empat desimal.`);
  }
  return temperature;
}

function readNumber(value, label, rowNumber) {
  const text = value?.trim() ?? '';
  const number = text === '' ? NaN : Number(text);
  if (!Number.isFinite(number)) {
    throw new Error(`Baris ${rowNumber}: ${label} harus berupa angka valid.`);
  }
  return number;
}

function firstValue(record, columnNames) {
  for (const column of columnNames) {
    const value = record[column]?.trim();
    if (value) return value;
  }
  return '';
}

function readMetadata(record, aliases, label, rowNumber) {
  const value = firstValue(record, aliases);
  return value ? readTemperature(value, label, rowNumber) : null;
}

function setConsistentMetadata(group, key, value, label, rowNumber) {
  if (value === null) return;
  if (group[key] !== null && group[key] !== value) {
    throw new Error(`Baris ${rowNumber}: nilai ${label} tidak konsisten dalam satu dataset.`);
  }
  group[key] = value;
}

export function parseCsvDatasets(text) {
  const rows = parseCsvRows(text.replace(/^\uFEFF/, ''));
  const headers = rows.shift().map(header => header.trim().toLowerCase());
  if (!headers.length || headers.some(header => !header)) {
    throw new Error('Baris header CSV tidak valid.');
  }
  if (new Set(headers).size !== headers.length) {
    throw new Error('Berkas CSV memiliki nama kolom duplikat.');
  }

  const hasColumn = name => headers.includes(name);
  if (!hasColumn('time_min') || !hasColumn('temperature_c')) {
    throw new Error('CSV harus memiliki kolom time_min dan temperature_c.');
  }

  const groupingColumn = ['dataset_id', 'experiment_name', 'dataset_name'].find(hasColumn);
  const groups = new Map();
  const seriesIndex = headers.indexOf('series');

  rows.forEach((values, index) => {
    const rowNumber = index + 2;
    if (values.length > headers.length && values.slice(headers.length).some(value => value.trim())) {
      throw new Error(`Baris ${rowNumber}: jumlah kolom melebihi header CSV.`);
    }
    const record = Object.fromEntries(headers.map((header, columnIndex) => [
      header,
      values[columnIndex] ?? ''
    ]));

    if (seriesIndex !== -1 && record.series.trim().toLowerCase() !== 'actual') return;

    const groupKey = groupingColumn
      ? record[groupingColumn].trim() || 'Imported dataset'
      : 'Imported dataset';
    if (!groups.has(groupKey)) {
      groups.set(groupKey, {
        id: groupKey,
        label: firstValue(record, ['dataset_name', 'experiment_name', 'dataset_id']) || groupKey,
        initialTemp: null,
        roomTemp: null,
        targetTemp: null,
        observations: []
      });
    }
    const group = groups.get(groupKey);
    const time = readNumber(record.time_min, 'time_min', rowNumber);
    if (time < 0) throw new Error(`Baris ${rowNumber}: waktu tidak boleh negatif.`);
    const temperature = readTemperature(record.temperature_c, 'temperature_c', rowNumber);

    setConsistentMetadata(
      group,
      'initialTemp',
      readMetadata(record, ['initial_temp_c', 'initial_temperature_c'], 'suhu awal', rowNumber),
      'suhu awal',
      rowNumber
    );
    setConsistentMetadata(
      group,
      'roomTemp',
      readMetadata(
        record,
        ['room_temp_c', 'room_temperature_model_c', 'ambient_temperature_c'],
        'suhu ruangan',
        rowNumber
      ),
      'suhu ruangan',
      rowNumber
    );
    setConsistentMetadata(
      group,
      'targetTemp',
      readMetadata(record, ['target_temp_c', 'target_temperature_c'], 'suhu target', rowNumber),
      'suhu target',
      rowNumber
    );
    group.observations.push({ time, temperature, rowNumber });
  });

  if (!groups.size) throw new Error('CSV tidak memiliki baris pengukuran aktual untuk diimpor.');

  return [...groups.values()].map(group => {
    const observations = group.observations.sort((left, right) => left.time - right.time);
    if (observations.length === 0) {
      throw new Error(`Dataset "${group.label}" tidak memiliki pengukuran aktual.`);
    }
    if (observations[0].time !== 0) {
      throw new Error(`Dataset "${group.label}" harus memiliki pengukuran awal pada time_min 0.`);
    }
    if (observations.filter(point => point.time === 0).length !== 1) {
      throw new Error(`Dataset "${group.label}" harus memiliki tepat satu pengukuran pada time_min 0.`);
    }

    const initialTemp = group.initialTemp ?? observations[0].temperature;
    const roomTemp = group.roomTemp;
    const targetTemp = group.targetTemp;
    if (roomTemp === null || targetTemp === null) {
      throw new Error(`Dataset "${group.label}" harus menyertakan room_temp_c dan target_temp_c.`);
    }
    if (initialTemp <= roomTemp) {
      throw new Error(`Dataset "${group.label}": suhu awal harus lebih tinggi daripada suhu ruangan.`);
    }
    if (targetTemp <= roomTemp || targetTemp >= initialTemp) {
      throw new Error(`Dataset "${group.label}": suhu target harus berada di antara suhu ruangan dan suhu awal.`);
    }
    if (observations[0].temperature !== initialTemp) {
      throw new Error(`Dataset "${group.label}": suhu pada time_min 0 harus sama dengan suhu awal.`);
    }

    for (let index = 1; index < observations.length; index += 1) {
      const point = observations[index];
      if (point.time === observations[index - 1].time) {
        throw new Error(`Baris ${point.rowNumber}: time_min duplikat dalam dataset "${group.label}".`);
      }
      if (point.temperature <= roomTemp || point.temperature >= initialTemp) {
        throw new Error(`Baris ${point.rowNumber}: temperature_c harus berada di antara suhu ruangan dan suhu awal.`);
      }
    }

    const rawMeasurements = observations.map(({ time, temperature }) => ({
      time,
      temperature,
      ambientTemperature: roomTemp
    }));
    return {
      id: group.id,
      name: group.label.slice(0, 60),
      initialTemp,
      roomTemp,
      targetTemp,
      rawMeasurements,
      fittingMeasurements: rawMeasurements.slice(1),
      observationCount: rawMeasurements.length
    };
  });
}
