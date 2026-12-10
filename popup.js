/* global PDFLib, pdfjsLib, chrome */
'use strict';

const { PDFDocument, rgb } = PDFLib;
pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('lib/pdf.worker.min.js');

// Fixed inner line — always 1mm from the artwork, not user-adjustable.
const INNER_LINE_MM = 1;
const DEFAULT_CUTLINE_MM = 6;
const MM_TO_PT = 2.834645669;

// ── UI refs ────────────────────────────────────────────────────────────────
const stateDetecting = document.getElementById('stateDetecting');
const stateNoPdf     = document.getElementById('stateNoPdf');
const stateReady     = document.getElementById('stateReady');
const pdfNameEl      = document.getElementById('pdfName');
const pdfSrcEl       = document.getElementById('pdfSrc');
const previewBox     = document.getElementById('previewBox');
const previewLoading = document.getElementById('previewLoading');
const statusEl       = document.getElementById('status');
const marginInput    = document.getElementById('marginInput');
const downloadBtn    = document.getElementById('downloadBtn');
const printBtn       = document.getElementById('printBtn');
const dropzone       = document.getElementById('dropzone');
const fileInput      = document.getElementById('fileInput');
const manualLinkBtn  = document.getElementById('manualLinkBtn');

let pdfBuffer  = null;
let outputName = 'sticker.pdf';

// ── Boot: restore last-used margin, then check active tab ─────────────────
(async () => {
  try {
    const saved = await chrome.storage.local.get('cutlineMarginMm');
    if (saved && typeof saved.cutlineMarginMm === 'number') {
      marginInput.value = saved.cutlineMarginMm;
    } else {
      marginInput.value = DEFAULT_CUTLINE_MM;
    }
  } catch (err) {
    marginInput.value = DEFAULT_CUTLINE_MM;
  }

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const url = tab?.url || '';

    if (url.toLowerCase().endsWith('.pdf') || url.includes('.pdf?')) {
      show(stateDetecting);
      try {
        const resp = await fetch(url);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        pdfBuffer = await resp.arrayBuffer();

        const filename = url.split('/').pop().split('?')[0];
        outputName = filename;
        pdfNameEl.textContent = filename;
        pdfSrcEl.textContent  = 'from current tab';

        show(stateReady);
        await buildPreview();
      } catch (err) {
        console.warn('Could not auto-fetch PDF:', err);
        show(stateNoPdf);
      }
    } else {
      show(stateNoPdf);
    }
  } catch (err) {
    console.error(err);
    show(stateNoPdf);
  }
})();

function show(el) {
  [stateDetecting, stateNoPdf, stateReady].forEach(s => s.style.display = 'none');
  el.style.display = 'block';
}

// ── Manual upload fallback (kept, but tucked behind a quiet link) ─────────
manualLinkBtn.addEventListener('click', () => {
  const opening = !dropzone.classList.contains('open');
  dropzone.classList.toggle('open', opening);
  manualLinkBtn.textContent = opening ? 'hide upload' : 'upload a file instead';
});
dropzone.addEventListener('click', () => fileInput.click());
dropzone.addEventListener('dragover', e => { e.preventDefault(); dropzone.classList.add('drag'); });
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag'));
dropzone.addEventListener('drop', async e => {
  e.preventDefault();
  dropzone.classList.remove('drag');
  const f = e.dataTransfer.files[0];
  if (f) await loadFile(f);
});
fileInput.addEventListener('change', async e => {
  const f = e.target.files[0];
  if (f) await loadFile(f);
});

async function loadFile(file) {
  setStatus('Reading…', 'loading');
  pdfBuffer = await file.arrayBuffer();
  outputName = file.name;
  pdfNameEl.textContent = file.name;
  pdfSrcEl.textContent  = 'uploaded manually';
  show(stateReady);
  await buildPreview();
}

// ── Margin change ─────────────────────────────────────────────────────────
marginInput.addEventListener('change', async () => {
  const val = parseFloat(marginInput.value);
  if (!isNaN(val)) {
    try { await chrome.storage.local.set({ cutlineMarginMm: val }); } catch (err) { /* non-fatal */ }
  }
  if (pdfBuffer) {
    downloadBtn.disabled = true;
    printBtn.disabled    = true;
    await buildPreview();
  }
});

// ── DOWNLOAD: File System Access API (save picker) ────────────────────────
downloadBtn.addEventListener('click', async () => {
  setStatus('Generating…', 'loading');
  downloadBtn.disabled = true;
  printBtn.disabled    = true;
  try {
    const bytes = await addCutLines(pdfBuffer);

    // Show a "Save As" dialog so the user picks the location
    if (window.showSaveFilePicker) {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: outputName,
          types: [{
            description: 'PDF Document',
            accept: { 'application/pdf': ['.pdf'] }
          }]
        });
        const writable = await handle.createWritable();
        await writable.write(new Blob([bytes], { type: 'application/pdf' }));
        await writable.close();
        setStatus('✅ Saved!', 'ok');
      } catch (pickerErr) {
        if (pickerErr.name === 'AbortError') {
          // User cancelled the picker — that's fine
          setStatus('Save cancelled.', '');
        } else {
          throw pickerErr;
        }
      }
    } else {
      // Fallback for environments where picker isn't available
      triggerDownload(bytes, outputName);
      setStatus('✅ Downloaded!', 'ok');
    }
  } catch (err) {
    setStatus('Error: ' + err.message, 'error');
  } finally {
    downloadBtn.disabled = false;
    printBtn.disabled    = false;
  }
});

// ── PRINT: store PDF in session storage, open print page which reads it ───
printBtn.addEventListener('click', async () => {
  setStatus('Preparing print…', 'loading');
  downloadBtn.disabled = true;
  printBtn.disabled    = true;
  try {
    const bytes = await addCutLines(pdfBuffer);

    // Convert to base64 and stash in session storage
    const base64 = arrayBufferToBase64(bytes);
    await chrome.storage.session.set({ printPdfBase64: base64 });

    // Open the print helper page — it will read from storage and call print()
    await chrome.tabs.create({ url: chrome.runtime.getURL('print.html'), active: true });

    setStatus('✅ Print dialog opening…', 'ok');
  } catch (err) {
    setStatus('Error: ' + err.message, 'error');
  } finally {
    downloadBtn.disabled = false;
    printBtn.disabled    = false;
  }
});

// ── Core: find non-white bounding box ─────────────────────────────────────
async function findContentBBox(arrayBuffer, pageNo = 1) {
  const pdf      = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const page     = await pdf.getPage(pageNo);
  const viewport = page.getViewport({ scale: 2 });

  const canvas  = document.createElement('canvas');
  canvas.width  = viewport.width;
  canvas.height = viewport.height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;

  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const w = canvas.width, h = canvas.height;
  const scale = 2;
  const thr = 250;

  // Coarse grid (CELL px per cell). A cell is "ink" if any pixel in it isn't white.
  const CELL = 4;
  const gw = Math.ceil(w / CELL), gh = Math.ceil(h / CELL);
  const ink = new Uint8Array(gw * gh);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (imgData[i+3] > 0 && (imgData[i] < thr || imgData[i+1] < thr || imgData[i+2] < thr)) {
        ink[((y / CELL) | 0) * gw + ((x / CELL) | 0)] = 1;
      }
    }
  }

  // Grow the ink so pieces of one sticker merge, but separate stickers (with a
  // real gap between them) stay apart. R cells each side => gaps <= 2R cells merge.
  const R = 6; // 6 cells = 12pt each side, so gaps up to ~24pt are bridged
  const tmp = new Uint8Array(gw * gh), grown = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    if (!ink[y*gw+x]) continue;
    for (let k = Math.max(0, x-R); k <= Math.min(gw-1, x+R); k++) tmp[y*gw+k] = 1;
  }
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    if (!tmp[y*gw+x]) continue;
    for (let k = Math.max(0, y-R); k <= Math.min(gh-1, y+R); k++) grown[k*gw+x] = 1;
  }

  // Label connected blobs of grown ink; bbox each from the ORIGINAL ink only.
  const seen = new Uint8Array(gw * gh);
  const boxes = [];
  for (let sy = 0; sy < gh; sy++) for (let sx = 0; sx < gw; sx++) {
    const s0 = sy*gw+sx;
    if (!grown[s0] || seen[s0]) continue;
    let minX = gw, minY = gh, maxX = -1, maxY = -1;
    const stack = [s0]; seen[s0] = 1;
    while (stack.length) {
      const c = stack.pop(), cx = c % gw, cy = (c / gw) | 0;
      if (ink[c]) {
        if (cx < minX) minX = cx; if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy; if (cy > maxY) maxY = cy;
      }
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = cx+dx, ny = cy+dy;
        if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
        const n = ny*gw+nx;
        if (grown[n] && !seen[n]) { seen[n] = 1; stack.push(n); }
      }
    }
    if (maxX < 0) continue;
    const box = {
      x0: minX*CELL/scale, y0: minY*CELL/scale,
      x1: Math.min(w, (maxX+1)*CELL)/scale, y1: Math.min(h, (maxY+1)*CELL)/scale,
    };
    // ignore specks (< ~10pt in both directions)
    if ((box.x1-box.x0) < 10 && (box.y1-box.y0) < 10) continue;
    boxes.push(box);
  }

  const pageW = viewport.width/scale, pageH = viewport.height/scale;
  if (!boxes.length) boxes.push({ x0:0, y0:0, x1:pageW, y1:pageH });
  return { boxes, pageW, pageH, canvas };
}

// Given the artwork bbox, returns the two offset rectangles: the fixed
// 1mm inner line and the (adjustable) outer cutline, both clamped to page.
function computeLineRects(bbox, cutlineMm, pageW, pageH) {
  const mInner = INNER_LINE_MM * MM_TO_PT;
  const mOuter = cutlineMm * MM_TO_PT;

  const inner = {
    x0: Math.max(0, bbox.x0 - mInner),
    y0: Math.max(0, bbox.y0 - mInner),
    x1: Math.min(pageW, bbox.x1 + mInner),
    y1: Math.min(pageH, bbox.y1 + mInner),
  };
  const outer = {
    x0: Math.max(0, bbox.x0 - mOuter),
    y0: Math.max(0, bbox.y0 - mOuter),
    x1: Math.min(pageW, bbox.x1 + mOuter),
    y1: Math.min(pageH, bbox.y1 + mOuter),
  };
  return { inner, outer };
}

// ── Build preview ─────────────────────────────────────────────────────────
async function buildPreview() {
  previewLoading.style.display = 'block';
  const oldImg = previewBox.querySelector('img');
  if (oldImg) oldImg.remove();
  setStatus('', '');

  try {
    const bbox   = await findContentBBox(pdfBuffer.slice(0));
    const canvas = bbox.canvas;
    const cutlineMm = parseFloat(marginInput.value) || 0;
    const scale  = 2;
    const ctx    = canvas.getContext('2d');

    for (const box of bbox.boxes) {
      const { inner, outer } = computeLineRects(box, cutlineMm, bbox.pageW, bbox.pageH);

      // Fixed 1mm line, closer to the artwork — solid, subtle.
      ctx.setLineDash([]);
      ctx.strokeStyle = '#2c7a4b';
      ctx.lineWidth   = 1.25;
      ctx.strokeRect(inner.x0 * scale, inner.y0 * scale,
                      (inner.x1 - inner.x0) * scale, (inner.y1 - inner.y0) * scale);

      // Adjustable cutline — dashed, as before.
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'red';
      ctx.lineWidth   = 1.5;
      ctx.strokeRect(outer.x0 * scale, outer.y0 * scale,
                      (outer.x1 - outer.x0) * scale, (outer.y1 - outer.y0) * scale);
    }

    const img = document.createElement('img');
    img.src = canvas.toDataURL('image/png');
    previewLoading.style.display = 'none';
    previewBox.appendChild(img);

    downloadBtn.disabled = false;
    printBtn.disabled    = false;
  } catch (err) {
    previewLoading.textContent = 'Preview failed.';
    setStatus(err.message, 'error');
  }
}

// ── Add cut lines ─────────────────────────────────────────────────────────
async function addCutLines(arrayBuffer) {
  const cutlineMm = parseFloat(marginInput.value) || 0;

  const pdfDoc = await PDFDocument.load(arrayBuffer);
  const pageCount = pdfDoc.getPageCount();

  // Every page of the PDF (a fleet can span several pages, up to 6 stickers each).
  for (let p = 0; p < pageCount; p++) {
    const bbox = await findContentBBox(arrayBuffer.slice(0), p + 1);
    const page = pdfDoc.getPage(p);
    const { height: pageH } = page.getSize();

    // One inner line + one outer cutline per sticker found on this page.
    for (const box of bbox.boxes) {
      const { inner, outer } = computeLineRects(box, cutlineMm, bbox.pageW, bbox.pageH);

      // Fixed 1mm line, closer to the artwork.
      page.drawRectangle({
        x: inner.x0, y: pageH - inner.y1,
        width:  inner.x1 - inner.x0,
        height: inner.y1 - inner.y0,
        borderColor: rgb(0.17, 0.48, 0.29),
        borderWidth: 0.5,
      });

      // Adjustable outer cutline.
      page.drawRectangle({
        x: outer.x0, y: pageH - outer.y1,
        width:  outer.x1 - outer.x0,
        height: outer.y1 - outer.y0,
        borderColor:     rgb(0, 0, 0),
        borderWidth:     0.5,
        borderDashArray: [2, 2],
      });
    }
  }

  return pdfDoc.save();
}

// ── Helpers ───────────────────────────────────────────────────────────────
function triggerDownload(bytes, filename) {
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function arrayBufferToBase64(buffer) {
  let binary = '';
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function setStatus(msg, type) {
  statusEl.textContent = msg;
  statusEl.className   = type;
}
