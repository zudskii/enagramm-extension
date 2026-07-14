// Service worker (Manifest V3).
//
// Chrome's built-in PDF viewer renders PDFs inside an internal plugin whose
// text is NOT reachable from a content script. To reliably read and highlight
// sentences we render the PDF ourselves with a bundled copy of PDF.js.
//
// This worker uses declarativeNetRequest to transparently redirect any
// navigation to a *.pdf URL to our own viewer page (viewer.html), passing the
// original URL along as ?file=... The viewer then loads the PDF locally.
//
// Nothing is ever sent to an external server.

const VIEWER_URL = chrome.runtime.getURL("viewer.html");

// Redirect rule: match a top-level navigation to an http(s):// or file:// URL
// that ends in ".pdf" (optionally followed by a query string / fragment) and
// send it to our viewer. \\1 is the full captured original URL.
const PDF_REDIRECT_RULE = {
  id: 1,
  priority: 1,
  action: {
    type: "redirect",
    redirect: {
      regexSubstitution: VIEWER_URL + "?file=\\1",
    },
  },
  condition: {
    regexFilter: "^((?:https?|file)://[^#]*\\.pdf(?:[?#].*)?)$",
    resourceTypes: ["main_frame"],
  },
};

async function installRules() {
  try {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [PDF_REDIRECT_RULE.id],
      addRules: [PDF_REDIRECT_RULE],
    });
    console.log("[PDF Sentence Navigator] redirect rule installed.");
  } catch (err) {
    console.error("[PDF Sentence Navigator] failed to install rule:", err);
  }
}

chrome.runtime.onInstalled.addListener(installRules);
chrome.runtime.onStartup.addListener(installRules);

// Clicking the toolbar icon opens the viewer with a manual "Open PDF" button,
// handy for testing local files without changing any Chrome settings.
chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: VIEWER_URL });
});
