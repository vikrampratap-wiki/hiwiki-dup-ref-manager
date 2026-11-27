# hiwiki-dup-ref-manager (`DupRefFixer.js`)

**द्विरुक्त सन्दर्भ प्रबन्धक / Unified Duplicate Reference Manager for Hindi Wikipedia (`v6.0.0`)**

`hiwiki-dup-ref-manager` is a modular, thoroughly tested rewrite of the Hindi Wikipedia userscript `DupRefFixer.js`. It detects, tags, and safely consolidates duplicate `<ref>` citations across Hindi Wikipedia articles while strictly respecting MediaWiki Cite rules, Devanagari/Unicode typography, List-Defined References (LDR), and modern MediaWiki DOM structures.

---

## Key Features / प्रमुख विशेषताएँ

- **Mode 1 — Scan, Prefilter & Maintenance Tagging (`स्कैन एवं टैगिंग मोड`)**
  - Loads article lists from categories, template transclusions, `allpages` prefixes, random pages, user contributions, or manual worklists on `Special:BlankPage/DupRef` (`विशेष:खाली_पृष्ठ/DupRef`).
  - Two-stage prefiltering (`wikitext_fast` and `exact_parallel`) with resumable `Stop` handling that preserves untested candidate pages.
  - Similarity-threshold-aware caching (`#drm-min-sim`) and `skipTagged` filtering for articles already carrying maintenance templates or featured/good article categories.
  - Safe insertion of `{{Duplicated citations}}` (with `|reason=` escaping for `|`, `{{`, `}}` and comment-aware section heading detection such as `== सन्दर्भ == <!-- ... -->`).
- **Mode 2 — Fix, Diff Compare & Save (`एकीकरण एवं सहेजना मोड`)**
  - Consolidates duplicate citations by normalized URL (with tracking param stripping for `utm_*`, `fbclid`, `gclid`, etc.), canonical scholarly identifiers (`doi`, `pmid` ↔ `pubmed`, `pmc` ↔ `pmc`, `jstor` ↔ `jstor.org`, `bibcode` ↔ `adsabs`, `arxiv`, `isbn-10` ↔ `isbn-13`), and similarity threshold (`url_and_sim` or `exact_only`), also accessible via `Special:BlankPage/RefResolver?targetpage=...`.
  - Opt-in `{{rp}}` page-consolidation (`#drm-use-rp`) for same-source different-page citations (keeping strict page separation by default), Inline ↔ LDR reference reuse (reusing `<references>` / `{{Reflist|refs=...}}` names without modifying LDR) + `{{r|...}}` remapping, and safe cross-cluster metadata enrichment (`author`, `archive-url`, `date`, etc.).
  - Collapses adjacent duplicate tags (`<ref>u</ref><ref>u</ref>` → `<ref name="...">u</ref>`) and out-of-order consecutive repeat tags.
  - Built-in MediaWiki `action=compare` wikitext diff AND rendered **Visual Diff + Full WYSIWYG Preview** (`विकिटेक्स्ट अंतर` + `यथादृश्य अंतर एवं पूर्वावलोकन` via `action=parse`), selective per-cluster checkboxes (`.drm-cluster-chk`) in Review Mode, `< 40%` low-similarity risk warnings at `minSim=0`, single-page save, and batch save with descriptive Hindi edit summaries.
  - Removes `{{Duplicated citations}}` / `{{Duplicated_citations}}` / `{{साँचा:Duplicated citations}}` and aliases only when no unresolved duplicates remain (unless explicitly overridden).
- **Mode 3 — Wikitext Sandbox & Draft Persistence (`सैंडबॉक्स परीक्षण एवं ड्राफ्ट सुरक्षा`)**
  - Offline zero-API dry-run Sandbox tab (`#drm-tab-sandbox`) supporting `{{rp}}` toggles, instant wikitext copy, and side-by-side rendered Visual Preview (`विकिटेक्स्ट + यथादृश्य पूर्वावलोकन देखें`).
  - Automatic `sessionStorage` (`drm_hiwiki_draft_v1`) worklist, mode, & `useRp` state preservation across accidental reloads.
- **On-Page Duplicate Checker (`लेख-स्तरीय परीक्षक`)**
  - Automatically inspects article views (`wgNamespaceNumber === 0` or `सदस्य:` namespace `2`, `wgAction === 'view'`, non-diff) across modern `.mw-heading` (`h1`–`h6`), legacy headings, `.reflist`, `.mw-references-wrap`, and bare `ol.references` sections.
  - Renders a collapsible `.duplicate-references-table` above each affected reference list with hover highlighting, similarity indicators, direct tagging, and an in-place `[यहीं प्रीव्यू एवं ठीक करें]` modal offering both **Wikitext Diff** and **Visual Diff + Full Preview** plus a live `{{rp}}` toggle.
- **MediaWiki Cite & Devanagari Compliance (`Cite एवं देवनागरी मानक`)**
  - Case-sensitive `name` and `group` handling (`"News"` vs `"news"`), non-integer and non-conflicted name preference (never hijacking broken duplicate-name citations or `name="1"`), `follow` / `extends` preservation, and structure-aware `bestRef` selection preferring `{{Cite}}` templates and `|archive-url=`.
  - Strict protection of `<!-- ... -->`, `<nowiki>`, `<pre>`, `<syntaxhighlight>`, `<source>`, `<code>`, `<math>`, `<timeline>`, `<score>`, `<graph>`, `<mapframe>`, `<hiero>`, `<ce>`, `<chem>`, `<templatedata>`, `<noinclude>`, `<includeonly>`, `<onlyinclude>`, and LDR blocks (`<references>...</references>`, `{{Reflist|refs=...}}`).
  - Unicode/Devanagari page-range differentiation (`47 से 49 पृष्ठ तक`, `49 से 52`, `54 से 74 पृष्ठ तक`, `पृ.`, `पृ॰`, `पृष्ठ संख्या`, Devanagari digits `०-९`, Roman/alphanumeric pages), structural/legal/scriptural locators (`volume`, `भाग`, `खंड`, `अनुच्छेद`, `धारा`, `श्लोक`), balanced parsing of nested `{{...}}` and `[[...]]` inside `|quote=` / `|pages=`, shorthand back-reference protection (`Ibid.`, `वही, 47 से 49 पृष्ठ तक`), and immunity to false positives like `S&P 500` or title year spans.
  - Scoped `wikipedia.org` exclusion checking only the primary citation target (never discarding external citations that merely wikilink an author or publisher), `{{Webarchive}}` bracketed-URL fallback, plus `Api-User-Agent` headers on every `mw.Api` request.

---

## Repository Structure / रिपॉजिटरी संरचना

```text
hiwiki-dup-ref-manager/
├── AUDIT.md                    # Comprehensive Hindi technical audit of DupRefFixer.orig.js (26 bugs)
├── README.md                   # Project documentation
├── package.json                # Package metadata, build & test scripts (jsdom devDependency)
├── scripts/
│   └── build.js                # Topological bundler & validator -> dist/DupRefFixer.js
├── dist/
│   └── DupRefFixer.js          # Single-file Wikipedia-ready bundle (// <nowiki> ... // </nowiki>)
├── src/
│   ├── core/
│   │   ├── constants.js        # Version, UA, Hindi months, headings, template aliases, ID types
│   │   ├── wikitextRanges.js   # Protected tag/comment ranges & LDR range detection
│   │   ├── urlAndIds.js        # URL normalization, archive filter, primary target & IDs
│   │   ├── similarity.js       # Length-diff early-exit 2-row DP Levenshtein similarity
│   │   ├── differentiation.js  # Balanced template params, Devanagari pages, shorthand checks
│   │   ├── refParser.js        # Quote-aware, LDR-bounded <ref> tokenizer
│   │   ├── templateOps.js      # Maintenance template detection, insertion, escaping & removal
│   │   └── wikitextFixer.js    # Cite-compliant clustering, naming, rewrite & repeat collapse
│   ├── mw/
│   │   └── apiClient.js        # mw.Api wrapper with Api-User-Agent & normalized errors
│   ├── dom/
│   │   ├── domScanner.js       # DOM reference extraction, Excerpt guard & ID/URL parity
│   │   └── onPageChecker.js    # Modern/legacy heading detection & on-page table injection
│   └── ui/
│       ├── worklist.js         # Worklist sanitization preserving numeric-prefix titles
│       ├── specialPageState.js # Versioned scan/fix caches, pagination & prefilter state
│       ├── specialPageUI.js    # Special:BlankPage/DupRef & RefResolver interface
│       └── bootstrap.js        # Portlets, route dispatch & auto-initialization
└── tests/
    ├── unit/                   # Unit & bundle tests (core, dom, ui, bundle.test.js)
    └── e2e/                    # Opaque-box JSDOM + mocked mw E2E suite (Tiers 1–5)
```

---

## Installation on Hindi Wikipedia / हिन्दी विकिपीडिया पर स्थापना

### Option 1: Load via `common.js` (`mw.loader.load`)

Add the following line to your Hindi Wikipedia [`Special:MyPage/common.js`](https://hi.wikipedia.org/wiki/Special:MyPage/common.js):

```javascript
mw.loader.load('https://hi.wikipedia.org/w/index.php?title=User:YOUR_USERNAME/DupRefFixer.js&action=raw&ctype=text/javascript');
```

### Option 2: Direct Paste into User Script Page (`सीधे यूज़रस्क्रिप्ट पृष्ठ पर पेस्ट करें`)

1. Build or download [`dist/DupRefFixer.js`](dist/DupRefFixer.js).
2. Create or edit `User:<YourUsername>/DupRefFixer.js` on Hindi Wikipedia.
3. Paste the entire contents of `dist/DupRefFixer.js` directly into the wiki editor and save.
   - Because `dist/DupRefFixer.js` begins with `// <nowiki>` and ends with `// </nowiki>`, MediaWiki will not misinterpret wikitext syntax inside the JavaScript source, and the bundle contains zero `require(` or `module.exports` statements.
4. Load it from your `common.js` using `mw.loader.load(...)` as shown above, and open **द्विरुक्त सन्दर्भ प्रबन्धक** from the sidebar Tools (`p-tb`) or Navigation (`p-navigation`) menu (or visit `Special:BlankPage/DupRef`).

---

## Development, Build & Testing / विकास, बिल्ड एवं परीक्षण

### Prerequisites
- **Node.js** `>= 18.0.0` (uses the built-in `node:test` runner and `node:vm`)

### Setup

```bash
npm install
```

### Build Single-File Bundle (`npm run build`)

```bash
npm run build
node -c dist/DupRefFixer.js
```

`scripts/build.js` reads all 15 modules under `src/` in topological dependency order, strips `// @bundle-ignore-start` … `// @bundle-ignore-end` blocks and per-file `'use strict';` headers, wraps everything inside an IIFE `(function (window, document, mw, $) { ... })(window, document, mw, jQuery);` with `// <nowiki>` … `// </nowiki>` guards, asserts zero `require(` or `module.exports` leaks, and verifies syntax via `vm.Script` and `node -c`.

### Run Tests (`npm test`)

```bash
# Run all unit + E2E tests
npm test

# Run only unit tests (core, dom, ui, bundle)
node --test "tests/unit/**/*.test.js"

# Run only E2E tests (requires dist/DupRefFixer.js built first)
node --test "tests/e2e/**/*.test.js"
```

### Continuous Integration (GitHub Actions)

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on pushes and pull requests to `main` (Node.js 22): builds `dist/DupRefFixer.js`, checks syntax via `node -c dist/DupRefFixer.js`, verifies `dist/DupRefFixer.js` is in sync with `src/` via `git diff --exit-code dist/DupRefFixer.js`, and runs `npm test`.

---

## Architecture & Audit Reference / वास्तुकला एवं ऑडिट संदर्भ

For a detailed Hindi technical analysis of the 26 parser, Cite-compliance, Devanagari differentiation, DOM, API, and state-management defects identified in the original 2,962-line script `DupRefFixer.orig.js`—along with exact line numbers and architectural fixes—see [`AUDIT.md`](AUDIT.md).

---

## License / लाइसेंस

Released under the **MIT License** (see [`package.json`](package.json)).
