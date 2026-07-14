# PDF Sentence Navigator (Chrome Extension)

A Chrome extension (Manifest V3) that lets you move between **sentences** inside
a PDF opened in Chrome using the keyboard:

- **`Tab`** — go to the next sentence
- **`Shift` + `Tab`** — go back to the previous sentence

The active sentence is visually highlighted in the document and scrolled into
view.

Everything runs **100% locally in the browser** — the PDF text is never sent to
any external server.

---

## How it works

Chrome's built-in PDF viewer renders PDFs inside an internal plugin whose text
is **not** accessible to an extension. To be able to read the text and highlight
individual sentences, this extension renders the PDF itself using a bundled copy
of [PDF.js](https://mozilla.github.io/pdf.js/) (Mozilla), which is included
locally in `lib/` (no CDN, no network).

1. A `declarativeNetRequest` rule in the service worker (`background.js`)
   transparently redirects any navigation to a `*.pdf` URL to the extension's
   own viewer page (`viewer.html`).
2. `viewer.js` renders each page (canvas + a selectable text layer) with PDF.js.
3. The text layer is flattened into one continuous string and split into
   sentences using `Intl.Segmenter` (with a punctuation-based regex fallback).
4. `Tab` / `Shift+Tab` move an index through the sentences. The current sentence
   is highlighted with the **CSS Custom Highlight API** (a plain-span fallback is
   used on browsers without it) and scrolled into view.

---

## Project structure

```
extension/
├── manifest.json      # MV3 manifest
├── background.js      # Service worker: redirects *.pdf → viewer.html
├── viewer.html        # The custom PDF viewer page
├── viewer.js          # Rendering + sentence splitting + Tab navigation
├── viewer.css         # Layout + PDF.js text-layer styles + highlight color
└── lib/
    ├── pdf.mjs         # PDF.js (bundled locally)
    └── pdf.worker.mjs  # PDF.js worker (bundled locally)
```

---

## Install in Chrome (Load unpacked)

1. Open **`chrome://extensions`**.
2. Turn on **Developer mode** (top-right toggle).
3. Click **Load unpacked**.
4. Select this **`extension/`** folder (the one containing `manifest.json`).

The extension is now installed. You'll see **"PDF Sentence Navigator"** in the
list.

### (Optional) Enable local `file://` PDFs

If you want the extension to automatically take over PDFs you open from your
computer (`file:///...`), click **Details** on the extension and enable
**"Allow access to file URLs"**. This is optional — see testing below.

---

## How to test the functionality

You have two easy ways to open a PDF in the viewer:

**Option A — any online PDF**
1. Navigate to any PDF link ending in `.pdf` (e.g. a paper or datasheet).
2. The extension automatically opens it inside its own viewer (you'll see the
   "PDF Sentence Navigator" toolbar at the top).

**Option B — pick a file manually (no settings needed)**
1. Click the **PDF Sentence Navigator** icon in the Chrome toolbar. A blank
   viewer tab opens.
2. Click **"Open PDF…"** and choose any PDF from your computer.

**Then check the navigation:**
1. Press **`Tab`** → the first sentence gets highlighted and scrolls into view.
2. Keep pressing **`Tab`** → the highlight moves forward one sentence at a time.
3. Press **`Shift` + `Tab`** → the highlight moves back one sentence.
4. The toolbar shows `Sentence X / N` so you can confirm the current position.

---

## Notes & limitations

- Auto-redirect matches URLs whose path ends in `.pdf`. For PDFs served without a
  `.pdf` extension, use **Option B** (the "Open PDF…" button).
- Sentence detection relies on the text embedded in the PDF. Scanned/image-only
  PDFs without a text layer have no selectable text to navigate.
- PDF.js is bundled under `lib/` and is licensed under the Apache License 2.0.
