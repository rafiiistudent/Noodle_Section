import {
  compareEstimators,
  createCoolingModel,
  calculateTargetProgress,
  calculateRemainingTime,
  getTargetStatus
} from './src/coolingModel.js';
import {
  findActualTargetObservation,
  selectForecastMeasurements
} from './src/temperatureDataset.js';
import {
  parseObservationTemperature,
  removeSessionMeasurement,
  updateSessionMeasurementTemperature
} from './src/measurementManagement.js';
import { parseCsvDatasets } from './src/csvDatasetImport.js';
import { calculateTimerProgress } from './src/timerProgress.js';
import {
  buildTargetNotificationContent,
  shouldTriggerTargetAlarm
} from './src/targetAlarm.js';
import { setSessionTargetTemperature } from './src/targetTemperature.js';
import { parseTimerInput, validateEditedTimerSeconds } from './src/timerEdit.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const TAB_STATE_KEY = 'noodleCoolingPredictor.tabState.v1';
const PAGE_NAMES = ['home', 'setup', 'measurement', 'dashboard', 'about'];

function readTabState() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(TAB_STATE_KEY) || 'null');
    if (!saved || typeof saved !== 'object') return null;
    const session = saved.session;
    const fittingMeasurements = Array.isArray(session?.fittingMeasurements)
      ? session.fittingMeasurements
      : session?.measurements;
    const rawMeasurements = Array.isArray(session?.rawMeasurements)
      ? session.rawMeasurements
      : session && Array.isArray(fittingMeasurements)
        ? [
            { time: 0, temperature: session.initialTemp },
            ...fittingMeasurements
          ]
        : null;
    const validSession = session &&
      typeof session.name === 'string' &&
      [session.initialTemp, session.roomTemp, session.targetTemp].every(Number.isFinite) &&
      Array.isArray(fittingMeasurements) &&
      fittingMeasurements.every(point =>
        point && Number.isFinite(point.time) && Number.isFinite(point.temperature)
      ) &&
      Array.isArray(rawMeasurements) &&
      rawMeasurements.every(point =>
        point && Number.isFinite(point.time) && Number.isFinite(point.temperature)
      );
    const restoredSession = validSession && !session.isImportedDataset && !session.datasetName
      ? {
          ...session,
          measurements: fittingMeasurements,
          fittingMeasurements,
          rawMeasurements
        }
      : null;
    const startedAt = restoredSession && Number.isFinite(saved.startedAt) ? saved.startedAt : null;
    return {
      page: PAGE_NAMES.includes(saved.page) ? saved.page : 'home',
      session: restoredSession,
      elapsedMs: restoredSession && Number.isFinite(saved.elapsedMs) && saved.elapsedMs >= 0 ? saved.elapsedMs : 0,
      startedAt,
      timerRunning: saved.timerRunning === true && startedAt !== null,
      targetAlarmTriggered: saved.targetAlarmTriggered === true,
      dashboardMethod: ['nls', 'linear', 'compare'].includes(saved.dashboardMethod)
        ? saved.dashboardMethod
        : 'compare'
    };
  } catch (error) {
    console.error("Could not restore this tab's saved experiment.", error);
    return null;
  }
}

const savedTabState = readTabState();
const state = {
  page: savedTabState?.page || 'home',
  session: savedTabState?.session || null,
  elapsedMs: savedTabState?.elapsedMs || 0,
  startedAt: savedTabState?.startedAt ?? null,
  timerInterval: null,
  timerRunning: savedTabState?.timerRunning || false,
  targetAlarmTriggered: savedTabState?.targetAlarmTriggered || false,
  dashboardMethod: savedTabState?.dashboardMethod || 'compare',
  editingMeasurementTime: null,
  userComparison: null,
  predictedTargetTime: null,
  actualTargetTime: null,
  targetStatus: null,
  predictionTimeError: null,
  dashboardModel: null,
  pendingCsvDatasets: []
};

function formatNumber(value, digits = 2) {
  return Number(value).toLocaleString('id-ID', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
function fmtClock(totalSeconds) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return [h,m,s].map(v => String(v).padStart(2,'0')).join(':');
}
function fmtMinutes(minutes) {
  const seconds = Math.max(0, Math.round(minutes * 60));
  return `${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`;
}
function formatObservationTemperature(value) {
  return Number(value).toLocaleString('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 4 });
}
function formatObservationError(value) {
  if (value === 0 || Object.is(value, -0)) return '0°C';
  return `${value > 0 ? '+' : ''}${formatObservationTemperature(value)}°C`;
}
function sessionFittingMeasurements(session = state.session) {
  return session?.fittingMeasurements || session?.measurements || [];
}
function sessionRawMeasurements(session = state.session) {
  if (!session) return [];
  if (Array.isArray(session.rawMeasurements)) return session.rawMeasurements;
  return [
    { time: 0, temperature: session.initialTemp },
    ...sessionFittingMeasurements(session)
  ];
}
function syncSessionMeasurements(session) {
  session.measurements = session.fittingMeasurements;
}
function notify(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => toast.classList.remove('show'), 2600);
}
const ALARM_AUDIO_SRC = './assets/audio/fire%20alarm.MP3';
let targetAlarmAudio = null;
let targetAlarmAudioUnlocked = false;
let targetAlarmAudioPlaying = false;
let activeTargetNotification = null;

function ensureTargetAlarmAudio() {
  if (typeof Audio === 'undefined') return null;
  if (!targetAlarmAudio) {
    targetAlarmAudio = new Audio(ALARM_AUDIO_SRC);
    targetAlarmAudio.preload = 'auto';
  }
  return targetAlarmAudio;
}

function prepareTargetAlarmAudio() {
  const audio = ensureTargetAlarmAudio();
  if (!audio) return;
  try {
    if (targetAlarmAudioUnlocked) {
      renderAlarmPermissionStatus();
      return;
    }
    const previousMuted = audio.muted;
    audio.muted = true;
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise.then(() => {
        audio.pause();
        audio.currentTime = 0;
        audio.muted = previousMuted;
        targetAlarmAudioUnlocked = true;
        renderAlarmPermissionStatus();
      }).catch(error => {
        audio.muted = previousMuted;
        console.warn('Target alarm audio could not be unlocked yet.', error);
        renderAlarmPermissionStatus();
      });
    } else {
      audio.pause();
      audio.currentTime = 0;
      audio.muted = previousMuted;
      targetAlarmAudioUnlocked = true;
      renderAlarmPermissionStatus();
    }
  } catch (error) {
    console.warn('Target alarm audio is unavailable in this browser.', error);
  }
}

function startTargetAlarmAudio() {
  if (targetAlarmAudioPlaying) return;
  const audio = ensureTargetAlarmAudio();
  if (!audio) return;
  try {
    audio.loop = true;
    audio.muted = false;
    audio.currentTime = 0;
    targetAlarmAudioPlaying = true;
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(error => {
        targetAlarmAudioPlaying = false;
        console.warn('Target alarm sound could not be played.', error);
      });
    }
  } catch (error) {
    targetAlarmAudioPlaying = false;
    console.warn('Target alarm sound could not be played.', error);
  }
}

function stopTargetAlarmAudio() {
  targetAlarmAudioPlaying = false;
  if (!targetAlarmAudio) return;
  try {
    targetAlarmAudio.pause();
    targetAlarmAudio.currentTime = 0;
    targetAlarmAudio.loop = false;
  } catch (error) {
    console.warn('Target alarm sound could not be stopped cleanly.', error);
  }
}

function closeActiveTargetNotification() {
  if (activeTargetNotification) {
    const currentNotification = activeTargetNotification;
    activeTargetNotification = null;
    try {
      currentNotification.close();
    } catch (_) {}
  }
  stopTargetAlarmAudio();
}

function renderAlarmPermissionStatus() {
  const bar = $('#alarmPermissionBar');
  const status = $('#alarmPermissionStatus');
  const button = $('#enableAlarmButton');
  if (!bar || !status || !button) return;

  if (!('Notification' in window)) {
    bar.dataset.state = 'unsupported';
    status.textContent = 'This browser does not support system notifications.';
    button.hidden = true;
    return;
  }

  const permission = Notification.permission;
  if (permission === 'denied') {
    bar.dataset.state = 'denied';
    status.textContent = 'Browser notification permission is blocked. Enable notifications in your browser site settings to receive target alerts.';
    button.hidden = true;
    return;
  }

  if (permission === 'granted') {
    if (targetAlarmAudioUnlocked) {
      bar.dataset.state = 'ready';
      status.textContent = 'System notifications and alarm sound are active.';
      button.hidden = true;
    } else {
      bar.dataset.state = 'needs-audio';
      status.textContent = 'Notifications are allowed. Click to activate alarm sound for this tab.';
      button.textContent = 'Activate alarm sound';
      button.hidden = false;
    }
    return;
  }

  bar.dataset.state = 'default';
  status.textContent = state.targetAlarmTriggered
    ? 'Target time arrived, but browser notification permission is not enabled. Enable notifications to receive system alerts.'
    : 'System notifications and alarm sound are not enabled yet.';
  button.textContent = 'Enable notifications & alarm';
  button.hidden = false;
}

function requestNotificationAndAlarmActivation() {
  prepareTargetAlarmAudio();
  if (!('Notification' in window)) {
    renderAlarmPermissionStatus();
    return;
  }
  if (Notification.permission === 'default') {
    Notification.requestPermission()
      .then(() => {
        renderAlarmPermissionStatus();
      })
      .catch(error => {
        console.warn('Notification permission request failed.', error);
        renderAlarmPermissionStatus();
      });
    return;
  }
  renderAlarmPermissionStatus();
}

function triggerTargetAlarm() {
  if (state.targetAlarmTriggered) return;
  state.targetAlarmTriggered = true;
  saveTabState();

  if (!state.session || !Number.isFinite(state.predictedTargetTime)) return;
  if (!('Notification' in window) || Notification.permission !== 'granted') {
    renderAlarmPermissionStatus();
    return;
  }

  const { title, body } = buildTargetNotificationContent({
    predictedTargetTimeMinutes: state.predictedTargetTime,
    formattedTimeText: fmtMinutes(state.predictedTargetTime),
    formattedTargetTemp: formatObservationTemperature(state.session.targetTemp)
  });

  closeActiveTargetNotification();

  try {
    const notification = new Notification(title, {
      body,
      requireInteraction: true
    });
    activeTargetNotification = notification;
    notification.addEventListener('close', () => {
      if (activeTargetNotification === notification) {
        activeTargetNotification = null;
      }
      stopTargetAlarmAudio();
    });
    notification.addEventListener('click', () => {
      window.focus();
      notification.close();
    });
    notification.addEventListener('error', error => {
      console.warn('System notification failed to display.', error);
      if (activeTargetNotification === notification) {
        activeTargetNotification = null;
      }
      stopTargetAlarmAudio();
      renderAlarmPermissionStatus();
    });
    startTargetAlarmAudio();
  } catch (error) {
    console.warn('System notification could not be created.', error);
    stopTargetAlarmAudio();
    renderAlarmPermissionStatus();
  }
}
function saveTabState() {
  try {
    sessionStorage.setItem(TAB_STATE_KEY, JSON.stringify({
      page: state.page,
      session: state.session,
      elapsedMs: state.elapsedMs,
      startedAt: state.startedAt,
      timerRunning: state.timerRunning,
      targetAlarmTriggered: state.targetAlarmTriggered,
      dashboardMethod: state.dashboardMethod
    }));
  } catch (error) {
    console.error("Could not save this tab's experiment.", error);
    notify('Sesi tidak dapat disimpan di tab ini. Periksa ruang penyimpanan browser.');
  }
}
let setupEntryRun = 0;
let setupEntryCleanup = null;
function runSetupEntryAnimation() {
  const stage = $('.receipt-grip');
  const form = $('#setupForm');
  const aside = $('.setup-aside');
  if (!stage || !form || !aside) return;

  if (setupEntryCleanup) setupEntryCleanup();
  const run = ++setupEntryRun;
  const prefersReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  form.setAttribute('inert', '');
  form.setAttribute('aria-busy', 'true');
  form.classList.add('is-locked');
  aside.classList.remove('is-revealed');
  stage.classList.remove('is-lifted');
  void stage.offsetWidth;

  const finish = event => {
    if (event && (event.target !== stage || event.animationName !== 'receipt-lift')) return;
    if (setupEntryCleanup) setupEntryCleanup();
    if (run !== setupEntryRun || state.page !== 'setup') return;
    form.removeAttribute('inert');
    form.removeAttribute('aria-busy');
    form.classList.remove('is-locked');
    aside.classList.add('is-revealed');
    $('#experimentName').focus({ preventScroll: true });
  };

  if (prefersReducedMotion) {
    stage.classList.add('is-lifted');
    finish();
    return;
  }

  stage.addEventListener('animationend', finish);
  const fallback = window.setTimeout(() => finish(), 1200);
  setupEntryCleanup = () => {
    stage.removeEventListener('animationend', finish);
    window.clearTimeout(fallback);
    setupEntryCleanup = null;
  };
  stage.classList.add('is-lifted');
}
function navigate(page) {
  const target = $(`#page-${page}`);
  if (!target) return;
  const stepper = $('#workflowStepper');
  if (stepper && ['setup', 'measurement', 'dashboard'].includes(page)) {
    const pageIntro = $('.page-intro', target);
    target.insertBefore(stepper, pageIntro ? pageIntro.nextSibling : target.firstChild);
  }
  if (page !== 'setup' && setupEntryCleanup) {
    setupEntryRun += 1;
    setupEntryCleanup();
    $('#setupForm').removeAttribute('inert');
    $('#setupForm').removeAttribute('aria-busy');
    $('#setupForm').classList.remove('is-locked');
  }
  if (page !== 'measurement' && timerEditState.active) {
    cancelTimerEdit();
  }
  hideTermBubble();
  state.page = page;
  saveTabState();
  document.body.classList.toggle('home-view', page === 'home');
  $$('.page').forEach(p => p.classList.toggle('active', p === target));
  updateProgressStepper(page);
  $$('.site-nav [data-page]').forEach(button => {
    const active = button.dataset.page === page;
    button.classList.toggle('is-active', active);
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (page === 'setup') {
    runSetupEntryAnimation();
  }
  if (page === 'measurement') {
    if (state.session) updateMeasurementPage();
    window.setTimeout(() => autoShowTermBubbleForPage('measurement'), 220);
  }
  if (page === 'dashboard') {
    renderDashboard();
    window.setTimeout(() => autoShowTermBubbleForPage('dashboard'), 220);
  }
}
function updateProgressStepper(page) {
  const steps = ['setup', 'measurement', 'dashboard'];
  const currentStep = steps.indexOf(page);
  if (currentStep < 0) return;

  $$('.stepper-item').forEach((item, index) => {
    item.classList.toggle('current', index === currentStep);
    item.classList.toggle('done', index < currentStep);
    item.setAttribute('aria-current', index === currentStep ? 'step' : 'false');
  });
  const trackFill = $('#stepperProgressFill');
  if (trackFill) {
    const widths = ['25%', '62%', '100%'];
    trackFill.style.width = widths[currentStep] || '25%';
  }
}
$$('[data-page]').forEach(button => button.addEventListener('click', () => navigate(button.dataset.page)));
$$('[data-go]').forEach(button => button.addEventListener('click', () => navigate(button.dataset.go)));

function setupValues() {
  return {
    name: $('#experimentName').value.trim(),
    initialTemp: Number($('#initialTemp').value),
    roomTemp: Number($('#roomTemp').value),
    targetTemp: Number($('#targetTemp').value)
  };
}
$('#setupForm').addEventListener('submit', e => {
  e.preventDefault();
  const v = setupValues();
  const error = $('#setupError');
  error.textContent = '';
  if (!v.name) { error.textContent = 'Masukkan nama eksperimen.'; return; }
  if (![v.initialTemp,v.roomTemp,v.targetTemp].every(Number.isFinite)) { error.textContent = 'Semua suhu harus berupa angka valid.'; return; }
  if (v.initialTemp <= v.roomTemp) { error.textContent = 'Suhu awal harus lebih tinggi daripada suhu ruangan.'; return; }
  if (v.targetTemp <= v.roomTemp || v.targetTemp >= v.initialTemp) { error.textContent = 'Suhu target harus berada di antara suhu ruangan dan suhu awal.'; return; }
  stopTimer();
  closeTimerEditor();
  state.dashboardMethod = 'compare';
  $('#chartMethod').value = state.dashboardMethod;
  const initialObservation = {
    time: 0,
    temperature: v.initialTemp,
    ambientTemperature: v.roomTemp
  };
  state.session = {
    ...v,
    measurements: [],
    fittingMeasurements: [],
    rawMeasurements: [initialObservation],
    createdAt: Date.now()
  };
  state.elapsedMs = 0;
  state.timerRunning = false;
  state.startedAt = null;
  closeActiveTargetNotification();
  state.targetAlarmTriggered = false;
  saveTabState();
  updateMeasurementPage();
  navigate('measurement');
  notify('Kondisi eksperimen tersimpan. Mulai timer untuk mencatat pengukuran.');
});

async function handleCsvFile(file) {
  state.pendingCsvDatasets = [];
  $('#csvImportPicker').hidden = true;
  $('#csvImportStatus').textContent = '';
  $('#csvImportStatus').dataset.error = 'false';
  if (!file) return;

  try {
    state.pendingCsvDatasets = parseCsvDatasets(await file.text());
    const select = $('#csvDatasetSelect');
    select.replaceChildren(...state.pendingCsvDatasets.map((dataset, index) => {
      const option = document.createElement('option');
      option.value = String(index);
      option.textContent = `${dataset.name} · ${dataset.observationCount} observations`;
      return option;
    }));
    $('#csvImportPicker').hidden = false;
    $('#csvImportStatus').textContent = `${file.name} loaded. Select a dataset and import it to this tab.`;
  } catch (error) {
    console.error('Could not parse the selected CSV dataset.', error);
    $('#csvImportStatus').textContent = error.message || 'CSV tidak dapat dibaca.';
    $('#csvImportStatus').dataset.error = 'true';
  }
}

$('#csvImportFile').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  event.target.value = '';
  await handleCsvFile(file);
});

const csvDropzone = $('#csvDropzone');
if (csvDropzone) {
  ['dragenter', 'dragover'].forEach(type => {
    csvDropzone.addEventListener(type, event => {
      event.preventDefault();
      csvDropzone.classList.add('is-dragover');
    });
  });
  ['dragleave', 'dragend', 'drop'].forEach(type => {
    csvDropzone.addEventListener(type, event => {
      event.preventDefault();
      csvDropzone.classList.remove('is-dragover');
    });
  });
  csvDropzone.addEventListener('drop', async event => {
    const file = event.dataTransfer?.files?.[0];
    if (file) await handleCsvFile(file);
  });
}

$('#downloadSampleCsv')?.addEventListener('click', () => {
  downloadCSV(
    'sample-noodle-cooling.csv',
    ['dataset_id', 'time_min', 'temperature_c', 'initial_temp_c', 'room_temp_c', 'target_temp_c'],
    [
      ['sample_noodles', 0, 90, 90, 28, 55],
      ['sample_noodles', 2, 81.5, 90, 28, 55],
      ['sample_noodles', 4, 74.2, 90, 28, 55],
      ['sample_noodles', 6, 68.0, 90, 28, 55],
      ['sample_noodles', 8, 62.6, 90, 28, 55]
    ]
  );
  notify('Sample CSV template downloaded.');
});

$('#importCsvDataset').addEventListener('click', () => {
  const dataset = state.pendingCsvDatasets[Number($('#csvDatasetSelect').value)];
  if (!dataset) {
    $('#csvImportStatus').textContent = 'Pilih dataset yang valid sebelum mengimpor.';
    $('#csvImportStatus').dataset.error = 'true';
    return;
  }
  if (state.session && !window.confirm('Importing this CSV will replace the active experiment in this tab. Continue?')) {
    return;
  }

  stopTimer();
  closeTimerEditor();
  state.dashboardMethod = 'compare';
  $('#chartMethod').value = 'compare';
  const rawMeasurements = dataset.rawMeasurements.map(point => ({ ...point }));
  const fittingMeasurements = rawMeasurements.slice(1);
  state.session = {
    name: dataset.name,
    initialTemp: dataset.initialTemp,
    roomTemp: dataset.roomTemp,
    targetTemp: dataset.targetTemp,
    measurements: fittingMeasurements,
    fittingMeasurements,
    rawMeasurements,
    createdAt: Date.now(),
    source: 'csv'
  };
  state.elapsedMs = rawMeasurements.at(-1).time * 60_000;
  state.timerRunning = false;
  state.startedAt = null;
  closeActiveTargetNotification();
  state.targetAlarmTriggered = false;
  state.pendingCsvDatasets = [];
  $('#csvImportPicker').hidden = true;
  $('#csvImportStatus').textContent = '';
  saveTabState();
  updateMeasurementPage();
  navigate('measurement');
  notify(`${dataset.observationCount} CSV observations imported.`);
});

function elapsedSeconds() {
  if (state.timerRunning && state.startedAt !== null) {
    return state.elapsedMs / 1000 + (Date.now() - state.startedAt) / 1000;
  }
  return state.elapsedMs / 1000;
}
function activeTimerProgressConfig(sec) {
  return {
    elapsedSeconds: sec,
    predictedTargetMinutes: state.predictedTargetTime,
    actualTargetMinutes: state.actualTargetTime
  };
}
const timerEditState = {
  active: false,
  wasRunning: false,
  previousElapsedMs: 0
};

function closeTimerEditor() {
  timerEditState.active = false;
  timerEditState.wasRunning = false;
  const form = $('#timerEditForm');
  const input = $('#timerEditInput');
  const error = $('#timerEditError');
  const display = $('#timerDisplay');
  if (form) form.hidden = true;
  if (input) input.removeAttribute('aria-invalid');
  if (error) error.textContent = '';
  if (display) display.setAttribute('aria-expanded', 'false');
}

function openTimerEditor() {
  if (!state.session || timerEditState.active) return;
  const form = $('#timerEditForm');
  const input = $('#timerEditInput');
  const error = $('#timerEditError');
  const display = $('#timerDisplay');
  if (!form || !input || !display) return;

  const currentSec = elapsedSeconds();
  timerEditState.active = true;
  timerEditState.wasRunning = state.timerRunning;
  timerEditState.previousElapsedMs = currentSec * 1000;

  if (state.timerRunning) {
    state.elapsedMs = currentSec * 1000;
    state.timerRunning = false;
    state.startedAt = null;
    stopTimerInterval();
    saveTabState();
  }

  input.value = fmtClock(currentSec);
  input.removeAttribute('aria-invalid');
  if (error) error.textContent = '';
  form.hidden = false;
  display.setAttribute('aria-expanded', 'true');
  paintTimer();
  input.focus();
  input.select();
}

function cancelTimerEdit() {
  if (!timerEditState.active) return;
  const shouldResume = timerEditState.wasRunning;
  const previousMs = timerEditState.previousElapsedMs;
  closeTimerEditor();
  state.elapsedMs = previousMs;
  if (shouldResume) {
    prepareTargetAlarmAudio();
    state.startedAt = Date.now();
    state.timerRunning = true;
    state.timerInterval = setInterval(tickTimer, 250);
  }
  saveTabState();
  paintTimer();
  if (state.session) updateUserCountdown();
}

function paintTimer() {
  const sec = elapsedSeconds();
  if (!timerEditState.active) {
    $('#timerDisplay').textContent = fmtClock(sec);
    $('#recordedTime').textContent = fmtClock(sec).slice(3);
  }
  $('#timerCard')?.classList.toggle('is-started', sec > 0 || timerEditState.active);
  const progressInfo = calculateTimerProgress(activeTimerProgressConfig(sec));
  $('#timerProgress').style.width = `${progressInfo.percent}%`;
  const progressBar = $('#timerProgressBar');
  const progressMeta = $('.timer-progress-meta');
  if (progressBar) {
    progressBar.classList.toggle('is-target-reached', progressInfo.targetReached);
    progressBar.classList.toggle('is-over-scale', progressInfo.overScale);
    progressBar.setAttribute('aria-valuenow', String(Math.round(progressInfo.percent)));
    progressBar.setAttribute('aria-valuetext', `${progressInfo.label}, ${progressInfo.displayPercent}%`);
  }
  if (progressMeta) {
    progressMeta.classList.toggle('is-target-reached', progressInfo.targetReached);
    progressMeta.classList.toggle('is-over-scale', progressInfo.overScale);
  }
  const progressLabel = $('#timerProgressLabel');
  const progressPercent = $('#timerProgressPercent');
  if (progressLabel) progressLabel.textContent = progressInfo.label;
  if (progressPercent) progressPercent.textContent = `${progressInfo.displayPercent}%`;
  $('#timerStart').innerHTML = state.timerRunning ? 'Pause timer <span>Ⅱ</span>' : (sec > 0 ? 'Resume timer <span>▶</span>' : 'Start timer <span>▶</span>');
  $('#timerStateText').textContent = timerEditState.active
    ? 'Editing timer'
    : (state.timerRunning ? 'Timer is running' : 'Timer paused');
  $('#timerStateDot').style.background = state.timerRunning ? '#7bb88b' : '#d6a36d';
  $('#timerReset').disabled = sec === 0 && !state.timerRunning;
  if (
    !timerEditState.active &&
    state.session &&
    state.session.source !== 'csv' &&
    shouldTriggerTargetAlarm({
      elapsedSeconds: sec,
      targetTimeMinutes: state.predictedTargetTime,
      actualTargetTimeMinutes: state.actualTargetTime,
      alreadyTriggered: state.targetAlarmTriggered
    })
  ) {
    triggerTargetAlarm();
  }
  if (state.page === 'dashboard' && state.session) updateUserCountdown();
}
function tickTimer() { paintTimer(); }
function startTimer() {
  if (timerEditState.active) return;
  if (state.timerRunning) {
    state.elapsedMs = elapsedSeconds() * 1000;
    state.timerRunning = false;
    state.startedAt = null;
    stopTimerInterval();
  } else {
    prepareTargetAlarmAudio();
    state.startedAt = Date.now();
    state.timerRunning = true;
    state.timerInterval = setInterval(tickTimer, 250);
  }
  saveTabState();
  paintTimer();
}
function stopTimerInterval() { if (state.timerInterval) clearInterval(state.timerInterval); state.timerInterval = null; }
function stopTimer() { stopTimerInterval(); state.timerRunning = false; state.startedAt = null; }
$('#timerDisplay')?.addEventListener('click', () => {
  openTimerEditor();
});
$('#timerEditForm')?.addEventListener('submit', event => {
  event.preventDefault();
  if (!state.session) return;
  const input = $('#timerEditInput');
  const error = $('#timerEditError');
  input.removeAttribute('aria-invalid');
  error.textContent = '';

  const parsedSeconds = parseTimerInput(input.value);
  if (parsedSeconds === null) {
    error.textContent = 'Gunakan format waktu HH:MM:SS yang valid (00–99 jam, 00–59 menit/detik).';
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    return;
  }

  const lastMeasurementMinutes = sessionRawMeasurements().at(-1)?.time ?? 0;
  const validation = validateEditedTimerSeconds({
    editedSeconds: parsedSeconds,
    lastMeasurementMinutes
  });
  if (!validation.valid) {
    error.textContent = validation.message;
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    return;
  }

  const shouldResume = timerEditState.wasRunning;
  closeTimerEditor();
  state.elapsedMs = parsedSeconds * 1000;
  if (
    state.actualTargetTime === null &&
    Number.isFinite(state.predictedTargetTime) &&
    parsedSeconds < state.predictedTargetTime * 60
  ) {
    closeActiveTargetNotification();
    state.targetAlarmTriggered = false;
  }
  if (shouldResume) {
    prepareTargetAlarmAudio();
    state.startedAt = Date.now();
    state.timerRunning = true;
    state.timerInterval = setInterval(tickTimer, 250);
  }
  saveTabState();
  paintTimer();
  updateUserCountdown();
  notify('Waktu stopwatch diperbarui.');
});
$('#timerEditCancel')?.addEventListener('click', () => {
  cancelTimerEdit();
});
$('#timerEditInput')?.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.preventDefault();
    cancelTimerEdit();
  }
});
$('#timerStart').addEventListener('click', () => {
  if (!state.session) { navigate('setup'); notify('Atur kondisi eksperimen terlebih dahulu.'); return; }
  startTimer();
});
$('#timerReset').addEventListener('click', () => {
  if (!confirm('Reset timer dan hapus semua pembacaan pada sesi ini?')) return;
  stopTimer();
  closeTimerEditor();
  state.elapsedMs = 0;
  closeActiveTargetNotification();
  state.targetAlarmTriggered = false;
  if (state.session) {
    state.session.measurements = [];
    state.session.fittingMeasurements = [];
    state.session.rawMeasurements = sessionRawMeasurements(state.session).slice(0, 1);
  }
  saveTabState();
  updateMeasurementPage();
  notify('Timer dan riwayat pengukuran direset.');
});
$('#measurementForm').addEventListener('submit', e => {
  e.preventDefault();
  const error = $('#measurementError'); error.textContent = '';
  if (!state.session) { error.textContent = 'Buat sesi eksperimen terlebih dahulu.'; return; }
  if (!state.timerRunning && elapsedSeconds() <= 0) { error.textContent = 'Mulai timer sebelum mencatat pengukuran.'; return; }
  const temperature = parseObservationTemperature($('#measuredTemp').value);
  const time = elapsedSeconds() / 60;
  if (temperature === null) { error.textContent = 'Masukkan suhu valid dengan maksimal empat angka desimal.'; return; }
  if (temperature <= state.session.roomTemp || temperature >= state.session.initialTemp) { error.textContent = 'Suhu pengukuran harus berada di antara suhu ruangan dan suhu awal.'; return; }
  const rawMeasurements = sessionRawMeasurements(state.session);
  if (rawMeasurements.length && time <= rawMeasurements.at(-1).time) { error.textContent = 'Waktu pengukuran harus lebih besar dari pengukuran sebelumnya.'; return; }
  const measurement = {
    time,
    temperature,
    ambientTemperature: state.session.roomTemp
  };
  state.session.fittingMeasurements.push(measurement);
  state.session.rawMeasurements.push(measurement);
  syncSessionMeasurements(state.session);
  saveTabState();
  $('#measuredTemp').value = '';
  updateMeasurementPage();
  notify('Pengukuran berhasil ditambahkan.');
});
$('#measurementRows').addEventListener('click', event => {
  const button = event.target.closest('button[data-measurement-action]');
  if (!button || !state.session) return;
  const time = Number(button.dataset.time);
  const point = sessionRawMeasurements(state.session).find(item => item.time === time);
  if (!point || point.time === 0) return;

  if (button.dataset.measurementAction === 'edit') {
    state.editingMeasurementTime = time;
    updateMeasurementPage();
    const row = [...$('#measurementRows').rows].find(item => Number(item.dataset.time) === time);
    row?.querySelector('.measurement-edit-input')?.focus();
    return;
  }
  if (button.dataset.measurementAction === 'cancel') {
    state.editingMeasurementTime = null;
    updateMeasurementPage();
    return;
  }
  if (button.dataset.measurementAction === 'save') {
    const row = button.closest('tr');
    const input = row.querySelector('.measurement-edit-input');
    const error = row.querySelector('.measurement-edit-error');
    const temperature = parseObservationTemperature(input.value);
    if (temperature === null) {
      error.textContent = 'Masukkan suhu valid dengan maksimal empat angka desimal.';
      input.setAttribute('aria-invalid', 'true');
      return;
    }
    if (temperature <= state.session.roomTemp || temperature >= state.session.initialTemp) {
      error.textContent = 'Suhu pengukuran harus berada di antara suhu ruangan dan suhu awal.';
      input.setAttribute('aria-invalid', 'true');
      return;
    }
    updateSessionMeasurementTemperature(state.session, time, temperature);
    state.editingMeasurementTime = null;
    updateMeasurementPage();
    saveTabState();
    notify('Pengukuran berhasil diperbarui.');
    return;
  }
  if (button.dataset.measurementAction === 'delete') {
    if (!confirm('Delete this temperature observation?')) return;
    removeSessionMeasurement(state.session, time);
    state.editingMeasurementTime = null;
    updateMeasurementPage();
    saveTabState();
    notify('Pengukuran berhasil dihapus.');
  }
});
$('#measurementRows').addEventListener('keydown', event => {
  if (event.key === 'Escape' && event.target.matches('.measurement-edit-input')) {
    state.editingMeasurementTime = null;
    updateMeasurementPage();
  }
  if (event.key === 'Enter' && event.target.matches('.measurement-edit-input')) {
    event.preventDefault();
    event.target.closest('tr').querySelector('[data-measurement-action="save"]').click();
  }
});
$('#clearMeasurements').addEventListener('click', () => {
  if (!state.session) return;
  if (!confirm('Hapus seluruh pengukuran pada sesi ini?')) return;
  state.session.measurements = [];
  state.session.fittingMeasurements = [];
  state.session.rawMeasurements = sessionRawMeasurements(state.session).slice(0, 1);
  closeActiveTargetNotification();
  state.targetAlarmTriggered = false;
  saveTabState();
  updateMeasurementPage();
});
function updateMeasurementPage() {
  if (!state.session) return;
  const session = state.session;
  const rawMeasurements = sessionRawMeasurements(session);
  const fittingMeasurements = sessionFittingMeasurements(session);
  $('#measurementName').textContent = state.session.name;
  $('#measurementInitial').textContent = `${formatNumber(state.session.initialTemp,1)}°C`;
  $('#measurementRoom').textContent = `${formatNumber(state.session.roomTemp,1)}°C`;
  $('#measurementTarget').textContent = `${formatObservationTemperature(state.session.targetTemp)}°C`;
  const actualTarget = findActualTargetObservation(rawMeasurements, session.targetTemp);
  const forecastMeasurements = selectForecastMeasurements(
    fittingMeasurements,
    actualTarget?.time ?? null
  );
  const method = selectedUserMethod();
  let model = null;
  let modelStatus = '';
  state.userComparison = null;
  state.dashboardModel = null;
  state.predictedTargetTime = null;
  state.actualTargetTime = actualTarget?.time ?? null;
  if (state.actualTargetTime !== null) {
    closeActiveTargetNotification();
  }
  state.predictionTimeError = null;
  state.targetStatus = actualTarget ? 'target_observed_reached' : 'prediction_unavailable';
  if (forecastMeasurements.length < 3) {
    modelStatus = `Prediction belum tersedia: diperlukan minimal tiga pengamatan untuk forecast; saat ini ${forecastMeasurements.length}.`;
  } else {
    try {
      const config = {
        initialTemp: session.initialTemp,
        roomTemp: session.roomTemp,
        measurements: forecastMeasurements
      };
      state.userComparison = compareEstimators(config);
      model = createCoolingModel({ ...config, method });
      state.dashboardModel = model;
      state.predictedTargetTime = model.calculateTargetTime(session.targetTemp);
      state.predictionTimeError = actualTarget
        ? state.predictedTargetTime - actualTarget.time
        : null;
      modelStatus = `${method === 'linear' ? 'Linear Regression' : 'NLS'} model ready · ${forecastMeasurements.length} observations used for forecast.`;
    } catch (error) {
      state.userComparison = null;
      state.dashboardModel = null;
      state.predictedTargetTime = null;
      state.predictionTimeError = null;
      modelStatus = `Prediction belum tersedia: ${error.message}`;
    }
  }
  $('#measurementModelStatus').textContent = actualTarget
    ? `${modelStatus} Target pertama kali tercapai pada ${fmtClock(actualTarget.time * 60)}; pengamatan tersebut dan sesudahnya hanya untuk evaluasi.`
    : modelStatus;
  const rows = $('#measurementRows');
  rows.innerHTML = rawMeasurements.map((point, index) => {
    const isInitial = point.time === 0;
    const afterTarget = actualTarget && point.time >= actualTarget.time;
    const status = isInitial
      ? 'Initial observation'
      : afterTarget
        ? 'After target crossing — evaluation only'
        : 'Used in forecast fit';
    const statusClass = isInitial ? 'initial' : afterTarget ? 'after-target' : 'fit';
    const prediction = model && !isInitial ? model.predictTemperature(point.time) : null;
    const residual = prediction === null ? null : point.temperature - prediction;
    const editing = state.editingMeasurementTime === point.time && !isInitial;
    const actions = isInitial
      ? '—'
      : editing
        ? `<div class="measurement-actions"><button type="button" class="button button-primary small-button" data-measurement-action="save" data-time="${point.time}">Save</button><button type="button" class="button button-secondary small-button" data-measurement-action="cancel" data-time="${point.time}">Cancel</button></div><span class="measurement-edit-error" id="measurement-edit-error-${index}" role="alert"></span>`
        : `<div class="measurement-actions"><button type="button" class="text-button" data-measurement-action="edit" data-time="${point.time}" aria-label="Edit temperature at ${fmtClock(point.time * 60)}">Edit</button><button type="button" class="text-button measurement-delete" data-measurement-action="delete" data-time="${point.time}" aria-label="Delete measurement at ${fmtClock(point.time * 60)}">Delete</button></div>`;
    const temperatureCell = editing
      ? `<label class="sr-only" for="edit-temperature-${index}">Temperature at ${fmtClock(point.time * 60)}</label><div class="measurement-edit-field"><input id="edit-temperature-${index}" class="measurement-edit-input" type="text" inputmode="decimal" maxlength="24" value="${point.temperature}" aria-describedby="measurementModelStatus measurement-edit-error-${index}"><span>°C</span></div>`
      : `<strong>${formatObservationTemperature(point.temperature)}°C</strong>`;
    return `<tr data-time="${point.time}"><td>${String(index+1).padStart(2,'0')}</td><td>${fmtClock(point.time*60)}</td><td>${temperatureCell}</td><td>${prediction === null ? '—' : `${formatObservationTemperature(prediction)}°C`}</td><td class="${residual === null ? '' : residual > 0 ? 'residual-positive' : residual < 0 ? 'residual-negative' : ''}">${residual === null ? '—' : formatObservationError(residual)}</td><td><span class="measurement-status measurement-status--${statusClass}">${status}</span></td><td>${actions}</td></tr>`;
  }).join('') || '<tr class="empty-row"><td colspan="7">No measurements yet. Start the timer to begin.</td></tr>';
  const count = forecastMeasurements.length;
  $('#measurementCount').textContent = session.source === 'csv'
    ? `${String(rawMeasurements.length).padStart(2,'0')} TOTAL`
    : `${String(count).padStart(2,'0')} / 03`;
  $('#requiredCount').textContent = count;
  $('#measurementFooterText').textContent = session.source === 'csv'
    ? `${fittingMeasurements.length} imported readings · ${forecastMeasurements.length} used for forecast`
    : `${count} of 3 required forecast readings · ${fittingMeasurements.length} fit-eligible observations total`;
  const pct = Math.min(100, count/3*100);
  $('#measurementProgress').style.width = `${pct}%`;
  $('#requirementProgress').style.width = `${pct}%`;
  renderAlarmPermissionStatus();
  paintTimer();
}

$('#editTargetButton').addEventListener('click', () => {
  if (!state.session) return;
  const form = $('#targetTemperatureForm');
  $('#targetTemperatureInput').value = String(state.session.targetTemp);
  $('#targetTemperatureInput').removeAttribute('aria-invalid');
  $('#targetTemperatureError').textContent = '';
  form.hidden = false;
  $('#editTargetButton').setAttribute('aria-expanded', 'true');
  $('#targetTemperatureInput').focus();
});
$('#cancelTargetEdit').addEventListener('click', () => {
  $('#targetTemperatureForm').hidden = true;
  $('#editTargetButton').setAttribute('aria-expanded', 'false');
  $('#targetTemperatureInput').removeAttribute('aria-invalid');
  $('#targetTemperatureError').textContent = '';
});
$('#targetTemperatureForm').addEventListener('submit', event => {
  event.preventDefault();
  const input = $('#targetTemperatureInput');
  const error = $('#targetTemperatureError');
  input.removeAttribute('aria-invalid');
  error.textContent = '';
  try {
    setSessionTargetTemperature(state.session, input.value);
  } catch (validationError) {
    error.textContent = validationError.message;
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    return;
  }
  closeActiveTargetNotification();
  state.targetAlarmTriggered = false;
  $('#targetTemperatureForm').hidden = true;
  $('#editTargetButton').setAttribute('aria-expanded', 'false');
  saveTabState();
  updateMeasurementPage();
  notify('Target temperature updated. Existing measurements were preserved.');
});

function makeChart(container, config) {
  const { actual = [], series = [], target = null, xMax = 120, yMin = 25, yMax = 105, height: requestedHeight } = config;
  const width = Math.round(container.clientWidth || 720);
  const height = requestedHeight ?? Math.round(container.clientHeight || 236);
  const left = 50, right = 18, top = 16, bottom = 32;
  const plotW = width-left-right, plotH = height-top-bottom;
  const safeXMax = Math.max(1, xMax);
  const x = t => left + (t/safeXMax)*plotW;
  const y = temp => top + ((yMax-temp)/(yMax-yMin))*plotH;
  const yStep = Math.max(1, Math.ceil((yMax-yMin)/5));
  const yStart = Math.ceil(yMin/yStep)*yStep;
  const yTicks = [];
  for (let v=yStart; v<=yMax; v+=yStep) yTicks.push(v);
  const xTicks = [0, 0.25, 0.5, 0.75, 1].map(f => safeXMax*f);
  let svg = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Temperature cooling chart">`;
  yTicks.forEach(v => { svg += `<line x1="${left}" y1="${y(v)}" x2="${width-right}" y2="${y(v)}" stroke="#eff0eb" stroke-width="1"/><text x="${left-10}" y="${y(v)+3}" text-anchor="end" fill="#a0a49a" font-size="10">${Number(v.toFixed(1))}°</text>`; });
  xTicks.forEach(v => { svg += `<line x1="${x(v)}" y1="${top}" x2="${x(v)}" y2="${height-bottom}" stroke="#f4f4f0" stroke-width="1"/><text x="${x(v)}" y="${height-9}" text-anchor="middle" fill="#a0a49a" font-size="10">${Number(v.toFixed(1))}</text>`; });
  if (target !== null) svg += `<line x1="${left}" y1="${y(target)}" x2="${width-right}" y2="${y(target)}" stroke="#d2a15e" stroke-width="1.5" stroke-dasharray="5 5"/><text x="${width-right-2}" y="${y(target)-6}" text-anchor="end" fill="#b48b56" font-size="9">Target ${target}°C</text>`;
  series.forEach(s => {
    const points = s.data.map(p => `${x(p.time)},${y(p.temperature)}`).join(' ');
    svg += `<polyline points="${points}" fill="none" stroke="${s.color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" ${s.dash?'stroke-dasharray="5 5"':''}/>`;
  });
  if (actual.length) {
    const line = actual.map(p => `${x(p.time)},${y(p.temperature)}`).join(' ');
    svg += `<polyline points="${line}" fill="none" stroke="#d77b53" stroke-width="1.2" opacity=".2"/>`;
    actual.forEach(p => { svg += `<circle cx="${x(p.time)}" cy="${y(p.temperature)}" r="3.3" fill="#d77b53" stroke="#fff" stroke-width="1.5"><title>${p.time} min: ${p.temperature}°C</title></circle>`; });
  }
  svg += '</svg>';
  container.innerHTML = svg;
}
function modelSeries(k, tMax, step, initialTemp, roomTemp) {
  const data=[];
  const end = Math.max(step, tMax);
  const interval = Math.max(0.05, step);
  for(let time=0;time<end;time+=interval) {
    data.push({time,temperature:roomTemp+(initialTemp-roomTemp)*Math.exp(-k*time)});
  }
  data.push({time:end,temperature:roomTemp+(initialTemp-roomTemp)*Math.exp(-k*end)});
  return data;
}
function selectedChartMode() {
  const mode = $('#chartMethod').value;
  return ['compare', 'nls', 'linear'].includes(mode) ? mode : 'compare';
}
function selectedUserMethod() {
  return selectedChartMode() === 'linear' ? 'linear' : 'nls';
}
function setChartLegendMode(mode) {
  $$('[data-legend]').forEach(item => {
    item.hidden = mode !== 'compare' && item.dataset.legend !== mode;
  });
}
function clearUserPrediction(message, session = null) {
  state.userComparison = null;
  state.predictedTargetTime = null;
  state.predictionTimeError = null;
  state.dashboardModel = null;
  state.actualTargetTime = session
    ? findActualTargetObservation(sessionRawMeasurements(session), session.targetTemp)?.time ?? null
    : null;
  state.targetStatus = state.actualTargetTime === null ? 'prediction_unavailable' : 'target_observed_reached';
  $('#dashboardSubtitle').textContent = session
    ? `${session.name} · prediction unavailable.`
    : 'No active experiment is available for prediction.';
  $('#dashboardNotice').textContent = `Model belum dapat dihitung: ${message}`;
  $('#dismissNotice').parentElement.style.display = 'flex';
  clearErrorMetrics();
  setChartLegendMode('compare');
  $('#chartMethod').disabled = true;
  $('#downloadChart').disabled = true;
  $('#dashK').textContent = '—';
  $('#dashMethod').textContent = '—';
  $('#dashTarget').innerHTML = session ? `${formatObservationTemperature(session.targetTemp)}<span>°C</span>` : '—';
  $('#dashTotalTime').textContent = '—';
  $('#dashRemaining').textContent = '—';
  $('#dashRemainingContext').textContent = 'Live estimate unavailable';
  $('#dashboardEquation').textContent = 'Prediction unavailable';
  $('#targetHeading').textContent = session ? `${formatObservationTemperature(session.targetTemp)}°C` : '—';
  $('#targetArrival').textContent = '—';
  $('#actualTargetTime').textContent = state.actualTargetTime === null
    ? 'Not observed'
    : `t = ${formatNumber(state.actualTargetTime,2)} min`;
  $('#predictionTimeError').textContent = '—';
  $('#targetStatus').textContent = state.actualTargetTime === null
    ? 'Prediction unavailable'
    : `Observed at t = ${formatNumber(state.actualTargetTime,2)} min`;
  const latest = sessionRawMeasurements(session).at(-1);
  $('#thermoCurrent').textContent = latest ? `${formatNumber(latest.temperature,1)}°C latest` : '—';
  $('#thermoTarget').textContent = session ? `${formatObservationTemperature(session.targetTemp)}°C target` : '—';
  $('#thermoFill').style.width = '0%';
  $('#dashboardChart').innerHTML = `<div class="chart-placeholder"><strong>Prediction is unavailable</strong><span>${message}</span></div>`;
}
function renderUserDashboard() {
  const session = state.session;
  if (!session) {
    clearUserPrediction('Tidak ada sesi eksperimen aktif.');
    return;
  }
  state.userComparison = null;
  state.dashboardModel = null;
  const rawMeasurements = sessionRawMeasurements(session);
  const fittingMeasurements = sessionFittingMeasurements(session);
  const actualTarget = findActualTargetObservation(rawMeasurements, session.targetTemp);
  state.actualTargetTime = actualTarget?.time ?? null;
  if (state.actualTargetTime !== null) {
    closeActiveTargetNotification();
  }
  const forecastMeasurements = selectForecastMeasurements(fittingMeasurements, state.actualTargetTime);
  const config = {
    initialTemp: session.initialTemp,
    roomTemp: session.roomTemp,
    measurements: forecastMeasurements
  };
  try {
    state.userComparison = compareEstimators(config);
    const mode = selectedChartMode();
    const method = selectedUserMethod();
    const result = state.userComparison[method];
    const linearModel = createCoolingModel({ ...config, method: 'linear' });
    const nlsModel = createCoolingModel({ ...config, method: 'nls' });
    const model = method === 'linear' ? linearModel : nlsModel;
    const modelLinearTime = linearModel.calculateTargetTime(session.targetTemp);
    const modelNlsTime = nlsModel.calculateTargetTime(session.targetTemp);
    state.predictedTargetTime = model.calculateTargetTime(session.targetTemp);
    state.predictionTimeError = actualTarget
      ? state.predictedTargetTime - actualTarget.time
      : null;
    state.dashboardModel = model;
    renderErrorMetrics(state.userComparison);

    $('#dashboardSubtitle').textContent = `${session.name} · ${rawMeasurements.length} raw, ${forecastMeasurements.length} observations used for this forecast.`;
    const targetFitNotice = actualTarget
      ? `Forecast uses eligible observations strictly before the first actual target crossing at t = ${formatNumber(actualTarget.time,2)} min. Later observations remain visible but are excluded from this forecast fit.`
      : 'Prediction uses eligible observations recorded so far. It is an estimate, not general validation for all noodles or containers.';
    const modeNotice = mode === 'compare'
      ? 'Both fitted curves are shown; KPI, Target Tracker, and CSV export use NLS as the reference method.'
      : `${method === 'linear' ? 'Linear Regression' : 'NLS'} supplies the displayed curve, KPI, Target Tracker, and CSV export.`;
    $('#dashboardNotice').textContent = `${targetFitNotice} ${modeNotice}`;
    $('#dismissNotice').parentElement.style.display = 'flex';
    $('#dashK').textContent = result.coolingConstant.toFixed(6);
    $('#dashMethod').textContent = mode === 'compare'
      ? 'NLS · COMPARE'
      : method === 'nls' ? 'NLS METHOD' : 'LINEAR METHOD';
    $('#dashTarget').innerHTML = `${formatObservationTemperature(session.targetTemp)}<span>°C</span>`;
    $('#dashTotalTime').innerHTML = `${formatNumber(state.predictedTargetTime,2)}<span>min</span>`;
    $('#dashboardEquation').innerHTML = `T(t) = ${formatNumber(session.roomTemp,2)} + ${formatNumber(session.initialTemp-session.roomTemp,2)}e<sup>−${result.coolingConstant.toFixed(6)}t</sup>`;
    $('#targetHeading').textContent = `${formatObservationTemperature(session.targetTemp)}°C`;
    $('#targetArrival').textContent = `${formatNumber(state.predictedTargetTime,2)} min`;
    $('#chartMethod').disabled = false;
    $('#downloadChart').disabled = false;

    const latest = rawMeasurements.at(-1);
    $('#thermoCurrent').textContent = `${formatNumber(latest.temperature,1)}°C latest`;
    $('#thermoTarget').textContent = `${formatObservationTemperature(session.targetTemp)}°C target`;
    const targetProgress = calculateTargetProgress({
      initialTemp: session.initialTemp,
      targetTemp: session.targetTemp,
      currentTemp: latest.temperature
    });
    $('#thermoFill').style.width = `${targetProgress*100}%`;

    const actual = rawMeasurements;
    const currentTime = Math.max(elapsedSeconds() / 60, latest.time);
    const latestTime = latest.time;
    const chartTargetTime = mode === 'compare'
      ? Math.max(modelLinearTime, modelNlsTime)
      : method === 'linear' ? modelLinearTime : modelNlsTime;
    const xMax = Math.max(10, latestTime * 1.05, chartTargetTime * 1.12, currentTime * 1.05);
    const yPadding = Math.max(3, (session.initialTemp-session.roomTemp)*0.06);
    const chartStep = Math.max(0.25, xMax / 100);
    const linearSeries = {
      data: modelSeries(state.userComparison.linear.coolingConstant, xMax, chartStep, session.initialTemp, session.roomTemp),
      color: '#9d9c89',
      dash: true
    };
    const nlsSeries = {
      data: modelSeries(state.userComparison.nls.coolingConstant, xMax, chartStep, session.initialTemp, session.roomTemp),
      color: '#668aab'
    };
    const series = mode === 'compare'
      ? [linearSeries, nlsSeries]
      : mode === 'linear' ? [linearSeries] : [nlsSeries];
    setChartLegendMode(mode);
    makeChart($('#dashboardChart'), {
      actual,
      series,
      target: session.targetTemp,
      xMax,
      yMin: Math.max(0, session.roomTemp-yPadding),
      yMax: session.initialTemp+yPadding
    });
    updateUserCountdown();
  } catch (error) {
    clearUserPrediction(error.message, session);
    notify(error.message);
  }
}
function updateUserCountdown() {
  if (!state.session) return;
  const rawMeasurements = sessionRawMeasurements();
  const last = rawMeasurements.at(-1);
  if (!state.session || !last || !Number.isFinite(state.predictedTargetTime)) {
    $('#dashRemaining').textContent = '—';
    $('#dashRemainingContext').textContent = 'Live estimate unavailable';
    $('#targetArrival').textContent = '—';
    $('#actualTargetTime').textContent = state.actualTargetTime === null
      ? 'Not observed'
      : `t = ${formatNumber(state.actualTargetTime,2)} min`;
    $('#predictionTimeError').textContent = '—';
    $('#targetStatus').textContent = state.actualTargetTime === null
      ? 'Prediction unavailable'
      : `Observed at t = ${formatNumber(state.actualTargetTime,2)} min`;
    return;
  }
  const currentTime = Math.max(elapsedSeconds() / 60, last.time);
  const remaining = calculateRemainingTime({ targetTime: state.predictedTargetTime, currentTime });
  $('#dashRemaining').textContent = fmtClock(remaining * 60);
  $('#dashRemainingContext').textContent = `At t = ${formatNumber(currentTime,2)} min`;
  state.targetStatus = state.actualTargetTime !== null ? 'target_observed_reached' : getTargetStatus({
    targetTime: state.predictedTargetTime,
    currentTime,
    targetTemp: state.session.targetTemp,
    lastMeasuredTemp: last.temperature
  });
  const labels = {
    cooling_in_progress: 'Cooling in progress',
    target_observed_reached: 'Target observed in measurement',
    estimated_target_time_passed_verify_temperature: 'Estimated time passed · verify with thermometer',
    prediction_unavailable: 'Prediction unavailable'
  };
  $('#targetStatus').textContent = labels[state.targetStatus];
  $('#actualTargetTime').textContent = state.actualTargetTime === null
    ? 'Not observed'
    : `t = ${formatNumber(state.actualTargetTime,2)} min`;
  $('#predictionTimeError').textContent = state.predictionTimeError === null
    ? 'Available after target is observed'
    : `${state.predictionTimeError > 0 ? '+' : ''}${formatNumber(state.predictionTimeError,2)} min (${state.predictionTimeError < 0 ? 'early' : state.predictionTimeError > 0 ? 'late' : 'on time'})`;
}
function renderDashboard() {
  $('#chartMethod').value = state.dashboardMethod;
  if (state.session) {
    renderUserDashboard();
    return;
  }
  clearUserPrediction('Atur eksperimen dan catat minimal tiga pengukuran terlebih dahulu.');
}
$('#chartMethod').addEventListener('change', () => {
  state.dashboardMethod = selectedChartMode();
  saveTabState();
  renderDashboard();
});
$('#dismissNotice').addEventListener('click', () => {
  $('#dismissNotice').parentElement.style.display = 'none';
});
$('#downloadChart').addEventListener('click', () => {
  if (state.session) {
    const fittingMeasurements = sessionFittingMeasurements();
    const rawMeasurements = sessionRawMeasurements();
    const actualTarget = findActualTargetObservation(rawMeasurements, state.session.targetTemp);
    const forecastMeasurements = selectForecastMeasurements(
      fittingMeasurements,
      actualTarget?.time ?? null
    );
    if (forecastMeasurements.length < 3) {
      notify('CSV prediksi belum tersedia: catat minimal tiga pengukuran terlebih dahulu.');
      return;
    }

    const method = selectedUserMethod();
    try {
      const model = createCoolingModel({
        initialTemp: state.session.initialTemp,
        roomTemp: state.session.roomTemp,
        measurements: forecastMeasurements,
        method
      });
      const predictedTargetTime = model.calculateTargetTime(state.session.targetTemp);
      const predictionTimeError = actualTarget ? predictedTargetTime - actualTarget.time : '';
      const end = Math.max(predictedTargetTime, rawMeasurements.at(-1).time);
      const metadata = [
        state.session.name,
        Number.isFinite(state.session.createdAt) ? new Date(state.session.createdAt).toISOString() : '',
        state.session.initialTemp,
        state.session.roomTemp,
        state.session.targetTemp,
        method,
        model.coolingConstant,
        predictedTargetTime,
        actualTarget?.time ?? '',
        predictionTimeError
      ];
      const rows = rawMeasurements.map(point => [
        'actual',
        point.time,
        point.temperature,
        point.ambientTemperature ?? state.session.roomTemp,
        ...metadata
      ]);
      for (let index=0; index<=100; index++) {
        const time = end * index / 100;
        rows.push([
          'predicted',
          time,
          model.predictTemperature(time),
          state.session.roomTemp,
          ...metadata
        ]);
      }
      const safeName = state.session.name.trim()
        .replace(/\.csv$/i, '')
        .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^[.-]+|[. -]+$/g, '')
        .slice(0, 60) || 'experiment';
      downloadCSV(`${safeName}-prediction.csv`, [
        'series',
        'time_min',
        'temperature_c',
        'ambient_temperature_c',
        'experiment_name',
        'experiment_created_at',
        'initial_temperature_c',
        'room_temperature_model_c',
        'target_temperature_c',
        'estimation_method',
        'cooling_constant_per_min',
        'predicted_target_time_min',
        'actual_target_time_min',
        'prediction_time_error_min'
      ], rows);
    } catch (error) {
      console.error('Could not export this experiment prediction.', error);
      notify(`CSV tidak dapat diekspor: ${error.message}`);
    }
    return;
  }
  notify('Buat eksperimen dan catat minimal tiga pengukuran sebelum mengunduh prediksi.');
});
function setErrorMetricText(id, value) {
  const node = document.getElementById(id);
  if (node) node.textContent = value;
}
function clearErrorMetrics() {
  [
    'analysisLinearK', 'analysisNlsK',
    'analysisLinearMae', 'analysisNlsMae',
    'analysisLinearRmse', 'analysisNlsRmse'
  ].forEach(id => setErrorMetricText(id, '—'));
  ['analysisLinearMaeBar', 'analysisNlsMaeBar', 'analysisLinearRmseBar', 'analysisNlsRmseBar']
    .forEach(id => {
      const bar = document.getElementById(id);
      if (bar) bar.style.width = '0%';
    });
  setErrorMetricText('analysisRecommended', 'ANALYSIS UNAVAILABLE');
  setErrorMetricText('analysisFitCallout', 'Analysis is unavailable until valid experiment data is recorded.');
}
function renderErrorMetrics(comparison) {
  setErrorMetricText('analysisLinearK', comparison.linear.coolingConstant.toFixed(6));
  setErrorMetricText('analysisNlsK', comparison.nls.coolingConstant.toFixed(6));
  setErrorMetricText('analysisLinearMae', comparison.linear.mae.toFixed(3));
  setErrorMetricText('analysisNlsMae', comparison.nls.mae.toFixed(3));
  setErrorMetricText('analysisLinearRmse', comparison.linear.rmse.toFixed(3));
  setErrorMetricText('analysisNlsRmse', comparison.nls.rmse.toFixed(3));

  const preferred = comparison.nls.mae <= comparison.linear.mae ? 'NLS' : 'Linear Regression';
  setErrorMetricText('analysisRecommended', `${preferred.toUpperCase()} LOWER MAE`);
  setErrorMetricText(
    'analysisFitCallout',
    `${preferred} has the lower in-sample MAE for this experiment. These fit metrics do not guarantee performance on a new experiment.`
  );

  const maxMae = Math.max(comparison.linear.mae, comparison.nls.mae, 0.000001);
  const maxRmse = Math.max(comparison.linear.rmse, comparison.nls.rmse, 0.000001);
  document.getElementById('analysisLinearMaeBar').style.width = `${comparison.linear.mae / maxMae * 100}%`;
  document.getElementById('analysisNlsMaeBar').style.width = `${comparison.nls.mae / maxMae * 100}%`;
  document.getElementById('analysisLinearRmseBar').style.width = `${comparison.linear.rmse / maxRmse * 100}%`;
  document.getElementById('analysisNlsRmseBar').style.width = `${comparison.nls.rmse / maxRmse * 100}%`;
}
function downloadCSV(filename, headers, rows) {
  const escapeCell = value => {
    const text = String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const csv = [headers, ...rows].map(row => row.map(escapeCell).join(',')).join('\r\n');
  const blob = new Blob([csv], {type:'text/csv;charset=utf-8;'});
  const url = URL.createObjectURL(blob);
  const a=document.createElement('a'); a.href=url; a.download=filename; a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const TERM_EXPLANATIONS = {
  nls: {
    title: 'NLS',
    formulaHtml: 'min<sub>k&gt;0</sub> Σ(T<sub>i</sub> − T&#770;(t<sub>i</sub>))²<br/>T&#770;(t<sub>i</sub>) = T<sub>a</sub> + (T<sub>0</sub> − T<sub>a</sub>)e<sup>−kt<sub>i</sub></sup>'
  },
  linear: {
    title: 'Linear Regression',
    formulaHtml: 'y<sub>i</sub> = ln((T<sub>i</sub> − T<sub>a</sub>) / (T<sub>0</sub> − T<sub>a</sub>))<br/>k = −Σ(t<sub>i</sub> · y<sub>i</sub>) / Σ(t<sub>i</sub>²)'
  },
  mae: {
    title: 'MAE',
    formulaHtml: 'MAE = (1 / n) Σ |T<sub>i</sub> − T&#770;<sub>i</sub>|'
  },
  rmse: {
    title: 'RMSE',
    formulaHtml: 'RMSE = √((1 / n) Σ (T<sub>i</sub> − T&#770;<sub>i</sub>)²)'
  },
  measurementError: {
    title: '',
    formulaHtml: `
      <div class="error-bubble-header">
        <span class="error-bubble-formula">e<sub>i</sub> = T<sub>i</sub> − T&#770;<sub>i</sub></span>
        <span class="error-bubble-sep" aria-hidden="true"></span>
        <span class="error-bubble-subtitle">Actual − Predicted Temp.</span>
      </div>
      <div class="error-bubble-legend">
        <div class="error-bubble-row"><span class="error-pill error-pill--pos">+</span><span class="error-bubble-desc"><strong>Actual hotter</strong> — model predicted too cold</span></div>
        <div class="error-bubble-row"><span class="error-pill error-pill--neg">−</span><span class="error-bubble-desc"><strong>Actual cooler</strong> — model predicted too warm</span></div>
        <div class="error-bubble-row"><span class="error-pill error-pill--zero">0 / —</span><span class="error-bubble-desc"><strong>0°C exact match;</strong> — at t = 0 or &lt; 3 pre-target fit points</span></div>
      </div>
    `
  }
};

const termBubbleState = {
  activeTerm: null,
  activeAnchor: null,
  dismissedPages: new Set()
};

function positionTermBubble(anchor) {
  const bubble = $('#termBubble');
  if (!bubble || bubble.hidden || !anchor) return;
  const rect = anchor.getBoundingClientRect();
  if (!rect.width && !rect.height) return;

  // Use untransformed layout dimensions so entrance scale animation never skews placement
  const bubbleW = bubble.offsetWidth;
  const bubbleH = bubble.offsetHeight;
  const margin = 12;
  const vw = document.documentElement.clientWidth;
  const docHeight = document.documentElement.scrollHeight;

  // Exact bottom-left tail tip inside speech-bubble.png (1018x418 -> 3%, 98.8%)
  const tailOffsetX = bubbleW * 0.03;
  const tailOffsetY = bubbleH * 0.988;

  const errorMetric = anchor.closest && anchor.closest('.error-metric');
  const errorKCompare = anchor.closest && anchor.closest('.error-k-compare');
  let targetX = rect.right + window.scrollX + 4;
  let targetY = rect.top + window.scrollY - 2;

  if (errorMetric) {
    const rowRect = errorMetric.getBoundingClientRect();
    targetX = rowRect.right + window.scrollX + 4;
    targetY = rowRect.top + window.scrollY + 12;
  } else if (errorKCompare) {
    targetX = rect.right + window.scrollX + 4;
    targetY = rect.top + window.scrollY + 4;
  }

  let left = targetX - tailOffsetX;
  let top = targetY - tailOffsetY;

  // Keep cleanly inside the viewport horizontally
  const minLeft = margin;
  const maxLeft = Math.max(minLeft, vw - bubbleW - margin);
  const isHorizontallyClamped = left < minLeft || left > maxLeft;
  if (left > maxLeft) left = maxLeft;
  if (left < minLeft) left = minLeft;

  if (errorMetric && left < rect.right + window.scrollX - 10) {
    const cardRect = errorMetric.closest('.error-card')?.getBoundingClientRect();
    if (cardRect) {
      top = cardRect.top + window.scrollY - bubbleH - 4;
    }
  } else if (errorKCompare && isHorizontallyClamped) {
    top = errorKCompare.getBoundingClientRect().top + window.scrollY - bubbleH - 4;
  }

  // Keep cleanly inside the document vertically (below header area when possible)
  const headerBottom = $('.site-header')?.getBoundingClientRect().height || 0;
  const minTop = Math.max(margin, headerBottom + 8);
  const maxTop = Math.max(minTop, docHeight - bubbleH - margin);
  if (top < minTop) {
    top = rect.bottom + window.scrollY + 8;
  }
  if (top > maxTop) {
    top = maxTop;
  }

  bubble.style.left = `${Math.round(left)}px`;
  bubble.style.top = `${Math.round(top)}px`;
}

function hideTermBubble(markPageDismissed = false) {
  const bubble = $('#termBubble');
  if (!bubble) return;
  bubble.hidden = true;
  $$('.term-info-btn').forEach(btn => btn.setAttribute('aria-expanded', 'false'));
  if (markPageDismissed && state.page) {
    termBubbleState.dismissedPages.add(state.page);
  }
  termBubbleState.activeTerm = null;
  termBubbleState.activeAnchor = null;
}

function showTermBubble(term, anchor) {
  const bubble = $('#termBubble');
  const entry = TERM_EXPLANATIONS[term];
  if (!bubble || !entry || !anchor) return;

  $$('.term-info-btn').forEach(btn => btn.setAttribute('aria-expanded', 'false'));
  const triggerBtn = anchor.matches('.term-info-btn') ? anchor : anchor.querySelector('.term-info-btn');
  if (triggerBtn) triggerBtn.setAttribute('aria-expanded', 'true');

  const titleEl = $('#termBubbleTitle');
  titleEl.textContent = entry.title;
  titleEl.hidden = !entry.title;
  $('#termBubbleText').innerHTML = entry.formulaHtml;
  bubble.hidden = false;
  bubble.classList.toggle('is-compact', term === 'mae' || term === 'rmse');
  bubble.classList.toggle('is-error-guide', term === 'measurementError');
  bubble.style.animation = 'none';
  void bubble.offsetWidth;
  bubble.style.animation = '';

  termBubbleState.activeTerm = term;
  termBubbleState.activeAnchor = anchor;
  positionTermBubble(anchor);
  requestAnimationFrame(() => {
    if (termBubbleState.activeAnchor === anchor && !bubble.hidden) {
      positionTermBubble(anchor);
    }
  });
}

function autoShowTermBubbleForPage(page) {
  if (state.page !== page || termBubbleState.dismissedPages.has(page)) return;
  const pageEl = $(`#page-${page}`);
  if (!pageEl || !pageEl.classList.contains('active')) return;

  if (page === 'measurement') {
    const errorBtn = $('.term-info-btn[data-term="measurementError"]', pageEl);
    if (errorBtn) showTermBubble('measurementError', errorBtn);
    return;
  }

  if (page === 'dashboard') {
    const maeBtn = $('.term-info-btn[data-term="mae"]', pageEl);
    if (maeBtn) showTermBubble('mae', maeBtn);
    return;
  }

}

$$('.term-info-btn').forEach(button => {
  button.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    const term = button.dataset.term;
    const anchor = button;
    const isSame = termBubbleState.activeTerm === term && termBubbleState.activeAnchor === anchor && !$('#termBubble').hidden;
    if (isSame) {
      hideTermBubble(true);
    } else {
      showTermBubble(term, anchor);
    }
  });
});

$('#termBubbleClose')?.addEventListener('click', event => {
  event.stopPropagation();
  hideTermBubble(true);
});

document.addEventListener('click', event => {
  const bubble = $('#termBubble');
  if (!bubble || bubble.hidden) return;
  if (
    bubble.contains(event.target) ||
    event.target.closest('.term-info-btn')
  ) {
    return;
  }
  hideTermBubble(false);
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && $('#termBubble') && !$('#termBubble').hidden) {
    hideTermBubble(true);
  }
});

let chartResizeTimer = null;
window.addEventListener('resize', () => {
  if (state.page === 'dashboard' && state.session) {
    window.clearTimeout(chartResizeTimer);
    chartResizeTimer = window.setTimeout(renderDashboard, 80);
  }
  if (termBubbleState.activeAnchor && !$('#termBubble').hidden) {
    positionTermBubble(termBubbleState.activeAnchor);
  }
});

$('#csvRequirementsToggle')?.addEventListener('click', () => {
  const toggle = $('#csvRequirementsToggle');
  const panel = $('#csvRequirementsPanel');
  if (!toggle || !panel) return;
  const open = panel.hidden;
  panel.hidden = !open;
  toggle.setAttribute('aria-expanded', String(open));
});

$('#chartMethod').value = state.dashboardMethod;
if (state.session) updateMeasurementPage();
if (state.timerRunning) state.timerInterval = setInterval(tickTimer, 250);
const homeVideo = $('.home-video');
if (homeVideo) {
  homeVideo.play().catch(error => {
    console.warn('Home video autoplay was blocked; playback controls are available.', error);
    homeVideo.controls = true;
  });
}
$('#enableAlarmButton')?.addEventListener('click', () => {
  requestNotificationAndAlarmActivation();
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.session) {
    paintTimer();
  }
});

window.addEventListener('pageshow', () => {
  renderAlarmPermissionStatus();
  paintTimer();
});
renderAlarmPermissionStatus();
if (state.page !== 'home') navigate(state.page);
else paintTimer();
