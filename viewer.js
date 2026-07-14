// PDF Sentence Navigator — viewer logic.
//
// Renders a PDF locally with PDF.js, splits its text into sentences, and lets
// the user step through sentences with Tab / Shift+Tab. The active sentence is
// highlighted using the CSS Custom Highlight API (no DOM mutation), with a
// fallback for older browsers. No network calls beyond loading the PDF bytes.

import * as pdfjsLib from "./lib/pdf.mjs";

pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("lib/pdf.worker.mjs");

const RENDER_SCALE = 1.5;

const viewerContainer = document.getElementById("viewerContainer");
const statusEl = document.getElementById("status");
const fileInput = document.getElementById("fileInput");
const emptyEl = document.getElementById("empty");

// --- Sentence navigation state -------------------------------------------

/** @type {{start:number, end:number}[]} */
let sentences = [];
/** @type {{node:Text, start:number, end:number}[]} */
let charMap = [];
let activeIndex = -1;

const supportsHighlightApi =
  typeof CSS !== "undefined" && CSS.highlights && typeof Highlight !== "undefined";

let highlight = null;
if (supportsHighlightApi) {
  highlight = new Highlight();
  CSS.highlights.set("active-sentence", highlight);
}
let fallbackSpans = [];

function setStatus(text) {
  statusEl.textContent = text;
}

// --- Loading --------------------------------------------------------------

function getFileParam() {
  // The redirect appends ?file=<original-url>. Grab everything after "?file="
  // so query strings inside the original URL survive.
  const marker = "?file=";
  const idx = location.href.indexOf(marker);
  if (idx === -1) return null;
  const raw = location.href.slice(idx + marker.length);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

async function loadDocument(source) {
  emptyEl?.remove();
  viewerContainer.innerHTML = "";
  sentences = [];
  charMap = [];
  activeIndex = -1;
  setStatus("Loading…");

  try {
    const pdf = await pdfjsLib.getDocument(source).promise;
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      await renderPage(page);
    }
    buildSentenceIndex();
    if (sentences.length) {
      setStatus(`${sentences.length} sentences · press Tab to start`);
    } else if (charMap.length) {
      setStatus(`No sentence with ${MIN_SENTENCE_WORDS}+ words found (short lines/labels are skipped).`);
    } else {
      setStatus("No selectable text found in this PDF.");
    }
  } catch (err) {
    console.error("[PDF Sentence Navigator]", err);
    setStatus("Failed to load PDF: " + (err?.message || err));
  }
}

async function renderPage(page) {
  const viewport = page.getViewport({ scale: RENDER_SCALE });
  const outputScale = window.devicePixelRatio || 1;

  const pageDiv = document.createElement("div");
  pageDiv.className = "page";
  pageDiv.style.width = `${Math.floor(viewport.width)}px`;
  pageDiv.style.height = `${Math.floor(viewport.height)}px`;
  // The text layer sizes itself with `var(--scale-factor)`.
  pageDiv.style.setProperty("--scale-factor", String(RENDER_SCALE));
  viewerContainer.appendChild(pageDiv);

  // Canvas (the rendered page image).
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  canvas.width = Math.floor(viewport.width * outputScale);
  canvas.height = Math.floor(viewport.height * outputScale);
  canvas.style.width = `${Math.floor(viewport.width)}px`;
  canvas.style.height = `${Math.floor(viewport.height)}px`;
  pageDiv.appendChild(canvas);

  await page.render({
    canvasContext: ctx,
    viewport,
    transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null,
  }).promise;

  // Text layer (invisible, selectable text positioned over the canvas).
  const textLayerDiv = document.createElement("div");
  textLayerDiv.className = "textLayer";
  pageDiv.appendChild(textLayerDiv);

  const textContent = await page.getTextContent();
  const textLayer = new pdfjsLib.TextLayer({
    textContentSource: textContent,
    container: textLayerDiv,
    viewport,
  });
  await textLayer.render();
}

// --- Sentence indexing ----------------------------------------------------

function buildSentenceIndex() {
  // Collect every text node inside the rendered text layers, in reading order.
  const walker = document.createTreeWalker(viewerContainer, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let node;
  while ((node = walker.nextNode())) {
    if (node.nodeValue && node.nodeValue.length > 0) nodes.push(node);
  }

  // Build one continuous string and remember which node each char came from.
  let fullText = "";
  charMap = [];
  for (const n of nodes) {
    const start = fullText.length;
    fullText += n.nodeValue;
    charMap.push({ node: n, start, end: fullText.length });
  }

  sentences = filterMeaningfulSentences(segmentSentences(fullText), fullText);
}

// Minimum word count for a segment to count as a real, navigable "sentence".
// PDF text layers put each visual line in its own text node, so headers /
// labels (name, title, email, phone, location — one item per line, no
// terminal punctuation) each get segmented as their own tiny "sentence" by
// Intl.Segmenter. That's noise for Tab navigation, so we drop anything below
// this threshold. Trade-off: legitimate very short sentences in body text
// (e.g. "Enjoy!") will also be skipped. Raise/lower this if that's an issue
// for the documents you actually use.
const MIN_SENTENCE_WORDS = 4;

// Counts "words" as runs of letters/digits, Unicode-aware (works for
// Georgian, English, mixed scripts, etc.) without relying on whitespace
// alone — a run like "zudskyy@gmail.com" or "+995579005710" still counts
// as a small number of tokens, not one long "word".
function countWords(str) {
  const matches = str.match(/[\p{L}\p{N}]+/gu);
  return matches ? matches.length : 0;
}

function filterMeaningfulSentences(rawSentences, text) {
  return rawSentences.filter(({ start, end }) => countWords(text.slice(start, end)) >= MIN_SENTENCE_WORDS);
}

function segmentSentences(text) {
  const result = [];

  // Preferred: Intl.Segmenter understands sentence boundaries across many
  // languages (English, Georgian, etc.).
  if (typeof Intl !== "undefined" && Intl.Segmenter) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: "sentence" });
    for (const { segment, index } of segmenter.segment(text)) {
      const lead = segment.length - segment.trimStart().length;
      const trimmed = segment.trim();
      if (!trimmed) continue;
      const start = index + lead;
      const end = start + trimmed.length;
      result.push({ start, end });
    }
    if (result.length) return result;
  }

  // Fallback: split on sentence-ending punctuation.
  const regex = /[^.!?。！？\n]+[.!?。！？]+["'”’)\]]*|\S[^.!?。！？\n]*$/g;
  let match;
  while ((match = regex.exec(text)) !== null) {
    const seg = match[0];
    const lead = seg.length - seg.trimStart().length;
    const trimmed = seg.trim();
    if (!trimmed) continue;
    const start = match.index + lead;
    result.push({ start, end: start + trimmed.length });
  }
  return result;
}

// Map a character offset to { node, offset-within-node }.
function locate(charOffset) {
  let lo = 0;
  let hi = charMap.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const entry = charMap[mid];
    if (charOffset < entry.start) hi = mid - 1;
    else if (charOffset >= entry.end) lo = mid + 1;
    else return { node: entry.node, offset: charOffset - entry.start };
  }
  // Clamp to the end of the last node.
  const last = charMap[charMap.length - 1];
  return { node: last.node, offset: last.node.nodeValue.length };
}

function buildRange(start, end) {
  const a = locate(start);
  const b = locate(end - 1); // last character actually in the sentence
  const range = document.createRange();
  range.setStart(a.node, a.offset);
  range.setEnd(b.node, b.offset + 1);
  return range;
}

// --- Highlighting & navigation -------------------------------------------

function clearFallback() {
  for (const span of fallbackSpans) span.classList.remove("active-sentence-fallback");
  fallbackSpans = [];
}

function highlightSentence(index) {
  const { start, end } = sentences[index];
  const range = buildRange(start, end);

  if (supportsHighlightApi) {
    highlight.clear();
    highlight.add(range);
  } else {
    // Fallback: tint the spans the range touches.
    clearFallback();
    for (const entry of charMap) {
      if (entry.end > start && entry.start < end) {
        const span = entry.node.parentElement;
        if (span) {
          span.classList.add("active-sentence-fallback");
          fallbackSpans.push(span);
        }
      }
    }
  }

  // Bring the active sentence into view.
  const target = range.startContainer.parentElement;
  target?.scrollIntoView({ block: "center", behavior: "smooth" });

  setStatus(`Sentence ${index + 1} / ${sentences.length}`);
}

function goToSentence(index) {
  if (!sentences.length) return;
  activeIndex = Math.max(0, Math.min(index, sentences.length - 1));
  highlightSentence(activeIndex);
}

function nextSentence() {
  goToSentence(activeIndex === -1 ? 0 : activeIndex + 1);
}

function prevSentence() {
  goToSentence(activeIndex === -1 ? 0 : activeIndex - 1);
}

// --- Events ---------------------------------------------------------------

window.addEventListener(
  "keydown",
  (e) => {
    if (e.key !== "Tab") return;
    // Ignore while composing with an IME.
    if (e.isComposing) return;
    e.preventDefault();
    if (e.shiftKey) prevSentence();
    else nextSentence();
  },
  true
);

fileInput?.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => loadDocument({ data: new Uint8Array(reader.result) });
  reader.readAsArrayBuffer(file);
});

// --- Boot -----------------------------------------------------------------

const fileParam = getFileParam();
if (fileParam) {
  loadDocument({ url: fileParam });
} else {
  setStatus("No PDF loaded");
}