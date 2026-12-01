'use strict';

// @bundle-ignore-start
const {
    isWikipediaUrl,
    isIgnoredUrl,
    normalizeExternalUrl,
    unwrapWaybackArchiveUrl,
    normalizeUrlKey,
    extractIdentifiersFromText,
    canonicalClusterTargetKey
} = require('../core/urlAndIds');
const { normalizeCitationTextForComparison, calculateTokenSimilarityPct } = require('../core/similarity');
const { getIgnoredRanges, getLdrRanges } = require('../core/wikitextRanges');
const { parseRefTokensSafely } = require('../core/refParser');
// @bundle-ignore-end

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
            el: el,
            html: el.innerHTML,
            textWithRefs: fullText,
            baseProseKey: _vpGetBaseProseKey(el)
        });
    }
    return blocks;
}

function _vpAddCanonicalIdsToSet(rawStr, targetSet) {
    if (!rawStr) return;
    const ids = extractIdentifiersFromText(rawStr);
    for (let k = 0; k < ids.length; k++) {
        const ck = canonicalClusterTargetKey(ids[k].key) || ids[k].key;
        if (ck) targetSet.add(ck);
    }
}

function _vpExtractCiteTargetKeys(el, cleanCiteText) {
    const primaryKeys = new Set();
    const secondaryKeys = new Set();

    function addUrlKey(rawUrl, linkText) {
        const normU = normalizeExternalUrl(rawUrl);
        if (!normU) return;
        if (isWikipediaUrl(normU) || normU.indexOf('_(identifier)') !== -1) return;
        const uk = normalizeUrlKey(normU);
        if (!uk) return;
        if (isIgnoredUrl(normU, linkText || '')) {
            secondaryKeys.add('url:' + uk);
            const unwrapped = unwrapWaybackArchiveUrl(normU);
            if (unwrapped && !isWikipediaUrl(unwrapped) && !isIgnoredUrl(unwrapped, '')) {
                const unwrappedKey = normalizeUrlKey(unwrapped);
                if (unwrappedKey) secondaryKeys.add('url:' + unwrappedKey);
            }
        } else {
            primaryKeys.add('url:' + uk);
        }
    }

    if (el && el.querySelectorAll) {
        const links = el.querySelectorAll('a[href]');
        for (let i = 0; i < links.length; i++) {
            if (links[i].closest && links[i].closest('.mw-cite-backlink')) continue;
            const href = (links[i].getAttribute('href') || '').trim();
            if (!href || href.charAt(0) === '#') continue;

            let decodedHref = href;
            try {
                decodedHref = decodeURIComponent(href);
            } catch (e) {
                decodedHref = href;
            }
            _vpAddCanonicalIdsToSet(decodedHref, primaryKeys);
            if (
                /special:booksources\//i.test(decodedHref) ||
                decodedHref.indexOf('पुस्तक_स्रोत/') !== -1 ||
                decodedHref.indexOf('पुस्तक स्रोत/') !== -1
            ) {
                continue;
            }
            addUrlKey(href, (links[i].textContent || '').trim());
        }
    }

    const bareUrlRe = /(?:https?:)?\/\/[^\s|<>"'\[\]{}]+/gi;
    let um;
    const rawTxt = String(cleanCiteText || '');
    while ((um = bareUrlRe.exec(rawTxt)) !== null) {
        addUrlKey(um[0], '');
    }
    _vpAddCanonicalIdsToSet(rawTxt, primaryKeys);

    const allKeys = new Set(primaryKeys);
    secondaryKeys.forEach(function (k) { allKeys.add(k); });
    return {
        primaryKeys: primaryKeys,
        secondaryKeys: secondaryKeys,
        allKeys: allKeys
    };
}

function _vpHasSetOverlap(setA, setB) {
    if (!setA || !setB || setA.size === 0 || setB.size === 0) return false;
    let shared = false;
    setA.forEach(function (k) {
        if (setB.has(k)) shared = true;
    });
    return shared;
}

function _vpAnalyzeTargetKeyMatch(refA, refB) {
    const pA = refA && refA.primaryKeys;
    const pB = refB && refB.primaryKeys;
    const primaryOverlap = _vpHasSetOverlap(pA, pB);
    const primaryConflict = Boolean(pA && pB && pA.size > 0 && pB.size > 0 && !primaryOverlap);
    const secondaryOverlap = !primaryConflict && _vpHasSetOverlap(refA && refA.secondaryKeys, refB && refB.secondaryKeys);
    return {
        primaryOverlap: primaryOverlap,
        primaryConflict: primaryConflict,
        secondaryOverlap: secondaryOverlap
    };
}

function _vpStripDuplicateCiteHtmlInClone(clone) {
    if (!clone || !clone.querySelectorAll) return;
    const citeNodes = Array.from(clone.querySelectorAll('cite'));
    if (citeNodes.length < 2) return;
    const seenNorms = [];
    for (let i = 0; i < citeNodes.length; i++) {
        const cn = citeNodes[i];
        const isCs1OrVe = (cn.hasAttribute && cn.hasAttribute('data-ve-ignore')) ||
            (cn.className && /\b(?:citation|cs1|cs2)\b/i.test(String(cn.className))) ||
            (cn.id && /^CITEREF/i.test(cn.id));
        if (!isCs1OrVe) continue;
        const cNorm = (cn.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (!cNorm) continue;
        const isEcho = seenNorms.some(function (prev) {
            return prev === cNorm || (cNorm.length >= 16 && (prev.indexOf(cNorm) !== -1 || cNorm.indexOf(prev) !== -1));
        });
        if (isEcho && cn.parentNode) {
            cn.parentNode.removeChild(cn);
        } else {
            seenNorms.push(cNorm);
        }
    }
}

function _vpExtractRefListItems(rootEl) {
    const lists = Array.from(rootEl.querySelectorAll('ol.references, .reflist > ol, .mw-references-wrap > ol'));
    const items = [];
    const seenLis = new Set();
    let globalCounter = 0;
    for (let l = 0; l < lists.length; l++) {
        const ol = lists[l];
        if (ol.closest && ol.closest('li')) continue;
        const rawStart = ol.getAttribute ? ol.getAttribute('start') : null;
        const parsedStart = rawStart ? parseInt(rawStart, 10) : 1;
        const listStart = Number.isFinite(parsedStart) && parsedStart > 0 ? parsedStart : 1;
        const lis = Array.from(ol.children || []);
        let localCounter = 0;
        for (let i = 0; i < lis.length; i++) {
            const li = lis[i];
            if (!li.tagName || li.tagName.toLowerCase() !== 'li' || seenLis.has(li)) continue;
            seenLis.add(li);
            globalCounter++;
            localCounter++;
            const refTextSpan = li.querySelector('.reference-text') || li;
            const clone = refTextSpan.cloneNode(true);
            const backlinks = clone.querySelectorAll('.mw-cite-backlink');
            for (let b = 0; b < backlinks.length; b++) {
                if (backlinks[b].parentNode) backlinks[b].parentNode.removeChild(backlinks[b]);
            }
            _vpStripDuplicateCiteHtmlInClone(clone);
            const cleanCiteText = _vpGetNormalizedTextWithRefs(clone) || _vpGetNormalizedTextWithRefs(refTextSpan);
            const normCiteText = normalizeCitationTextForComparison(cleanCiteText);
            const keyInfo = _vpExtractCiteTargetKeys(clone, cleanCiteText);
            const backlinkCount = li.querySelectorAll('.mw-cite-backlink a').length || (li.querySelector('.mw-cite-backlink') ? 1 : 0);
            items.push({
                num: globalCounter,
                localNum: localCounter,
                listIndex: l,
                listStart: listStart,
                id: li.id || ('ref-' + globalCounter),
                html: li.innerHTML,
                cleanCiteText: cleanCiteText,
                normCiteText: normCiteText,
                primaryKeys: keyInfo.primaryKeys,
                secondaryKeys: keyInfo.secondaryKeys,
                targetKeys: keyInfo.primaryKeys.size > 0 ? keyInfo.primaryKeys : keyInfo.allKeys,
                backlinkCount: backlinkCount
            });
        }
    }
    return items;
}

function _vpDevanagariDigitsToAscii(str) {
    return String(str || '').replace(/[\u0966-\u096F]/g, function (ch) {
        return String(ch.charCodeAt(0) - 0x0966);
    });
}

function _vpParseSupReferenceMeta(supEl) {
    const rawText = _vpGetNormalizedTextWithRefs(supEl);
    const stripped = rawText.replace(/^\[+|\]+$/g, '').trim();
    const asciiText = _vpDevanagariDigitsToAscii(stripped);
    const numMatch = /(\d+)\s*$/.exec(asciiText);
    const num = numMatch ? parseInt(numMatch[1], 10) : null;
    const anchor = supEl.querySelector ? supEl.querySelector('a[href^="#"]') : null;
    const href = anchor ? (anchor.getAttribute('href') || '') : '';
    const noteId = href.charAt(0) === '#' ? href.slice(1) : '';
    return {
        rawText: rawText,
        label: stripped || rawText,
        num: num,
        noteId: noteId
    };
}

function _vpMatchBodyBlocks(oldBlocks, newBlocks) {
    const matchedPairs = [];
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
            matchedPairs.push({ ob: queue.shift(), nb: nb });
        }
    }
    return matchedPairs;
}

function _vpCollectInlineEvidence(matchedBlockPairs, oldRefs, newRefs) {
    const oldIdxById = new Map();
    const oldIdxByNum = new Map();
    const newIdxById = new Map();
    const newIdxByNum = new Map();
    for (let i = 0; i < oldRefs.length; i++) {
        if (oldRefs[i].id) oldIdxById.set(oldRefs[i].id, i);
        if (!oldIdxByNum.has(oldRefs[i].num)) oldIdxByNum.set(oldRefs[i].num, i);
    }
    for (let j = 0; j < newRefs.length; j++) {
        if (newRefs[j].id) newIdxById.set(newRefs[j].id, j);
        if (!newIdxByNum.has(newRefs[j].num)) newIdxByNum.set(newRefs[j].num, j);
    }
    function resolveIdx(meta, byId, byNum) {
        if (meta.noteId && byId.has(meta.noteId)) return byId.get(meta.noteId);
        if (meta.num !== null && byNum.has(meta.num)) return byNum.get(meta.num);
        return -1;
    }

    const pairVotes = Array.from({ length: oldRefs.length }, function () { return new Map(); });
    const earliestOrigForNew = new Array(newRefs.length).fill(-1);

    for (let p = 0; p < matchedBlockPairs.length; p++) {
        const pair = matchedBlockPairs[p];
        const oldSups = Array.from(pair.ob.el.querySelectorAll('sup.reference'));
        const newSups = Array.from(pair.nb.el.querySelectorAll('sup.reference'));
        if (oldSups.length === 0 || oldSups.length !== newSups.length) continue;
        for (let k = 0; k < oldSups.length; k++) {
            const oi = resolveIdx(_vpParseSupReferenceMeta(oldSups[k]), oldIdxById, oldIdxByNum);
            const nj = resolveIdx(_vpParseSupReferenceMeta(newSups[k]), newIdxById, newIdxByNum);
            if (oi !== -1 && nj !== -1 && oldRefs[oi].listIndex === newRefs[nj].listIndex) {
                pairVotes[oi].set(nj, (pairVotes[oi].get(nj) || 0) + 1);
                if (earliestOrigForNew[nj] === -1 || oi < earliestOrigForNew[nj]) {
                    earliestOrigForNew[nj] = oi;
                }
            }
        }
    }
    return {
        pairVotes: pairVotes,
        earliestOrigForNew: earliestOrigForNew
    };
}

function _vpBuildWikitextDefSequence(wikitext) {
    const wt = String(wikitext || '');
    if (!wt) return null;
    const ignored = getIgnoredRanges(wt);
    const ldr = getLdrRanges(wt, ignored);
    const tokens = parseRefTokensSafely(wt, ignored, ldr);
    const namedMap = new Map();
    const defs = [];
    const inlineOccs = [];

    for (let i = 0; i < tokens.length; i++) {
        const tk = tokens[i];
        if (tk.isInsideLDR || tk.follow || tk.extends) continue;
        const g = tk.group || '';
        const n = tk.name || '';
        const nameKey = n ? (g + '::' + n) : '';
        let defIdx = -1;
        if (nameKey && namedMap.has(nameKey)) {
            defIdx = namedMap.get(nameKey);
        } else {
            defIdx = defs.length;
            defs.push({ defIdx: defIdx, group: g, name: n });
            if (nameKey) namedMap.set(nameKey, defIdx);
        }
        inlineOccs.push({
            defIdx: defIdx,
            start: tk.start,
            end: tk.end,
            group: g,
            name: n,
            isSelfClosing: tk.isSelfClosing
        });
    }

    // Build stripped prose contexts around each inline ref occurrence
    function extractCtx(idx) {
        const occ = inlineOccs[idx];
        const leftRaw = wt.slice(Math.max(0, occ.start - 160), occ.start)
            .replace(/<ref\b[^>]*>[\s\S]*?<\/ref\s*>|<ref\b[^>]*\/\s*>/gi, ' ')
            .replace(/\{\{\s*(?:rp|rps|r\/p)\s*\|[^}]*\}\}/gi, ' ')
            .replace(/\s+/g, ' ').trim();
        const rightRaw = wt.slice(occ.end, Math.min(wt.length, occ.end + 160))
            .replace(/<ref\b[^>]*>[\s\S]*?<\/ref\s*>|<ref\b[^>]*\/\s*>/gi, ' ')
            .replace(/\{\{\s*(?:rp|rps|r\/p)\s*\|[^}]*\}\}/gi, ' ')
            .replace(/\s+/g, ' ').trim();
        return leftRaw.slice(-24) + '||' + rightRaw.slice(0, 24);
    }
    for (let i = 0; i < inlineOccs.length; i++) {
        inlineOccs[i].ctxKey = extractCtx(i);
    }
    return { defs: defs, namedMap: namedMap, inlineOccs: inlineOccs };
}

function _vpCollectWikitextMergeEvidence(oldWikitext, newWikitext, oldRefs, newRefs) {
    if (!oldWikitext || !newWikitext) return null;
    if (oldRefs.some(function (r) { return r.listIndex > 0; }) || newRefs.some(function (r) { return r.listIndex > 0; })) {
        return null;
    }
    const oldSeq = _vpBuildWikitextDefSequence(oldWikitext);
    const newSeq = _vpBuildWikitextDefSequence(newWikitext);
    if (!oldSeq || !newSeq) return null;
    if (oldSeq.defs.length !== oldRefs.length || newSeq.defs.length !== newRefs.length) {
        return null;
    }
    const oldGroups = new Set(oldSeq.defs.map(function (d) { return d.group; }));
    const newGroups = new Set(newSeq.defs.map(function (d) { return d.group; }));
    if (oldGroups.size > 1 || newGroups.size > 1) {
        return null;
    }

    const wtMergeVotes = Array.from({ length: oldRefs.length }, function () { return new Map(); });
    const newByCtx = new Map();
    for (let j = 0; j < newSeq.inlineOccs.length; j++) {
        const nOcc = newSeq.inlineOccs[j];
        if (!nOcc.ctxKey || nOcc.ctxKey === '||') continue;
        if (!newByCtx.has(nOcc.ctxKey)) newByCtx.set(nOcc.ctxKey, []);
        newByCtx.get(nOcc.ctxKey).push(nOcc);
    }

    for (let i = 0; i < oldSeq.inlineOccs.length; i++) {
        const oOcc = oldSeq.inlineOccs[i];
        const queue = newByCtx.get(oOcc.ctxKey);
        if (!queue || queue.length === 0) continue;
        const matchedNew = queue.shift();
        const oi = oOcc.defIdx;
        const nj = matchedNew.defIdx;
        if (oi >= 0 && oi < oldRefs.length && nj >= 0 && nj < newRefs.length && oldRefs[oi].listIndex === newRefs[nj].listIndex) {
            wtMergeVotes[oi].set(nj, (wtMergeVotes[oi].get(nj) || 0) + 1);
        }
    }
    return wtMergeVotes;
}

function _vpScoreRefListPair(oRef, nRef, oi, nj, evidence) {
    if (oRef.listIndex !== nRef.listIndex) return 0;
    const tMatch = _vpAnalyzeTargetKeyMatch(oRef, nRef);
    const inlVotes = evidence && evidence.pairVotes && evidence.pairVotes[oi]
        ? (evidence.pairVotes[oi].get(nj) || 0)
        : 0;
    const isInlinePrimaryOwner = Boolean(
        inlVotes > 0 &&
        evidence &&
        evidence.earliestOrigForNew &&
        evidence.earliestOrigForNew[nj] === oi
    );

    if (tMatch.primaryConflict) {
        return 0;
    }
    if (oRef.cleanCiteText && oRef.cleanCiteText === nRef.cleanCiteText) return 1000 + (isInlinePrimaryOwner ? 100 : 0);
    if (oRef.normCiteText && oRef.normCiteText === nRef.normCiteText) return 950 + (isInlinePrimaryOwner ? 100 : 0);
    const tokSim = calculateTokenSimilarityPct(oRef.cleanCiteText, nRef.cleanCiteText);
    if (tMatch.primaryOverlap) {
        const inlineBoost = isInlinePrimaryOwner ? 800 : 0;
        return 500 + tokSim + (oRef.num === nRef.num ? 560 : 0) + inlineBoost;
    }
    if (tMatch.secondaryOverlap) {
        return 420 + tokSim + (oRef.num === nRef.num ? 450 : 0) + (isInlinePrimaryOwner ? 600 : 0);
    }
    if (tokSim >= 65) {
        return 500 + tokSim * 4 + (isInlinePrimaryOwner ? 200 : 0);
    }
    if (isInlinePrimaryOwner && oRef.primaryKeys.size === 0 && nRef.primaryKeys.size === 0 && tokSim >= 30) {
        return 600 + tokSim;
    }
    return 0;
}

function _vpAlignReferenceLists(oldRefs, newRefs, evidence) {
    const ev = evidence || {};
    const n = oldRefs.length;
    const m = newRefs.length;
    const cols = m + 1;
    const dp = new Float64Array((n + 1) * cols);

    for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
            let best = Math.max(dp[(i + 1) * cols + j], dp[i * cols + (j + 1)]);
            const baseScore = _vpScoreRefListPair(oldRefs[i], newRefs[j], i, j, ev);
            if (baseScore > 0) {
                // Slightly favor pairing earlier original items over redundant later duplicates
                const tieBias = (n - i) * 0.001 + (oldRefs[i].num === newRefs[j].num ? 0.0001 : 0);
                const pairTotal = baseScore + tieBias + dp[(i + 1) * cols + (j + 1)];
                if (pairTotal > best) best = pairTotal;
            }
            dp[i * cols + j] = best;
        }
    }

    const oldToNewIdx = new Array(n).fill(-1);
    const newToOldIdx = new Array(m).fill(-1);
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
        const baseScore = _vpScoreRefListPair(oldRefs[i], newRefs[j], i, j, ev);
        const cur = dp[i * cols + j];
        if (baseScore > 0) {
            const tieBias = (n - i) * 0.001 + (oldRefs[i].num === newRefs[j].num ? 0.0001 : 0);
            if (Math.abs(cur - (baseScore + tieBias + dp[(i + 1) * cols + (j + 1)])) < 1e-6) {
                oldToNewIdx[i] = j;
                newToOldIdx[j] = i;
                i++;
                j++;
                continue;
            }
        }
        if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
            i++;
        } else {
            j++;
        }
    }

    const mergeChildCountByNewIdx = new Array(m).fill(0);
    const oldMergedIntoNewIdx = new Array(n).fill(-1);

    for (let oi = 0; oi < n; oi++) {
        if (oldToNewIdx[oi] !== -1) continue;
        const oRef = oldRefs[oi];
        let bestNewIdx = -1;
        let bestMatchStrength = 0;
        for (let nj = 0; nj < m; nj++) {
            const nRef = newRefs[nj];
            if (nRef.listIndex !== oRef.listIndex) continue;

            const tMatch = _vpAnalyzeTargetKeyMatch(oRef, nRef);
            const wtVotes = ev.wtMergeVotes && ev.wtMergeVotes[oi] ? (ev.wtMergeVotes[oi].get(nj) || 0) : 0;
            const inlVotes = ev.pairVotes && ev.pairVotes[oi] ? (ev.pairVotes[oi].get(nj) || 0) : 0;

            let baseStrength = 0;
            if (!tMatch.primaryConflict) {
                if (oRef.cleanCiteText && oRef.cleanCiteText === nRef.cleanCiteText) baseStrength = 1000;
                else if (oRef.normCiteText && oRef.normCiteText === nRef.normCiteText) baseStrength = 950;
                else {
                    const tok = calculateTokenSimilarityPct(oRef.cleanCiteText, nRef.cleanCiteText);
                    if (tMatch.primaryOverlap) baseStrength = 600 + tok;
                    else if (tMatch.secondaryOverlap) baseStrength = 450 + tok;
                    else if (tok >= 75) baseStrength = 350 + tok;
                }
            }

            let strength = 0;
            if (wtVotes > 0 && !tMatch.primaryConflict) {
                strength = 10000 + wtVotes * 100 + baseStrength;
            } else if (inlVotes > 0 && !tMatch.primaryConflict) {
                strength = 5000 + inlVotes * 100 + baseStrength;
            } else if (baseStrength > 0) {
                const origPos = newToOldIdx[nj];
                const dirBias = origPos !== -1 ? (origPos < oi ? 25 : -50) : 0;
                const pairedBias = origPos !== -1 ? 5 : 0;
                strength = baseStrength + dirBias + pairedBias;
            }

            if (strength > bestMatchStrength) {
                bestMatchStrength = strength;
                bestNewIdx = nj;
            }
        }
        if (bestNewIdx !== -1) {
            oldMergedIntoNewIdx[oi] = bestNewIdx;
            mergeChildCountByNewIdx[bestNewIdx]++;
        }
    }

    const oldByNum = new Map();
    const oldById = new Map();
    const newByNum = new Map();
    const newById = new Map();

    // Evaluate newRefs first (scoped per listIndex) so purple `shifted_up` only highlights
    // new step-change frontiers / reorders or directly edited/consolidated shifted refs,
    // while passive uniform-offset downstream cascade refs stay `cascade_shifted` (normal + tooltip).
    const listShiftState = new Map();
    let shiftedUpRefCount = 0;
    let cascadeShiftedRefCount = 0;

    const annotatedNewRefs = newRefs.map(function (item, idx) {
        const matchedOi = newToOldIdx[idx];
        let entry;
        if (matchedOi !== -1) {
            const origOld = oldRefs[matchedOi];
            const useLocal = item.listIndex > 0 && item.listStart <= 1 && origOld.listStart <= 1;
            const oldCmpNum = useLocal ? origOld.localNum : origOld.num;
            const newCmpNum = useLocal ? item.localNum : item.num;
            const delta = newCmpNum - oldCmpNum;

            let st = listShiftState.get(item.listIndex);
            if (!st) {
                st = { prevOldIdx: -1, prevOldCmpNum: 0, prevDelta: 0 };
                listShiftState.set(item.listIndex, st);
            }

            let hadGapSincePrevKept = false;
            for (let k = st.prevOldIdx + 1; k < matchedOi; k++) {
                if (oldRefs[k].listIndex === item.listIndex && oldToNewIdx[k] === -1) {
                    hadGapSincePrevKept = true;
                    break;
                }
            }

            const isRawShiftedUp = delta < 0;
            const isShiftedDown = delta > 0;
            const isUpdated = origOld.cleanCiteText !== item.cleanCiteText;
            const isMergedTarget = mergeChildCountByNewIdx[idx] > 0 || item.backlinkCount > origOld.backlinkCount;
            const isReordered = oldCmpNum < st.prevOldCmpNum;
            const isFrontierStep = isRawShiftedUp && (delta < st.prevDelta || hadGapSincePrevKept || isReordered);
            const isDirectEditedShift = isRawShiftedUp && (isUpdated || isMergedTarget);
            const isHighlightedShiftUp = isFrontierStep || isDirectEditedShift;
            const isCascadeShift = isRawShiftedUp && !isHighlightedShiftUp;

            st.prevOldIdx = matchedOi;
            st.prevOldCmpNum = oldCmpNum;
            st.prevDelta = delta;

            let status = 'kept';
            if (isHighlightedShiftUp) {
                status = 'shifted_up';
                shiftedUpRefCount++;
            } else if (isCascadeShift) {
                status = 'cascade_shifted';
                cascadeShiftedRefCount++;
            } else if (isUpdated) {
                status = 'updated';
            } else if (isMergedTarget) {
                status = 'merged';
            } else if (isShiftedDown) {
                status = 'shifted_down';
            }

            let tooltip;
            if (isHighlightedShiftUp) {
                if (isFrontierStep || !isDirectEditedShift) {
                    tooltip = 'नीचे से ऊपर खिसका: [' + oldCmpNum + '] → [' + newCmpNum + ']';
                } else {
                    const editKind = isMergedTarget && isUpdated
                        ? 'एकीकृत व अद्यतन'
                        : (isUpdated ? 'अद्यतन' : 'एकीकृत');
                    tooltip = 'नीचे से ऊपर खिसका (' + editKind + '): [' + oldCmpNum + '] → [' + newCmpNum + ']';
                }
            } else if (isCascadeShift) {
                tooltip = 'नीचे से ऊपर खिसका (समान क्रम-समायोजन): [' + oldCmpNum + '] → [' + newCmpNum + ']';
            } else if (isUpdated) {
                tooltip = 'अद्यतन सन्दर्भ: [' + newCmpNum + ']';
            } else if (isMergedTarget) {
                tooltip = 'एकीकृत मुख्य सन्दर्भ: [' + newCmpNum + ']';
            } else if (isShiftedDown) {
                tooltip = 'क्रमांक बदला: [' + oldCmpNum + '] → [' + newCmpNum + ']';
            } else {
                tooltip = 'सन्दर्भ [' + newCmpNum + ']';
            }

            entry = Object.assign({}, item, {
                status: status,
                oldNum: origOld.num,
                newNum: item.num,
                displayOldNum: oldCmpNum,
                displayNewNum: newCmpNum,
                tooltip: tooltip,
                wasAlsoMerged: isMergedTarget,
                contentUpdated: isUpdated,
                isFrontierShift: isFrontierStep,
                isDirectEditedShift: isDirectEditedShift,
                isCascadeShift: isCascadeShift
            });
        } else {
            entry = Object.assign({}, item, {
                status: 'updated',
                oldNum: null,
                newNum: item.num,
                displayOldNum: null,
                displayNewNum: (item.listIndex > 0 && item.listStart <= 1) ? item.localNum : item.num,
                tooltip: 'अद्यतन/नया सन्दर्भ: [' + item.num + ']',
                wasAlsoMerged: item.backlinkCount > 1,
                contentUpdated: true,
                isFrontierShift: false,
                isDirectEditedShift: false,
                isCascadeShift: false
            });
        }
        newByNum.set(item.num, entry);
        if (item.id) newById.set(item.id, entry);
        return entry;
    });

    const annotatedOldRefs = oldRefs.map(function (item, idx) {
        const matchedNj = oldToNewIdx[idx];
        let entry;
        if (matchedNj !== -1) {
            const targetNew = annotatedNewRefs[matchedNj];
            const isUpdated = targetNew.contentUpdated;
            const isMergedTarget = targetNew.wasAlsoMerged;
            let status = 'kept';
            if (targetNew.status === 'shifted_up') {
                status = 'shifted_up';
            } else if (targetNew.status === 'cascade_shifted') {
                status = 'cascade_shifted';
            } else if (isUpdated) {
                status = 'updated';
            } else if (isMergedTarget) {
                status = 'merged_target';
            } else if (targetNew.status === 'shifted_down') {
                status = 'shifted_down';
            }
            entry = Object.assign({}, item, {
                status: status,
                oldNum: item.num,
                newNum: targetNew.num,
                displayOldNum: targetNew.displayOldNum,
                displayNewNum: targetNew.displayNewNum,
                tooltip: targetNew.tooltip,
                mergedIntoNewNum: null,
                contentUpdated: isUpdated,
                isMergeTarget: isMergedTarget
            });
        } else if (oldMergedIntoNewIdx[idx] !== -1) {
            const targetNew = annotatedNewRefs[oldMergedIntoNewIdx[idx]];
            entry = Object.assign({}, item, {
                status: 'removed',
                isMergedOld: true,
                oldNum: item.num,
                newNum: null,
                mergedIntoNewNum: (targetNew.displayNewNum !== undefined && targetNew.displayNewNum !== null) ? targetNew.displayNewNum : targetNew.num,
                contentUpdated: false
            });
        } else {
            entry = Object.assign({}, item, {
                status: 'removed',
                isMergedOld: false,
                oldNum: item.num,
                newNum: null,
                mergedIntoNewNum: null,
                contentUpdated: false
            });
        }
        oldByNum.set(item.num, entry);
        if (item.id) oldById.set(item.id, entry);
        return entry;
    });

    return {
        annotatedOldRefs: annotatedOldRefs,
        annotatedNewRefs: annotatedNewRefs,
        oldByNum: oldByNum,
        oldById: oldById,
        newByNum: newByNum,
        newById: newById,
        shiftedUpRefCount: shiftedUpRefCount,
        cascadeShiftedRefCount: cascadeShiftedRefCount
    };
}

function _vpFindAdjacentRpSpan(supEl) {
    if (!supEl) return null;
    const nx = supEl.nextElementSibling;
    if (nx && nx.tagName && nx.tagName.toLowerCase() === 'span' && nx.classList && nx.classList.contains('reference')) {
        return nx;
    }
    return null;
}

function _vpWrapNodeWithEl(doc, targetEl, tagName, className, titleText, extraAttrs) {
    if (!targetEl || !targetEl.parentNode) return null;
    const wrapper = doc.createElement(tagName);
    if (className) wrapper.className = className;
    if (titleText) wrapper.setAttribute('title', titleText);
    if (extraAttrs) {
        const keys = Object.keys(extraAttrs);
        for (let k = 0; k < keys.length; k++) {
            wrapper.setAttribute(keys[k], String(extraAttrs[keys[k]]));
        }
    }
    targetEl.parentNode.insertBefore(wrapper, targetEl);
    wrapper.appendChild(targetEl);
    return wrapper;
}

function _vpAlignSupTokens(oldMetas, newMetas, alignment) {
    const n = oldMetas.length;
    const m = newMetas.length;
    if (n === m) {
        const exactPairs = [];
        for (let k = 0; k < n; k++) exactPairs.push([k, k]);
        return { pairs: exactPairs };
    }

    const cols = m + 1;
    const dp = new Float64Array((n + 1) * cols);

    function pairWeight(om, nm) {
        const oInfo = (om.noteId && alignment.oldById.get(om.noteId)) || (om.num !== null ? alignment.oldByNum.get(om.num) : null);
        if (oInfo) {
            if (oInfo.newNum !== null && nm.num !== null && oInfo.newNum === nm.num) return 20;
            if (oInfo.mergedIntoNewNum !== null && nm.num !== null && oInfo.mergedIntoNewNum === nm.num) return 12;
        }
        if (om.num !== null && nm.num !== null && om.num === nm.num) return 8;
        return 1;
    }

    for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
            let best = Math.max(dp[(i + 1) * cols + j], dp[i * cols + (j + 1)]);
            const w = pairWeight(oldMetas[i], newMetas[j]) + (n - i) * 0.001;
            const take = w + dp[(i + 1) * cols + (j + 1)];
            if (take > best) best = take;
            dp[i * cols + j] = best;
        }
    }

    const pairs = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
        const w = pairWeight(oldMetas[i], newMetas[j]) + (n - i) * 0.001;
        if (Math.abs(dp[i * cols + j] - (w + dp[(i + 1) * cols + (j + 1)])) < 1e-6) {
            pairs.push([i, j]);
            i++;
            j++;
        } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
            i++;
        } else {
            j++;
        }
    }
    return { pairs: pairs };
}

function _vpMatchesRefShiftStatus(oInfo, nInfo, nm, targetStatus) {
    return Boolean(
        (oInfo && oInfo.status === targetStatus && (oInfo.newNum === nm.num || oInfo.displayNewNum === nm.num)) ||
        (nInfo && nInfo.status === targetStatus && (!oInfo || (!oInfo.isMergedOld && oInfo.status !== 'removed')))
    );
}

function _vpAnnotateChangedBlockPair(doc, ob, nb, alignment) {
    const oldClone = ob.el.cloneNode(true);
    const newClone = nb.el.cloneNode(true);

    const oldSups = Array.from(oldClone.querySelectorAll('sup.reference'));
    const newSups = Array.from(newClone.querySelectorAll('sup.reference'));

    const oldMetas = oldSups.map(_vpParseSupReferenceMeta);
    const newMetas = newSups.map(_vpParseSupReferenceMeta);

    const aligned = _vpAlignSupTokens(oldMetas, newMetas, alignment);
    const pairedOld = new Set();
    const pairedNew = new Set();

    let hasDirectChange = false;
    let hasShiftUp = false;
    let shiftUpCount = 0;

    for (let p = 0; p < aligned.pairs.length; p++) {
        const oi = aligned.pairs[p][0];
        const nj = aligned.pairs[p][1];
        pairedOld.add(oi);
        pairedNew.add(nj);

        const oSup = oldSups[oi];
        const nSup = newSups[nj];
        const om = oldMetas[oi];
        const nm = newMetas[nj];

        const oInfo = (om.noteId && alignment.oldById.get(om.noteId)) || (om.num !== null ? alignment.oldByNum.get(om.num) : null);
        const nInfo = (nm.noteId && alignment.newById.get(nm.noteId)) || (nm.num !== null ? alignment.newByNum.get(nm.num) : null);

        const oRp = _vpFindAdjacentRpSpan(oSup);
        const nRp = _vpFindAdjacentRpSpan(nSup);
        const oRpText = oRp ? _vpGetNormalizedTextWithRefs(oRp) : '';
        const nRpText = nRp ? _vpGetNormalizedTextWithRefs(nRp) : '';
        if (nRp && oRpText !== nRpText) {
            _vpWrapNodeWithEl(doc, nRp, 'ins', 'drm-vdiff-inline-add', 'पृष्ठ संख्या ({{rp}}) जोड़ी गई');
            hasDirectChange = true;
        }

        const isNumDecreased = om.num !== null && nm.num !== null && nm.num < om.num;
        const isPairedShiftUp = Boolean(isNumDecreased && _vpMatchesRefShiftStatus(oInfo, nInfo, nm, 'shifted_up'));
        const isPairedCascadeShift = !isPairedShiftUp && Boolean(isNumDecreased && _vpMatchesRefShiftStatus(oInfo, nInfo, nm, 'cascade_shifted'));

        const isDirectMergeOrReplace = !isPairedShiftUp && !isPairedCascadeShift && Boolean(
            (oInfo && (oInfo.isMergedOld || oInfo.status === 'removed')) ||
            (om.num !== null && nm.num !== null && om.num !== nm.num)
        );

        if (isPairedShiftUp) {
            const hasGroupLabel = om.label !== String(om.num);
            const tip = hasGroupLabel
                ? ('नीचे से ऊपर खिसका: [' + om.label + '] → [' + nm.label + ']')
                : ((nInfo && nInfo.tooltip) || (oInfo && oInfo.tooltip) || ('नीचे से ऊपर खिसका: [' + om.label + '] → [' + nm.label + ']'));
            _vpWrapNodeWithEl(doc, oSup, 'span', 'drm-vdiff-inline-shift-orig', tip);
            const badge = doc.createElement('span');
            badge.className = 'drm-vdiff-ref-shifted drm-vdiff-inline-shifted';
            badge.setAttribute('title', tip);
            badge.setAttribute('data-old-num', String(om.num));
            badge.setAttribute('data-new-num', String(nm.num));
            badge.textContent = '^[' + nm.label + ']';
            if (nSup.parentNode) {
                nSup.parentNode.replaceChild(badge, nSup);
            }
            hasShiftUp = true;
            shiftUpCount++;
        } else if (isPairedCascadeShift) {
            const cascadeTip = (nInfo && nInfo.tooltip) || (oInfo && oInfo.tooltip) || ('नीचे से ऊपर खिसका (समान क्रम-समायोजन): [' + om.label + '] → [' + nm.label + ']');
            _vpWrapNodeWithEl(doc, oSup, 'span', 'drm-vdiff-inline-cascade-orig', cascadeTip, {
                'data-old-num': om.num,
                'data-new-num': nm.num
            });
            _vpWrapNodeWithEl(doc, nSup, 'span', 'drm-vdiff-inline-cascade', cascadeTip, {
                'data-old-num': om.num,
                'data-new-num': nm.num
            });
        } else if (isDirectMergeOrReplace) {
            const oldTip = 'हटाया गया / विलय से बदला पुराना सन्दर्भ: [' + om.label + '] → [' + nm.label + ']';
            const newTip = 'एकीकृत सन्दर्भ: [' + om.label + '] → [' + nm.label + ']';
            _vpWrapNodeWithEl(doc, oSup, 'del', 'drm-vdiff-inline-del', oldTip);
            _vpWrapNodeWithEl(doc, nSup, 'ins', 'drm-vdiff-inline-add', newTip);
            hasDirectChange = true;
        } else if (
            (oInfo && oInfo.contentUpdated) ||
            (nInfo && nInfo.status === 'updated')
        ) {
            _vpWrapNodeWithEl(doc, oSup, 'mark', 'drm-vdiff-ref-mark', 'सन्दर्भ [' + om.label + ']');
            _vpWrapNodeWithEl(doc, nSup, 'ins', 'drm-vdiff-inline-add', 'अद्यतन मुख्य सन्दर्भ: [' + nm.label + ']');
            hasDirectChange = true;
        } else {
            _vpWrapNodeWithEl(doc, oSup, 'mark', 'drm-vdiff-ref-mark', '');
            _vpWrapNodeWithEl(doc, nSup, 'mark', 'drm-vdiff-ref-mark', '');
        }
    }

    for (let oi = 0; oi < oldSups.length; oi++) {
        if (pairedOld.has(oi)) continue;
        const om = oldMetas[oi];
        _vpWrapNodeWithEl(
            doc,
            oldSups[oi],
            'del',
            'drm-vdiff-inline-del',
            'हटाया गया / समेकित सन्दर्भ: [' + om.label + ']'
        );
        hasDirectChange = true;
    }

    for (let nj = 0; nj < newSups.length; nj++) {
        if (pairedNew.has(nj)) continue;
        const nm = newMetas[nj];
        const nInfo = (nm.noteId && alignment.newById.get(nm.noteId)) || (nm.num !== null ? alignment.newByNum.get(nm.num) : null);
        if (nInfo && nInfo.status === 'shifted_up') {
            const tip = nInfo.tooltip || ('नीचे से ऊपर खिसका: [' + nInfo.oldNum + '] → [' + nm.label + ']');
            const badge = doc.createElement('span');
            badge.className = 'drm-vdiff-ref-shifted drm-vdiff-inline-shifted';
            badge.setAttribute('title', tip);
            badge.setAttribute('data-old-num', String(nInfo.oldNum));
            badge.setAttribute('data-new-num', String(nm.num));
            badge.textContent = '^[' + nm.label + ']';
            if (newSups[nj].parentNode) {
                newSups[nj].parentNode.replaceChild(badge, newSups[nj]);
            }
            hasShiftUp = true;
            shiftUpCount++;
        } else if (nInfo && nInfo.status === 'cascade_shifted') {
            const cascadeTip = nInfo.tooltip || ('नीचे से ऊपर खिसका (समान क्रम-समायोजन): [' + nInfo.oldNum + '] → [' + nm.label + ']');
            _vpWrapNodeWithEl(doc, newSups[nj], 'span', 'drm-vdiff-inline-cascade', cascadeTip, {
                'data-old-num': nInfo.oldNum,
                'data-new-num': nm.num
            });
        } else {
            _vpWrapNodeWithEl(
                doc,
                newSups[nj],
                'ins',
                'drm-vdiff-inline-add',
                'नया / एकीकृत सन्दर्भ: [' + nm.label + ']'
            );
            hasDirectChange = true;
        }
    }

    // Wrap any unannotated standalone <span class="reference"> ({{rp}}) that newly appeared in nb
    const newSpans = Array.from(newClone.querySelectorAll('span.reference'));
    for (let s = 0; s < newSpans.length; s++) {
        const sp = newSpans[s];
        if (sp.closest && sp.closest('ins.drm-vdiff-inline-add')) continue;
        if (!sp.parentNode) continue;
        // Preserve already handled, otherwise wrap subtly
        _vpWrapNodeWithEl(doc, sp, 'mark', 'drm-vdiff-ref-mark', '');
    }

    return {
        oldHtml: oldClone.innerHTML,
        newHtml: newClone.innerHTML,
        oldText: ob.textWithRefs,
        newText: nb.textWithRefs,
        hasDirectChange: hasDirectChange,
        hasShiftUp: hasShiftUp,
        shiftUpCount: shiftUpCount
    };
}

function buildVisualDiffAndPreviewHtml(doc, oldHtml, newHtml, opts) {
    const options = opts || {};
    const oldRoot = _vpSanitizeHtmlToFragment(doc, oldHtml);
    const newRoot = _vpSanitizeHtmlToFragment(doc, newHtml);

    const oldBlocks = _vpExtractBodyBlocks(oldRoot);
    const newBlocks = _vpExtractBodyBlocks(newRoot);

    const oldRefs = _vpExtractRefListItems(oldRoot);
    const newRefs = _vpExtractRefListItems(newRoot);

    const matchedBlockPairs = _vpMatchBodyBlocks(oldBlocks, newBlocks);
    const inlineEv = _vpCollectInlineEvidence(matchedBlockPairs, oldRefs, newRefs);
    const wtMergeVotes = _vpCollectWikitextMergeEvidence(options.oldWikitext, options.newWikitext, oldRefs, newRefs);

    const alignment = _vpAlignReferenceLists(oldRefs, newRefs, {
        pairVotes: inlineEv.pairVotes,
        earliestOrigForNew: inlineEv.earliestOrigForNew,
        wtMergeVotes: wtMergeVotes
    });
    const annotatedOldRefs = alignment.annotatedOldRefs;
    const annotatedNewRefs = alignment.annotatedNewRefs;

    // Annotate changed body blocks (cursor-matched above)
    const directChangedBlocks = [];
    const shiftUpOnlyBlocks = [];
    const otherRenumberBlocks = [];

    let inlineShiftUpCount = 0;
    for (let p = 0; p < matchedBlockPairs.length; p++) {
        const ob = matchedBlockPairs[p].ob;
        const nb = matchedBlockPairs[p].nb;
        if (ob.textWithRefs !== nb.textWithRefs || ob.html !== nb.html) {
            const annotated = _vpAnnotateChangedBlockPair(doc, ob, nb, alignment);
            inlineShiftUpCount += annotated.shiftUpCount;
            if (annotated.hasDirectChange) {
                directChangedBlocks.push(annotated);
            } else if (annotated.hasShiftUp) {
                shiftUpOnlyBlocks.push(annotated);
            } else {
                otherRenumberBlocks.push(annotated);
            }
        }
    }

    const totalShiftUpCount = Math.max(alignment.shiftedUpRefCount, inlineShiftUpCount);
    const cascadeCount = alignment.cascadeShiftedRefCount || 0;
    const removedRefCount = Math.max(0, oldRefs.length - newRefs.length);
    const tplNote = options.templateRemoved
        ? ' | <span style="color:#14866d; font-weight:bold;">रखरखाव साँचा हटाया गया</span>'
        : '';
    const shiftStatNote = totalShiftUpCount > 0
        ? ' | <span class="drm-vdiff-shift-stat">ऊपर खिसके (<code>^</code>): <b>' + totalShiftUpCount + '</b></span>'
        : '';
    const cascadeStatNote = cascadeCount > 0
        ? ' | <span class="drm-vdiff-cascade-stat" title="ऊपर से हटे सन्दर्भों के कारण एकसमान ऑफसेट से स्वतः समायोजित सन्दर्भ (सामान्य रूप व होवर टूलटिप सहित)">क्रम-समायोजित: <b>' + cascadeCount + '</b></span>'
        : '';

    const summaryBarHtml =
        '<div class="drm-vdiff-stats">' +
        '<span><strong>यथादृश्य सारांश:</strong> प्रत्यक्ष सन्दर्भ बदलाव: <b>' + directChangedBlocks.length + '</b>' +
        (otherRenumberBlocks.length > 0 ? ' (+' + otherRenumberBlocks.length + ' अन्य क्रमांक समायोजन)' : '') +
        shiftStatNote + cascadeStatNote + ' | ' +
        'सन्दर्भ क्रमांक: <b>' + oldRefs.length + '</b> → <b style="color:#14866d;">' + newRefs.length + '</b>' +
        (removedRefCount > 0 ? ' (<b>' + removedRefCount + '</b> एकीकृत/समेकित)' : '') +
        tplNote + '</span>' +
        '<div class="drm-vdiff-subtabs">' +
        '<button type="button" class="mw-ui-button drm-vdiff-subtab-btn drm-vdiff-subtab-active" data-vview="diff">यथादृश्य अंतर (Diff)</button>' +
        '<button type="button" class="mw-ui-button drm-vdiff-subtab-btn" data-vview="full">पूर्ण यथादृश्य पूर्वावलोकन (Full Preview)</button>' +
        '</div>' +
        '</div>';

    const legendBarHtml =
        '<div class="drm-vdiff-legend" aria-label="रंग-संकेत">' +
        '<strong>रंग-संकेत:</strong> ' +
        '<span class="drm-vdiff-legend-item"><mark class="drm-vdiff-ref-mark">[1]</mark> अपरिवर्तित / सामान्य</span>' +
        '<span class="drm-vdiff-legend-item"><del class="drm-vdiff-legend-del">[3]</del> हटाया/विलय से बदला पुराना (लाल कटा हुआ)</span>' +
        '<span class="drm-vdiff-legend-item"><ins class="drm-vdiff-legend-add">[1]</ins> नया / एकीकृत अथवा अद्यतन (हरा)</span>' +
        '<span class="drm-vdiff-legend-item"><span class="drm-vdiff-ref-shifted drm-vdiff-legend-shifted" title="नीचे से ऊपर खिसका: [5] → [4]">^[4]</span> <b>^ व बैंगनी रंग:</b> नया खिसकाव बिंदु या संपादित सन्दर्भ जो नीचे से ऊपर खिसका (शेष समान क्रम-समायोजन सामान्य व होवर टूलटिप सहित)</span>' +
        '</div>';

    // Panel 1: Semantic Visual Diff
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
    if (directChangedBlocks.length > 0 || shiftUpOnlyBlocks.length > 0 || otherRenumberBlocks.length > 0) {
        blocksDiffHtml = '<div class="drm-vdiff-section">' +
            '<div class="drm-vdiff-sec-title">१. मुख्य पाठ में बदले गए सन्दर्भ व फुटनोट क्रमांक (' +
            directChangedBlocks.length + ' प्रत्यक्ष' +
            (shiftUpOnlyBlocks.length > 0 ? ', ' + shiftUpOnlyBlocks.length + ' मुख्य खिसकाव बिंदु' : '') +
            ')</div>';
        if (directChangedBlocks.length > 0) {
            blocksDiffHtml += renderBlockRows(directChangedBlocks);
        }
        if (shiftUpOnlyBlocks.length > 0) {
            blocksDiffHtml += '<div class="drm-vdiff-shift-subbar">नए खिसकाव बिंदु या प्रत्यक्ष संपादित ऊपर खिसके सन्दर्भ (बैंगनी रंग व <code>^</code> चिन्ह):</div>' +
                renderBlockRows(shiftUpOnlyBlocks);
        }
        if (otherRenumberBlocks.length > 0) {
            blocksDiffHtml += '<details style="padding:6px 10px; background:#f8f9fa; border-top:1px solid #eaecf0;">' +
                '<summary style="cursor:pointer; font-size:12px; color:#54595d;">केवल समान क्रम-समायोजित अन्य ' + otherRenumberBlocks.length + ' अनुच्छेद देखें (होवर पर पुराना→नया क्रमांक)</summary>' +
                '<div style="margin-top:6px;">' + renderBlockRows(otherRenumberBlocks) + '</div>' +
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
            let cls = '';
            let badge = '';
            let extraAttrs = '';
            const oldAttr = it.displayOldNum !== undefined && it.displayOldNum !== null ? it.displayOldNum : it.oldNum;
            const dispNum = it.displayNewNum !== undefined && it.displayNewNum !== null ? it.displayNewNum : it.newNum;
            if (it.status === 'removed') {
                cls = 'drm-vdiff-ref-removed';
                badge = it.mergedIntoNewNum
                    ? ' <span class="drm-vdiff-badge-del">[विलय → ' + _vpEscapeHtml(it.mergedIntoNewNum) + ']</span>'
                    : ' <span class="drm-vdiff-badge-del">[हटाया/एकीकृत]</span>';
            } else if (it.status === 'shifted_up') {
                // In original list, keep the whole reference row uncolored and highlight ONLY the `(खिसका: [old] → [new])` tag in purple.
                cls = 'drm-vdiff-ref-orig-shifted';
                const escTip = _vpEscapeHtml(it.tooltip || ('नीचे से ऊपर खिसका: [' + oldAttr + '] → [' + dispNum + ']'));
                extraAttrs = ' title="' + escTip + '" data-old-num="' + _vpEscapeHtml(oldAttr) + '" data-new-num="' + _vpEscapeHtml(dispNum) + '"';
                badge = ' <span class="drm-vdiff-badge-orig-shift" title="' + escTip + '" data-old-num="' + _vpEscapeHtml(oldAttr) + '" data-new-num="' + _vpEscapeHtml(dispNum) + '">(खिसका: [' + _vpEscapeHtml(oldAttr) + '] → [' + _vpEscapeHtml(dispNum) + '])</span>';
            } else if (it.status === 'cascade_shifted') {
                cls = 'drm-vdiff-ref-cascade-item';
                const escTip = _vpEscapeHtml(it.tooltip || '');
                extraAttrs = ' title="' + escTip + '" data-old-num="' + _vpEscapeHtml(oldAttr) + '" data-new-num="' + _vpEscapeHtml(dispNum) + '"';
            }
            refsDiffHtml += '<li class="' + cls + '"' + extraAttrs + '>' + it.html + badge + '</li>';
        }
        if (annotatedOldRefs.length === 0) {
            refsDiffHtml += '<li style="list-style:none; color:#72777d;"><em>(कोई रेंडर सन्दर्भ नहीं)</em></li>';
        }
        refsDiffHtml += '</ol></td><td class="drm-vdiff-refcol"><ol class="drm-vdiff-reflist">';

        for (let i = 0; i < annotatedNewRefs.length; i++) {
            const it = annotatedNewRefs[i];
            let cls = '';
            let badge = '';
            let extraAttrs = '';
            const dispNum = it.displayNewNum !== undefined && it.displayNewNum !== null ? it.displayNewNum : it.newNum;
            const oldAttr = it.displayOldNum !== undefined && it.displayOldNum !== null ? it.displayOldNum : it.oldNum;
            if (it.status === 'shifted_up') {
                cls = 'drm-vdiff-ref-shifted-item';
                const escTip = _vpEscapeHtml(it.tooltip);
                const shiftMsg = 'नीचे से ऊपर खिसका: [' + _vpEscapeHtml(oldAttr) + '] → [' + _vpEscapeHtml(dispNum) + ']';
                extraAttrs = ' title="' + escTip + '" data-old-num="' + _vpEscapeHtml(oldAttr) + '" data-new-num="' + _vpEscapeHtml(dispNum) + '"';
                badge = ' <span class="drm-vdiff-badge-shifted drm-vdiff-ref-shifted" title="' + escTip + '" data-old-num="' + _vpEscapeHtml(oldAttr) + '" data-new-num="' + _vpEscapeHtml(dispNum) + '">^[' + _vpEscapeHtml(dispNum) + ']</span>' +
                    ' <small class="drm-vdiff-shift-note">(' + shiftMsg + ')</small>' +
                    (it.contentUpdated ? ' <span class="drm-vdiff-badge-ins">[अद्यतन]</span>' : '') +
                    (it.wasAlsoMerged ? ' <span class="drm-vdiff-badge-ins">[एकीकृत]</span>' : '');
            } else if (it.status === 'cascade_shifted') {
                cls = 'drm-vdiff-ref-cascade-item';
                const escTip = _vpEscapeHtml(it.tooltip);
                extraAttrs = ' title="' + escTip + '" data-old-num="' + _vpEscapeHtml(oldAttr) + '" data-new-num="' + _vpEscapeHtml(dispNum) + '"';
            } else if (it.status === 'updated' || it.status === 'merged') {
                cls = 'drm-vdiff-ref-merged';
                badge = it.status === 'updated'
                    ? ' <span class="drm-vdiff-badge-ins">[अद्यतन]</span>'
                    : ' <span class="drm-vdiff-badge-ins">[एकीकृत]</span>';
            }
            refsDiffHtml += '<li class="' + cls + '"' + extraAttrs + '>' + it.html + badge + '</li>';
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
        legendBarHtml +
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
    '.drm-vdiff-stats { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; padding:6px 10px; background:#f8f9fa; border:1px solid #c8ccd1; border-radius:3px; margin-bottom:6px; font-size:12px; }' +
    '.drm-vdiff-shift-stat { color:#5b21b6; background:#f3e8ff; border:1px solid #7c3aed; border-radius:3px; padding:1px 6px; font-weight:bold; }' +
    '.drm-vdiff-cascade-stat { color:#54595d; background:#f8f9fa; border:1px solid #d8dce3; border-radius:3px; padding:1px 6px; cursor:help; }' +
    '.drm-vdiff-legend { display:flex; align-items:center; flex-wrap:wrap; gap:10px; padding:6px 10px; background:#fff; border:1px solid #eaecf0; border-radius:3px; margin-bottom:8px; font-size:11.5px; color:#54595d; }' +
    '.drm-vdiff-legend-item { display:inline-flex; align-items:center; gap:4px; }' +
    '.drm-vdiff-subtabs { display:flex; gap:6px; }' +
    '.drm-vdiff-subtab-btn { padding:3px 10px !important; font-size:11px !important; cursor:pointer; }' +
    '.drm-vdiff-subtab-active { background:#3366cc !important; color:#fff !important; border-color:#3366cc !important; }' +
    '.drm-vdiff-section { margin-bottom:10px; border:1px solid #c8ccd1; border-radius:3px; overflow:hidden; }' +
    '.drm-vdiff-sec-title { background:#eaecf0; padding:5px 10px; font-weight:bold; font-size:12px; border-bottom:1px solid #c8ccd1; }' +
    '.drm-vdiff-shift-subbar { background:#f3e8ff; color:#5b21b6; border-top:1px solid #d8b4fe; border-bottom:1px solid #d8b4fe; padding:4px 10px; font-size:11.5px; font-weight:bold; }' +
    '.drm-vdiff-table { width:100%; max-width:100%; border-collapse:collapse; table-layout:fixed; word-wrap:break-word; overflow-wrap:anywhere; font-size:12.5px; box-sizing:border-box; }' +
    '.drm-vdiff-table th { background:#f8f9fa; padding:5px 8px; border:1px solid #eaecf0; text-align:left; font-size:11.5px; overflow-wrap:anywhere; word-wrap:break-word; min-width:0; }' +
    '.drm-vdiff-table td { padding:7px 9px; border:1px solid #eaecf0; vertical-align:top; line-height:1.5; overflow-wrap:anywhere; word-wrap:break-word; min-width:0; }' +
    '.drm-vdiff-table a[href], .drm-vdiff-table code, .drm-vdiff-full-article a[href], .drm-vdiff-full-article code { overflow-wrap:anywhere; word-break:break-word; }' +
    '.drm-vdiff-cell-old { background:#fff8f8; }' +
    '.drm-vdiff-cell-new { background:#f6fff8; }' +
    '.drm-vdiff-ref-mark { background:#fef6d8; padding:0 2px; border-radius:2px; font-weight:bold; }' +
    '.drm-vdiff-inline-del, .drm-vdiff-legend-del { background:#ffeef0; color:#b32424; border:1px solid #d73a49; border-radius:3px; padding:0 4px; text-decoration:line-through; font-weight:bold; display:inline-block; }' +
    '.drm-vdiff-inline-del sup, .drm-vdiff-inline-del a { text-decoration:line-through; color:#b32424; }' +
    '.drm-vdiff-inline-add, .drm-vdiff-legend-add { background:#e6ffed; color:#14866d; border:1px solid #14866d; border-radius:3px; padding:0 4px; text-decoration:none; font-weight:bold; display:inline-block; }' +
    '.drm-vdiff-inline-add sup, .drm-vdiff-inline-add a { color:#14866d; text-decoration:none; }' +
    '.drm-vdiff-ref-shifted { background:#f3e8ff; color:#5b21b6; border:1.5px solid #7c3aed; border-radius:3px; padding:0 5px; font-weight:bold; font-size:0.86em; display:inline-block; vertical-align:super; line-height:1.25; box-shadow:0 1px 2px rgba(124, 58, 237, 0.14); }' +
    '.drm-vdiff-legend-shifted { vertical-align:baseline; }' +
    '.drm-vdiff-inline-shifted { cursor:help; }' +
    '.drm-vdiff-inline-shift-orig { background:#faf5ff; color:#6b21a8; border:1px dashed #c084fc; border-radius:3px; padding:0 3px; }' +
    '.drm-vdiff-inline-cascade, .drm-vdiff-inline-cascade-orig { cursor:help; border-radius:2px; }' +
    '.drm-vdiff-reflist { margin:0; padding-left:22px; }' +
    '.drm-vdiff-reflist li { margin-bottom:4px; padding:2px 4px; border-radius:2px; }' +
    '.drm-vdiff-ref-removed { background:#ffeef0; color:#8b0000; text-decoration:line-through; }' +
    '.drm-vdiff-ref-merged { background:#e6ffed; border-left:3px solid #14866d; }' +
    '.drm-vdiff-ref-shifted-item { background:#f3e8ff; color:#5b21b6; border:1px solid #d8b4fe; border-left:4px solid #7c3aed; }' +
    '.drm-vdiff-ref-shifted-item .reference-text, .drm-vdiff-ref-shifted-item a { color:#5b21b6; }' +
    '.drm-vdiff-ref-orig-shifted { background:transparent; color:inherit; }' +
    '.drm-vdiff-badge-orig-shift { background:#f3e8ff; color:#5b21b6; border:1px solid #7c3aed; border-radius:3px; padding:0 5px; font-size:11px; font-weight:bold; display:inline-block; vertical-align:baseline; margin-left:4px; cursor:help; }' +
    '.drm-vdiff-ref-cascade-item { cursor:help; }' +
    '.drm-vdiff-badge-del { font-size:11px; color:#b32424; font-weight:bold; text-decoration:none; display:inline-block; }' +
    '.drm-vdiff-badge-ins { font-size:11px; color:#14866d; font-weight:bold; }' +
    '.drm-vdiff-badge-shifted { font-size:11px; vertical-align:baseline; margin-left:3px; }' +
    '.drm-vdiff-shift-note { font-size:11px; color:#6b21a8; }' +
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
