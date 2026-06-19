const API = 'http://localhost:5000';

// ── State ──────────────────────────────────────────────────────────────────
let audioBlob = null;
let mediaRecorder = null;
let recordingChunks = [];
let timerInterval = null;
let recordingStart = null;

// ── DOM refs ───────────────────────────────────────────────────────────────
const dropZone = document.getElementById('drop-zone');
const audioFileInput = document.getElementById('audio-file');
const browseBtn = document.getElementById('browse-btn');
const fileInfo = document.getElementById('file-info');
const fileName = document.getElementById('file-name');
const clearFile = document.getElementById('clear-file');

const micBtn = document.getElementById('mic-btn');
const micLabel = document.getElementById('mic-label');
const micTimer = document.getElementById('mic-timer');
const recInfo = document.getElementById('rec-info');

const btnTranscribe = document.getElementById('btn-transcribe');
const btnProcess = document.getElementById('btn-process');

const statusEl = document.getElementById('status');
const statusText = document.getElementById('status-text');

const resultsEl = document.getElementById('results');
const textLatin = document.getElementById('text-latin');
const textArabic = document.getElementById('text-arabic');
const textFrench = document.getElementById('text-french');

const errorBox = document.getElementById('error-box');
const errorText = document.getElementById('error-text');

// ── Audio source helpers ───────────────────────────────────────────────────

function setAudioBlob(blob, name) {
  audioBlob = blob;
  fileName.textContent = name || 'Enregistrement';
  fileInfo.classList.remove('hidden');
  btnTranscribe.disabled = false;
  btnProcess.disabled = false;
  clearResults();
  hideError();
}

function clearAudio() {
  audioBlob = null;
  audioFileInput.value = '';
  fileInfo.classList.add('hidden');
  btnTranscribe.disabled = true;
  btnProcess.disabled = true;
  clearResults();
}

// ── Drag & Drop / File upload ──────────────────────────────────────────────

browseBtn.addEventListener('click', () => audioFileInput.click());
dropZone.addEventListener('click', (e) => { if (e.target !== browseBtn) audioFileInput.click(); });

audioFileInput.addEventListener('change', () => {
  const file = audioFileInput.files[0];
  if (file) setAudioBlob(file, file.name);
});

dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.classList.add('drag-over');
});
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropZone.classList.remove('drag-over');
  const file = e.dataTransfer.files[0];
  if (file && file.type.startsWith('audio/')) setAudioBlob(file, file.name);
});

clearFile.addEventListener('click', clearAudio);

// ── Microphone recording ───────────────────────────────────────────────────

micBtn.addEventListener('click', async () => {
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    stopRecording();
  } else {
    await startRecording();
  }
});

async function startRecording() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recordingChunks = [];
    mediaRecorder = new MediaRecorder(stream);

    mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0) recordingChunks.push(e.data); };
    mediaRecorder.onstop = async () => {
      stream.getTracks().forEach(t => t.stop());
      const rawBlob = new Blob(recordingChunks, { type: mediaRecorder.mimeType });
      const wavBlob = await convertToWav(rawBlob);
      setAudioBlob(wavBlob, 'enregistrement.wav');
      resetMicUI();
    };

    mediaRecorder.start(100);
    recordingStart = Date.now();
    micBtn.classList.add('recording');
    micLabel.textContent = 'Cliquez pour arrêter';
    micTimer.classList.remove('hidden');
    recInfo.classList.remove('hidden');

    timerInterval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - recordingStart) / 1000);
      const m = String(Math.floor(elapsed / 60)).padStart(2, '0');
      const s = String(elapsed % 60).padStart(2, '0');
      micTimer.textContent = `${m}:${s}`;
    }, 500);

  } catch (err) {
    showError('Microphone inaccessible : ' + err.message);
  }
}

function stopRecording() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop();
    clearInterval(timerInterval);
  }
}

function resetMicUI() {
  micBtn.classList.remove('recording');
  micLabel.textContent = 'Cliquez pour enregistrer';
  micTimer.classList.add('hidden');
  micTimer.textContent = '00:00';
  recInfo.classList.add('hidden');
}

// ── WAV encoding ──────────────────────────────────────────────────────────

async function convertToWav(blob) {
  const arrayBuffer = await blob.arrayBuffer();
  const ctx = new AudioContext();
  let audioBuffer;
  try {
    audioBuffer = await ctx.decodeAudioData(arrayBuffer);
  } catch {
    await ctx.close();
    return blob;
  }
  await ctx.close();

  const numChannels = 1;
  const sampleRate = audioBuffer.sampleRate;
  const pcm = mergeChannels(audioBuffer, numChannels);
  const wav = encodeWav(pcm, sampleRate, numChannels);
  return new Blob([wav], { type: 'audio/wav' });
}

function mergeChannels(audioBuffer, targetChannels) {
  const length = audioBuffer.length;
  const result = new Float32Array(length);
  for (let c = 0; c < audioBuffer.numberOfChannels; c++) {
    const ch = audioBuffer.getChannelData(c);
    for (let i = 0; i < length; i++) result[i] += ch[i];
  }
  const divisor = audioBuffer.numberOfChannels;
  for (let i = 0; i < length; i++) result[i] /= divisor;
  return result;
}

function encodeWav(samples, sampleRate, numChannels) {
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = samples.length * (bitsPerSample / 8);
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  function writeStr(offset, str) {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  }

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
  }
  return buffer;
}

// ── API calls ──────────────────────────────────────────────────────────────

async function callApi(endpoint, formData) {
  const res = await fetch(`${API}/${endpoint}`, { method: 'POST', body: formData });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || `Erreur ${res.status}`);
  return json;
}

btnTranscribe.addEventListener('click', async () => {
  if (!audioBlob) return;
  setStatus('Transcription en cours…');
  try {
    const fd = buildFormData();
    const data = await callApi('transcribe', fd);
    showResults({ latin: data.latin, arabic: data.arabic });
  } catch (e) {
    showError(e.message);
  } finally {
    hideStatus();
  }
});

btnProcess.addEventListener('click', async () => {
  if (!audioBlob) return;
  setStatus('Transcription + traduction en cours…');
  try {
    const fd = buildFormData();
    const data = await callApi('process', fd);
    showResults({ latin: data.latin, arabic: data.arabic, french: data.french });
  } catch (e) {
    showError(e.message);
  } finally {
    hideStatus();
  }
});

function buildFormData() {
  const fd = new FormData();
  fd.append('audio', audioBlob, 'audio.wav');
  return fd;
}

// ── UI helpers ─────────────────────────────────────────────────────────────

function setStatus(msg) {
  statusText.textContent = msg;
  statusEl.classList.remove('hidden');
  clearResults();
  hideError();
  btnTranscribe.disabled = true;
  btnProcess.disabled = true;
}

function hideStatus() {
  statusEl.classList.add('hidden');
  btnTranscribe.disabled = false;
  btnProcess.disabled = false;
}

function showResults({ latin, arabic, french }) {
  textLatin.textContent = latin ?? '';
  textArabic.textContent = arabic ?? '';
  textFrench.textContent = french ?? '';

  document.getElementById('card-latin').style.display = latin !== undefined ? '' : 'none';
  document.getElementById('card-arabic').style.display = arabic !== undefined ? '' : 'none';
  document.getElementById('card-french').style.display = french !== undefined ? '' : 'none';

  resultsEl.classList.remove('hidden');
}

function clearResults() {
  resultsEl.classList.add('hidden');
  textLatin.textContent = textArabic.textContent = textFrench.textContent = '';
}

function showError(msg) {
  errorText.textContent = msg;
  errorBox.classList.remove('hidden');
}

function hideError() {
  errorBox.classList.add('hidden');
}

// ── WebGL background (Balatro shader) ──────────────────────────────

(function initBackground() {
  const canvas = document.getElementById('bg-canvas');
  const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
  if (!gl) {
    document.body.style.background = '#0a1628';
    return;
  }

  /* ---- Vertex shader ---- */
  const VS = `
    attribute vec2 a_pos;
    varying vec2 vUv;
    void main() {
      vUv = a_pos * 0.5 + 0.5;
      gl_Position = vec4(a_pos, 0.0, 1.0);
    }
  `;

  /* ---- Fragment shader (Nouveau Balatro importé de React Bits) ---- */
  const FS = `
    precision highp float;
    #define PI 3.14159265359

    uniform float iTime;
    uniform vec3 iResolution;
    uniform float uSpinRotation;
    uniform float uSpinSpeed;
    uniform vec2 uOffset;
    uniform vec4 uColor1;
    uniform vec4 uColor2;
    uniform vec4 uColor3;
    uniform float uContrast;
    uniform float uLighting;
    uniform float uSpinAmount;
    uniform float uPixelFilter;
    uniform float uSpinEase;
    uniform bool uIsRotate;
    uniform vec2 uMouse;

    varying vec2 vUv;

    vec4 effect(vec2 screenSize, vec2 screen_coords) {
        float pixel_size = length(screenSize.xy) / uPixelFilter;
        vec2 uv = (floor(screen_coords.xy * (1.0 / pixel_size)) * pixel_size - 0.5 * screenSize.xy) / length(screenSize.xy) - uOffset;
        float uv_len = length(uv);
        
        float speed = (uSpinRotation * uSpinEase * 0.2);
        if(uIsRotate){
           speed = iTime * speed;
        }
        speed += 302.2;
        
        float mouseInfluence = (uMouse.x * 2.0 - 1.0);
        speed += mouseInfluence * 0.1;
        
        float new_pixel_angle = atan(uv.y, uv.x) + speed - uSpinEase * 20.0 * (uSpinAmount * uv_len + (1.0 - uSpinAmount));
        vec2 mid = (screenSize.xy / length(screenSize.xy)) / 2.0;
        uv = (vec2(uv_len * cos(new_pixel_angle) + mid.x, uv_len * sin(new_pixel_angle) + mid.y) - mid);
        
        uv *= 30.0;
        float baseSpeed = iTime * uSpinSpeed;
        speed = baseSpeed + mouseInfluence * 2.0;
        
        vec2 uv2 = vec2(uv.x + uv.y);
        
        for(int i = 0; i < 5; i++) {
            uv2 += sin(max(uv.x, uv.y)) + uv;
            uv += 0.5 * vec2(
                cos(5.1123314 + 0.353 * uv2.y + speed * 0.131121),
                sin(uv2.x - 0.113 * speed)
            );
            uv -= cos(uv.x + uv.y) - sin(uv.x * 0.711 - uv.y);
        }
        
        float contrast_mod = (0.25 * uContrast + 0.5 * uSpinAmount + 1.2);
        float paint_res = min(2.0, max(0.0, length(uv) * 0.035 * contrast_mod));
        float c1p = max(0.0, 1.0 - contrast_mod * abs(1.0 - paint_res));
        float c2p = max(0.0, 1.0 - contrast_mod * abs(paint_res));
        float c3p = 1.0 - min(1.0, c1p + c2p);
        float light = (uLighting - 0.2) * max(c1p * 5.0 - 4.0, 0.0) + uLighting * max(c2p * 5.0 - 4.0, 0.0);
        
        return (0.3 / uContrast) * uColor1 + (1.0 - 0.3 / uContrast) * (uColor1 * c1p + uColor2 * c2p + vec4(c3p * uColor3.rgb, c3p * uColor1.a)) + light;
    }

    void main() {
        vec2 uv = vUv * iResolution.xy;
        gl_FragColor = effect(iResolution.xy, uv);
    }
  `;

  /* ---- Compilation ---- */
  function compileShader(type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.error('[BG] Shader error:', gl.getShaderInfoLog(sh));
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  const vs = compileShader(gl.VERTEX_SHADER, VS);
  const fs = compileShader(gl.FRAGMENT_SHADER, FS);
  if (!vs || !fs) return;

  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.useProgram(prog);

  /* ---- Configuration du Quad plein écran ---- */
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const posLoc = gl.getAttribLocation(prog, 'a_pos');
  gl.enableVertexAttribArray(posLoc);
  gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

  /* ---- Initialisation des Uniforms ---- */
  const uTime = gl.getUniformLocation(prog, 'iTime');
  const uRes = gl.getUniformLocation(prog, 'iResolution');
  const uMouse = gl.getUniformLocation(prog, 'uMouse');

  function hexToRgba(hex) {
    return [
      parseInt(hex.slice(1, 3), 16) / 255,
      parseInt(hex.slice(3, 5), 16) / 255,
      parseInt(hex.slice(5, 7), 16) / 255,
      1.0
    ];
  }

  gl.uniform1f(gl.getUniformLocation(prog, 'uSpinRotation'), -2.0);
  gl.uniform1f(gl.getUniformLocation(prog, 'uSpinSpeed'), 7.0);
  gl.uniform2f(gl.getUniformLocation(prog, 'uOffset'), 0.0, 0.0);

  gl.uniform4fv(gl.getUniformLocation(prog, 'uColor1'), hexToRgba('#DE443B'));
  gl.uniform4fv(gl.getUniformLocation(prog, 'uColor2'), hexToRgba('#006BB4'));
  gl.uniform4fv(gl.getUniformLocation(prog, 'uColor3'), hexToRgba('#162325'));

  gl.uniform1f(gl.getUniformLocation(prog, 'uContrast'), 3.5);
  gl.uniform1f(gl.getUniformLocation(prog, 'uLighting'), 0.4);
  gl.uniform1f(gl.getUniformLocation(prog, 'uSpinAmount'), 0.25);
  gl.uniform1f(gl.getUniformLocation(prog, 'uPixelFilter'), 745.0);
  gl.uniform1f(gl.getUniformLocation(prog, 'uSpinEase'), 1.0);
  gl.uniform1i(gl.getUniformLocation(prog, 'uIsRotate'), 0);

  /* ---- Interactions Souris ---- */
  let mx = 0.5, my = 0.5, txm = 0.5, tym = 0.5;
  window.addEventListener('mousemove', e => {
    txm = e.clientX / window.innerWidth;
    tym = 1.0 - e.clientY / window.innerHeight;
  });

  /* ---- Redimensionnement ---- */
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = window.innerWidth * dpr;
    canvas.height = window.innerHeight * dpr;
    gl.viewport(0, 0, canvas.width, canvas.height);
  }
  window.addEventListener('resize', resize);
  resize();

  /* ---- Boucle de Rendu ---- */
  const t0 = performance.now();
  function render() {
    mx += (txm - mx) * 0.06;
    my += (tym - my) * 0.06;

    gl.uniform1f(uTime, (performance.now() - t0) / 1000);
    gl.uniform3f(uRes, canvas.width, canvas.height, 1.0);
    gl.uniform2f(uMouse, mx, my);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    requestAnimationFrame(render);
  }
  render();
})();

// ── Copy buttons ───────────────────────────────────────────────────────────

document.querySelectorAll('.copy-btn').forEach(btn => {
  btn.addEventListener('click', async () => {
    const target = document.getElementById(btn.dataset.target);
    if (!target || !target.textContent.trim()) return;
    await navigator.clipboard.writeText(target.textContent.trim());
    btn.textContent = '✅';
    btn.classList.add('copied');
    setTimeout(() => { btn.textContent = '📋'; btn.classList.remove('copied'); }, 1500);
  });
});