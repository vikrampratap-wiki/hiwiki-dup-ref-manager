'use strict';

const _VP_REFLIST_PRESENT_RE = /<references\b|\{\{\s*(?:(?:template|साँचा|सांचा)\s*:\s*)?(?:reflist|सन्दर्भसूची|संदर्भसूची|टिप्पणीसूची|notelist)(?=[\s|}])/i;

function ensurePreviewRefList(wikitext) {
    const wt = String(wikitext || '');
    if (!wt.trim()) return wt;
    if (_VP_REFLIST_PRESENT_RE.test(wt)) {
        return wt;
    }
    if (/<ref\b|\{\{\s*(?:(?:template|साँचा|सांचा)\s*:\s*)?(?:r|sfn|sfnp|sfnm|efn|refn)(?=[\s|}])/i.test(wt)) {
        return wt + '\n\n== पूर्वावलोकन सन्दर्भ सूची ==\n{{सन्दर्भसूची}}';
    }
    return wt;
}

function _vpEscapeHtml(str) {
    return String(str === undefined || str === null ? '' : str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function _vpSanitizeHtmlToFragment(doc, rawHtml) {
    const tpl = doc.createElement('template');
    tpl.innerHTML = String(rawHtml || '');
    const root = doc.createElement('div');
    root.className = 'drm-vdiff-parsed-root mw-parser-output';
    root.appendChild(doc.importNode ? doc.importNode(tpl.content, true) : tpl.content.cloneNode(true));

    // Strip executable or layout-hijacking elements and event attributes from parsed output
    const dangerous = root.querySelectorAll('script, style, iframe, object, embed, link, meta, base, .mw-editsection');
    for (let i = 0; i < dangerous.length; i++) {
        const el = dangerous[i];
        if (el.parentNode) el.parentNode.removeChild(el);
    }

    const allEls = root.querySelectorAll('*');
    for (let i = 0; i < allEls.length; i++) {
        const el = allEls[i];
        const attrs = Array.from(el.attributes || []);
        for (let a = 0; a < attrs.length; a++) {
            const name = attrs[a].name.toLowerCase();
            const val = String(attrs[a].value || '').trim();
            if (name.indexOf('on') === 0) {
                el.removeAttribute(attrs[a].name);
            } else if ((name === 'href' || name === 'src' || name === 'xlink:href') && /^\s*(?:javascript|vbscript|data:text\/html):/i.test(val)) {
                el.removeAttribute(attrs[a].name);
            }
        }
        if (el.tagName && el.tagName.toLowerCase() === 'a') {
            const href = el.getAttribute('href') || '';
            if (href && href.charAt(0) !== '#') {
                el.setAttribute('target', '_blank');
                el.setAttribute('rel', 'noopener noreferrer');
            }
        }
    }

    return root;
}

function _vpGetBaseProseKey(blockEl) {
    const clone = blockEl.cloneNode(true);
    const refNodes = clone.querySelectorAll('sup.reference, span.reference, .mw-cite-backlink');
    for (let i = 0; i < refNodes.length; i++) {
        const n = refNodes[i];
        if (n.parentNode) n.parentNode.removeChild(n);
    }
    return (clone.textContent || '').replace(/\s+/g, ' ').trim();
}

function _vpGetNormalizedTextWithRefs(el) {
    return (el && el.textContent ? el.textContent : '').replace(/\s+/g, ' ').trim();
}

function _vpIsInsideRefListOrNav(el) {
    if (!el || !el.closest) return false;
    return Boolean(
        el.closest('ol.references, .reflist, .mw-references-wrap, .navbox, .toc, .duplicate-references-table')
    );
}

const _VP_BLOCK_SELECTOR = 'p, li, dd, dt, blockquote, h1, h2, h3, h4, h5, h6, td, th';

function _vpExtractBodyBlocks(rootEl) {
    const rawBlocks = Array.from(rootEl.querySelectorAll(_VP_BLOCK_SELECTOR));
    const blocks = [];
    for (let i = 0; i < rawBlocks.length; i++) {
        const el = rawBlocks[i];
        if (_vpIsInsideRefListOrNav(el)) continue;
        // Skip outer container if a child block inside it handles finer granularity
        if (el.querySelector && el.querySelector('p, li, dd, dt, blockquote, td, th')) continue;
        const fullText = _vpGetNormalizedTextWithRefs(el);
        if (!fullText) continue;
        blocks.push({
            tag: el.tagName ? el.tagName.toLowerCase() : 'p',
            html: el.innerHTML,
            textWithRefs: fullText,
            baseProseKey: _vpGetBaseProseKey(el)
        });
    }
    return blocks;
}

function _vpExtractRefListItems(rootEl) {
    const lists = Array.from(rootEl.querySelectorAll('ol.references, .reflist > ol, .mw-references-wrap > ol'));
    const items = [];
    const seenLis = new Set();
    let globalCounter = 0;
    for (let l = 0; l < lists.length; l++) {
        const ol = lists[l];
        if (ol.closest && ol.closest('li')) continue;
        const lis = Array.from(ol.children || []);
        for (let i = 0; i < lis.length; i++) {
            const li = lis[i];
            if (!li.tagName || li.tagName.toLowerCase() !== 'li' || seenLis.has(li)) continue;
            seenLis.add(li);
            globalCounter++;
            const refTextSpan = li.querySelector('.reference-text') || li;
            const normText = _vpGetNormalizedTextWithRefs(refTextSpan);
            const clone = refTextSpan.cloneNode(true);
            const backlinks = clone.querySelectorAll('.mw-cite-backlink');
            for (let b = 0; b < backlinks.length; b++) {
                if (backlinks[b].parentNode) backlinks[b].parentNode.removeChild(backlinks[b]);
            }
            const cleanCiteText = _vpGetNormalizedTextWithRefs(clone);
            const backlinkCount = li.querySelectorAll('.mw-cite-backlink a').length || (li.querySelector('.mw-cite-backlink') ? 1 : 0);
            items.push({
                num: globalCounter,
                id: li.id || ('ref-' + globalCounter),
                html: li.innerHTML,
                cleanCiteText: cleanCiteText || normText,
                backlinkCount: backlinkCount
            });
        }
    }
    return items;
}

function _vpHighlightRefMarkup(html) {
    // Wrap inline Cite superscripts/rp spans visually inside diff snippets without corrupting HTML
    return String(html || '').replace(
        /(<sup\b[^>]*class="[^"]*\breference\b[^"]*"[^>]*>[\s\S]*?<\/sup>|<span\b[^>]*class="[^"]*\breference\b[^"]*"[^>]*>[\s\S]*?<\/span>)/gi,
        '<mark class="drm-vdiff-ref-mark">$1</mark>'
    );
}

function buildVisualDiffAndPreviewHtml(doc, oldHtml, newHtml, opts) {
    const options = opts || {};
    const oldRoot = _vpSanitizeHtmlToFragment(doc, oldHtml);
    const newRoot = _vpSanitizeHtmlToFragment(doc, newHtml);

    const oldBlocks = _vpExtractBodyBlocks(oldRoot);
    const newBlocks = _vpExtractBodyBlocks(newRoot);

    const oldRefs = _vpExtractRefListItems(oldRoot);
    const newRefs = _vpExtractRefListItems(newRoot);

    // Match body blocks by baseProseKey (cursor-aligned so repeated sentences don't cross-pair)
    const changedBlocks = [];
    const unmatchedOldByKey = new Map();
    for (let i = 0; i < oldBlocks.length; i++) {
        const k = oldBlocks[i].baseProseKey;
        if (!k) continue;
        if (!unmatchedOldByKey.has(k)) unmatchedOldByKey.set(k, []);
        unmatchedOldByKey.get(k).push(oldBlocks[i]);
    }

    for (let j = 0; j < newBlocks.length; j++) {
        const nb = newBlocks[j];
        const queue = unmatchedOldByKey.get(nb.baseProseKey);
        if (queue && queue.length > 0) {
            const ob = queue.shift();
            if (ob.textWithRefs !== nb.textWithRefs || ob.html !== nb.html) {
                changedBlocks.push({
                    kind: 'changed',
                    oldHtml: _vpHighlightRefMarkup(ob.html),
                    newHtml: _vpHighlightRefMarkup(nb.html),
                    oldText: ob.textWithRefs,
                    newText: nb.textWithRefs
                });
            }
        }
    }

    // Track old vs new reference list counts (how many references were consolidated/removed)
    const oldTextFreq = new Map();
    const oldBacklinkMaxByText = new Map();
    for (let r = 0; r < oldRefs.length; r++) {
        const k = oldRefs[r].cleanCiteText;
        oldTextFreq.set(k, (oldTextFreq.get(k) || 0) + 1);
        const prevMax = oldBacklinkMaxByText.get(k) || 0;
        if (oldRefs[r].backlinkCount > prevMax) {
            oldBacklinkMaxByText.set(k, oldRefs[r].backlinkCount);
        }
    }
    const newTextFreq = new Map();
    for (let r = 0; r < newRefs.length; r++) {
        const k = newRefs[r].cleanCiteText;
        newTextFreq.set(k, (newTextFreq.get(k) || 0) + 1);
    }

    // Identify old refs whose frequency dropped in the updated reference list (merged duplicates)
    const removedBracketSet = new Set();
    const newConsumed = new Map();
    const annotatedOldRefs = oldRefs.map(function (item) {
        const used = newConsumed.get(item.cleanCiteText) || 0;
        const avail = newTextFreq.get(item.cleanCiteText) || 0;
        if (used < avail) {
            newConsumed.set(item.cleanCiteText, used + 1);
            return Object.assign({}, item, { status: 'kept' });
        }
        removedBracketSet.add('[' + item.num + ']');
        return Object.assign({}, item, { status: 'removed' });
    });

    const oldConsumed = new Map();
    const annotatedNewRefs = newRefs.map(function (item) {
        const used = oldConsumed.get(item.cleanCiteText) || 0;
        const origCount = oldTextFreq.get(item.cleanCiteText) || 0;
        const oldMaxBacklinks = oldBacklinkMaxByText.get(item.cleanCiteText) || 0;
        oldConsumed.set(item.cleanCiteText, used + 1);
        const isMergedTarget = origCount > (newTextFreq.get(item.cleanCiteText) || 0) || item.backlinkCount > oldMaxBacklinks;
        return Object.assign({}, item, {
            status: origCount === 0 ? 'updated' : (isMergedTarget ? 'merged' : 'kept')
        });
    });

    function isDirectBlockCitationChange(ob, nb) {
        const rpRe = /class="[^"]*\breference\b[^"]*"/gi;
        const obMarkCount = (ob.html.match(rpRe) || []).length;
        const nbMarkCount = (nb.html.match(rpRe) || []).length;
        if (obMarkCount !== nbMarkCount) return true;

        const supRe = /href="#cite_note-([^"-]+)(?:-\d+)?"/gi;
        const extractTargets = function (h) {
            const arr = [];
            let m;
            supRe.lastIndex = 0;
            while ((m = supRe.exec(h)) !== null) {
                arr.push(/^\d+$/.test(m[1]) ? '' : m[1]);
            }
            return arr.join('|');
        };
        if (extractTargets(ob.html) !== extractTargets(nb.html)) return true;

        let touchedRemoved = false;
        removedBracketSet.forEach(function (bracket) {
            if (ob.textWithRefs.indexOf(bracket) !== -1) {
                touchedRemoved = true;
            }
        });
        return touchedRemoved;
    }

    const directChangedBlocks = [];
    const renumberChangedBlocks = [];
    for (let c = 0; c < changedBlocks.length; c++) {
        const blk = changedBlocks[c];
        if (isDirectBlockCitationChange({ html: blk.oldHtml, textWithRefs: blk.oldText }, { html: blk.newHtml, textWithRefs: blk.newText })) {
            directChangedBlocks.push(blk);
        } else {
            renumberChangedBlocks.push(blk);
        }
    }

    const removedRefCount = Math.max(0, oldRefs.length - newRefs.length);
    const tplNote = options.templateRemoved
        ? ' | <span style="color:#14866d; font-weight:bold;">रखरखाव साँचा हटाया गया</span>'
        : '';

    const summaryBarHtml =
        '<div class="drm-vdiff-stats">' +
        '<span><strong>यथादृश्य सारांश:</strong> प्रत्यक्ष सन्दर्भ बदलाव: <b>' + directChangedBlocks.length + '</b>' +
        (renumberChangedBlocks.length > 0 ? ' (+' + renumberChangedBlocks.length + ' क्रमांक-समायोजन)' : '') + ' | ' +
        'सन्दर्भ क्रमांक: <b>' + oldRefs.length + '</b> → <b style="color:#14866d;">' + newRefs.length + '</b>' +
        (removedRefCount > 0 ? ' (<b>' + removedRefCount + '</b> एकीकृत/समेकित)' : '') +
        tplNote + '</span>' +
        '<div class="drm-vdiff-subtabs">' +
        '<button type="button" class="mw-ui-button drm-vdiff-subtab-btn drm-vdiff-subtab-active" data-vview="diff">यथादृश्य अंतर (Diff)</button>' +
        '<button type="button" class="mw-ui-button drm-vdiff-subtab-btn" data-vview="full">पूर्ण यथादृश्य पूर्वावलोकन (Full Preview)</button>' +
        '</div>' +
        '</div>';

    // Panel 1: Semantic Visual Diff (direct changed inline citation paragraphs + optional renumber details + reference list)
    function renderBlockRows(list) {
        let rows = '<table class="drm-vdiff-table"><thead><tr><th style="width:50%;">पहले (मूल दृश्य)</th><th style="width:50%;">अब (एकीकृत दृश्य)</th></tr></thead><tbody>';
        for (let b = 0; b < list.length; b++) {
            rows += '<tr>' +
                '<td class="drm-vdiff-cell-old">' + list[b].oldHtml + '</td>' +
                '<td class="drm-vdiff-cell-new">' + list[b].newHtml + '</td>' +
                '</tr>';
        }
        return rows + '</tbody></table>';
    }

    let blocksDiffHtml = '';
    if (directChangedBlocks.length > 0 || renumberChangedBlocks.length > 0) {
        blocksDiffHtml = '<div class="drm-vdiff-section">' +
            '<div class="drm-vdiff-sec-title">१. मुख्य पाठ में बदले गए सन्दर्भ व फुटनोट क्रमांक (' + directChangedBlocks.length + ' प्रत्यक्ष)</div>';
        if (directChangedBlocks.length > 0) {
            blocksDiffHtml += renderBlockRows(directChangedBlocks);
        }
        if (renumberChangedBlocks.length > 0) {
            blocksDiffHtml += '<details style="padding:6px 10px; background:#f8f9fa; border-top:1px solid #eaecf0;">' +
                '<summary style="cursor:pointer; font-size:12px; color:#54595d;">केवल फुटनोट क्रमांक खिसकने से अद्यतन अन्य ' + renumberChangedBlocks.length + ' अनुच्छेद देखें</summary>' +
                '<div style="margin-top:6px;">' + renderBlockRows(renumberChangedBlocks) + '</div>' +
                '</details>';
        }
        blocksDiffHtml += '</div>';
    } else {
        blocksDiffHtml = '<div class="drm-vdiff-empty-note">मुख्य पाठ के किसी रेंडर अनुच्छेद में दृश्य सन्दर्भ क्रमांक परिवर्तन नहीं मिला।</div>';
    }

    let refsDiffHtml = '';
    if (oldRefs.length > 0 || newRefs.length > 0) {
        refsDiffHtml = '<div class="drm-vdiff-section">' +
            '<div class="drm-vdiff-sec-title">२. सन्दर्भ सूची अंतर (पहले: ' + oldRefs.length + ' बनाम अब: ' + newRefs.length + ')</div>' +
            '<table class="drm-vdiff-table"><thead><tr><th style="width:50%;">मूल सन्दर्भ सूची</th><th style="width:50%;">नई एकीकृत सन्दर्भ सूची</th></tr></thead><tbody><tr>' +
            '<td class="drm-vdiff-refcol"><ol class="drm-vdiff-reflist">';

        for (let i = 0; i < annotatedOldRefs.length; i++) {
            const it = annotatedOldRefs[i];
            const cls = it.status === 'removed' ? 'drm-vdiff-ref-removed' : '';
            const badge = it.status === 'removed' ? ' <span class="drm-vdiff-badge-del">[हटाया/एकीकृत]</span>' : '';
            refsDiffHtml += '<li class="' + cls + '">' + it.html + badge + '</li>';
        }
        if (annotatedOldRefs.length === 0) {
            refsDiffHtml += '<li style="list-style:none; color:#72777d;"><em>(कोई रेंडर सन्दर्भ नहीं)</em></li>';
        }
        refsDiffHtml += '</ol></td><td class="drm-vdiff-refcol"><ol class="drm-vdiff-reflist">';

        for (let i = 0; i < annotatedNewRefs.length; i++) {
            const it = annotatedNewRefs[i];
            const cls = (it.status === 'updated' || it.status === 'merged') ? 'drm-vdiff-ref-merged' : '';
            const badge = it.status === 'updated'
                ? ' <span class="drm-vdiff-badge-ins">[अद्यतन]</span>'
                : (it.status === 'merged' ? ' <span class="drm-vdiff-badge-ins">[एकीकृत]</span>' : '');
            refsDiffHtml += '<li class="' + cls + '">' + it.html + badge + '</li>';
        }
        if (annotatedNewRefs.length === 0) {
            refsDiffHtml += '<li style="list-style:none; color:#72777d;"><em>(कोई रेंडर सन्दर्भ नहीं)</em></li>';
        }
        refsDiffHtml += '</ol></td></tr></tbody></table></div>';
    }

    // Panel 2: Full side-by-side / toggled WYSIWYG preview of the updated parsed article
    const fullPreviewHtml =
        '<div class="drm-vdiff-full-pane" style="display:none;">' +
        '<div class="drm-vdiff-full-banner">नए विकिटेक्स्ट का पूर्ण रेंडर (यथादृश्य) पूर्वावलोकन:</div>' +
        '<div class="drm-vdiff-full-article">' + newRoot.innerHTML + '</div>' +
        '</div>';

    return '<div class="drm-vdiff-container">' +
        summaryBarHtml +
        '<div class="drm-vdiff-diff-pane">' + blocksDiffHtml + refsDiffHtml + '</div>' +
        fullPreviewHtml +
        '</div>';
}

function wireVisualSubtabs(containerEl) {
    if (!containerEl || !containerEl.querySelector) return;
    const diffPane = containerEl.querySelector('.drm-vdiff-diff-pane');
    const fullPane = containerEl.querySelector('.drm-vdiff-full-pane');
    const btns = containerEl.querySelectorAll('.drm-vdiff-subtab-btn');
    if (!diffPane || !fullPane || !btns.length) return;

    for (let i = 0; i < btns.length; i++) {
        btns[i].addEventListener('click', function () {
            const view = this.getAttribute('data-vview');
            for (let k = 0; k < btns.length; k++) {
                btns[k].classList.remove('drm-vdiff-subtab-active');
            }
            this.classList.add('drm-vdiff-subtab-active');
            if (view === 'full') {
                diffPane.style.display = 'none';
                fullPane.style.display = '';
            } else {
                fullPane.style.display = 'none';
                diffPane.style.display = '';
            }
        });
    }
}

const VISUAL_PREVIEW_CSS =
    '.drm-vdiff-container { font-family:inherit; font-size:13px; color:#202122; }' +
    '.drm-vdiff-stats { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; padding:6px 10px; background:#f8f9fa; border:1px solid #c8ccd1; border-radius:3px; margin-bottom:8px; font-size:12px; }' +
    '.drm-vdiff-subtabs { display:flex; gap:6px; }' +
    '.drm-vdiff-subtab-btn { padding:3px 10px !important; font-size:11px !important; cursor:pointer; }' +
    '.drm-vdiff-subtab-active { background:#3366cc !important; color:#fff !important; border-color:#3366cc !important; }' +
    '.drm-vdiff-section { margin-bottom:10px; border:1px solid #c8ccd1; border-radius:3px; overflow:hidden; }' +
    '.drm-vdiff-sec-title { background:#eaecf0; padding:5px 10px; font-weight:bold; font-size:12px; border-bottom:1px solid #c8ccd1; }' +
    '.drm-vdiff-table { width:100%; border-collapse:collapse; table-layout:fixed; word-wrap:break-word; font-size:12.5px; }' +
    '.drm-vdiff-table th { background:#f8f9fa; padding:5px 8px; border:1px solid #eaecf0; text-align:left; font-size:11.5px; }' +
    '.drm-vdiff-table td { padding:7px 9px; border:1px solid #eaecf0; vertical-align:top; line-height:1.5; }' +
    '.drm-vdiff-cell-old { background:#fff8f8; }' +
    '.drm-vdiff-cell-new { background:#f6fff8; }' +
    '.drm-vdiff-ref-mark { background:#fef6d8; padding:0 2px; border-radius:2px; font-weight:bold; }' +
    '.drm-vdiff-reflist { margin:0; padding-left:22px; }' +
    '.drm-vdiff-reflist li { margin-bottom:4px; padding:2px 4px; border-radius:2px; }' +
    '.drm-vdiff-ref-removed { background:#ffeef0; color:#8b0000; text-decoration:line-through; }' +
    '.drm-vdiff-ref-merged { background:#e6ffed; }' +
    '.drm-vdiff-badge-del { font-size:11px; color:#b32424; font-weight:bold; text-decoration:none; display:inline-block; }' +
    '.drm-vdiff-badge-ins { font-size:11px; color:#14866d; font-weight:bold; }' +
    '.drm-vdiff-empty-note { padding:8px 10px; color:#54595d; background:#f8f9fa; border:1px solid #eaecf0; border-radius:3px; margin-bottom:8px; font-size:12px; }' +
    '.drm-vdiff-full-pane { border:1px solid #c8ccd1; border-radius:3px; background:#fff; }' +
    '.drm-vdiff-full-banner { padding:5px 10px; background:#eaf3ff; color:#202122; font-weight:bold; font-size:12px; border-bottom:1px solid #c8ccd1; }' +
    '.drm-vdiff-full-article { padding:10px 14px; max-height:400px; overflow:auto; line-height:1.6; }' +
    '.drm-diff-mode-tabs { display:inline-flex; gap:4px; margin-left:8px; }' +
    '.drm-diff-tab-btn { padding:2px 9px !important; font-size:11px !important; cursor:pointer; }' +
    '.drm-diff-tab-active { background:#3366cc !important; color:#fff !important; border-color:#3366cc !important; }';

// @bundle-ignore-start
module.exports = {
    ensurePreviewRefList,
    buildVisualDiffAndPreviewHtml,
    wireVisualSubtabs,
    VISUAL_PREVIEW_CSS
};
// @bundle-ignore-end
