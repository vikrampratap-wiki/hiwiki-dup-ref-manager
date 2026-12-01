'use strict';

// @bundle-ignore-start
const {
    isWikipediaUrl,
    normalizeExternalUrl,
    unwrapWaybackArchiveUrl,
    normalizeUrlKey,
    isGenericRootUrl,
    isIgnoredUrl,
    extractIdentifiersFromText,
    canonicalClusterTargetKey
} = require('../core/urlAndIds');
const { calculateSimilarityPct } = require('../core/similarity');
const { extractDomDifferentiatingKey, areIntentionallyDifferentCitations } = require('../core/differentiation');
// @bundle-ignore-end

function _safeCssEscape(value) {
    const str = String(value || '');
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
        return CSS.escape(str);
    }
    return str.replace(/([^\w-])/g, '\\$1');
}

function _escapeAttrValue(value) {
    return String(value || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function _isHiddenDomNode(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.hasAttribute && node.hasAttribute('hidden')) return true;
    const styleAttr = node.getAttribute ? (node.getAttribute('style') || '') : '';
    if (styleAttr) {
        if (/display\s*:\s*none/i.test(styleAttr) || /visibility\s*:\s*hidden/i.test(styleAttr)) {
            return true;
        }
    }
    return false;
}

function _prepareCleanRefClone(element) {
    if (!element) return null;
    const refTextNode = (element.querySelector && element.querySelector('.reference-text')) || element;
    const clone = refTextNode.cloneNode(true);

    if (clone.querySelectorAll) {
        const removable = clone.querySelectorAll('style, script, .mw-cite-backlink, .mw-ext-cite-error, [hidden]');
        for (let i = 0; i < removable.length; i++) {
            removable[i].remove();
        }
        const styledNodes = clone.querySelectorAll('[style]');
        for (let j = 0; j < styledNodes.length; j++) {
            if (_isHiddenDomNode(styledNodes[j])) {
                styledNodes[j].remove();
            }
        }
        // Remove duplicate VE/CX <cite> echo when two CS1 <cite> nodes echo each other inside one reference
        const citeNodes = Array.from(clone.querySelectorAll('cite'));
        if (citeNodes.length >= 2) {
            const seenCiteNorms = [];
            for (let c = 0; c < citeNodes.length; c++) {
                const cNode = citeNodes[c];
                const isCs1OrVe = (cNode.hasAttribute && cNode.hasAttribute('data-ve-ignore')) ||
                    (cNode.className && /\b(?:citation|cs1|cs2)\b/i.test(String(cNode.className))) ||
                    (cNode.id && /^CITEREF/i.test(cNode.id));
                if (!isCs1OrVe) continue;
                const cNorm = (cNode.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
                if (!cNorm) continue;
                const isEcho = seenCiteNorms.some(function (prev) {
                    return prev === cNorm || (cNorm.length >= 16 && (prev.indexOf(cNorm) !== -1 || cNorm.indexOf(prev) !== -1));
                });
                if (isEcho) {
                    cNode.remove();
                } else {
                    seenCiteNorms.push(cNorm);
                }
            }
        }
    }

    return clone;
}

/**
 * Strips quotation marks placed around external CS1 `<a ...>title</a>` links on a cloned
 * `.reference-text` node so differing title paraphrases for the same URL do not masquerade as `<q>` quotes.
 */
function _extractQuoteCheckTextFromClone(clone) {
    if (!clone) return '';
    if (clone.querySelectorAll) {
        const links = clone.querySelectorAll('a[href]');
        for (let i = 0; i < links.length; i++) {
            const a = links[i];
            const href = (a.getAttribute('href') || '').trim();
            if (!/^(?:https?:)?\/\//i.test(href)) continue;

            // MediaWiki CS1 puts quotes inside the <a> ("Title")
            const aTxt = (a.textContent || '').trim();
            if (
                aTxt.length >= 2 &&
                ((aTxt.charAt(0) === '"' && aTxt.charAt(aTxt.length - 1) === '"') ||
                 (aTxt.charAt(0) === '\u201c' && aTxt.charAt(aTxt.length - 1) === '\u201d'))
            ) {
                a.textContent = aTxt.slice(1, -1);
                continue;
            }

            // Fallback when quotes wrap outside <a> ("<a>Title</a>")
            const prev = a.previousSibling;
            const next = a.nextSibling;
            if (prev && prev.nodeType === 3 && next && next.nodeType === 3) {
                const pVal = prev.nodeValue || '';
                const nVal = next.nodeValue || '';
                if (/["\u201c]\s*$/.test(pVal) && /^\s*["\u201d]/.test(nVal)) {
                    prev.nodeValue = pVal.replace(/["\u201c](\s*)$/, '$1');
                    next.nodeValue = nVal.replace(/^(\s*)["\u201d]/, '$1');
                }
            }
        }
    }
    return (clone.textContent || '').replace(/\s+/g, ' ').trim();
}

function getCleanRefText(element) {
    const clone = _prepareCleanRefClone(element);
    if (!clone) return '';
    return (clone.textContent || '').replace(/\s+/g, ' ').trim();
}

function _isExcerptTransclusionNode(node) {
    if (!node || !node.getAttribute) return false;
    const typeofAttr = node.getAttribute('typeof') || '';
    if (typeofAttr.indexOf('mw:Transclusion') === -1) return false;
    const dataMw = node.getAttribute('data-mw');
    if (!dataMw) return false;
    try {
        const parsed = JSON.parse(dataMw);
        const parts = parsed.parts || [];
        for (let i = 0; i < parts.length; i++) {
            const target = parts[i] && parts[i].template && parts[i].template.target;
            if (!target) continue;
            const href = (target.href || '').toLowerCase();
            const wt = (target.wt || '').toLowerCase();
            if (href.indexOf('excerpt') !== -1 || wt.indexOf('excerpt') !== -1) {
                return true;
            }
        }
    } catch (e) {
        return false;
    }
    return false;
}

function isRefFromExcerptInDoc(refItem, rootDoc) {
    if (!refItem || !rootDoc || !refItem.querySelectorAll) return false;
    const backlinks = refItem.querySelectorAll('.mw-cite-backlink a[href^="#"]');
    for (let i = 0; i < backlinks.length; i++) {
        const rawHref = backlinks[i].getAttribute('href') || '';
        const fragmentId = rawHref.slice(1);
        if (!fragmentId) continue;

        let sourceElement = null;
        if (rootDoc.getElementById) {
            sourceElement = rootDoc.getElementById(fragmentId);
            if (!sourceElement) {
                try {
                    const decodedId = decodeURIComponent(fragmentId);
                    if (decodedId !== fragmentId) {
                        sourceElement = rootDoc.getElementById(decodedId);
                    }
                } catch (e) {
                    // ignore malformed percent encoding
                }
            }
        }
        if (!sourceElement && rootDoc.querySelector) {
            try {
                sourceElement = rootDoc.querySelector('#' + _safeCssEscape(fragmentId));
            } catch (e) {
                sourceElement = null;
            }
        }

        let node = sourceElement;
        while (node && node.nodeType === 1) {
            if (_isExcerptTransclusionNode(node)) return true;
            const about = node.getAttribute ? node.getAttribute('about') : '';
            if (about && rootDoc.querySelectorAll) {
                try {
                    const group = rootDoc.querySelectorAll('[about="' + _escapeAttrValue(about) + '"]');
                    for (let g = 0; g < group.length; g++) {
                        if (_isExcerptTransclusionNode(group[g])) return true;
                    }
                } catch (e) {
                    // ignore selector edge cases
                }
            }
            node = node.parentElement;
        }
    }
    return false;
}

function _isElementPreceding(a, b) {
    if (!a || !b || a === b || !a.compareDocumentPosition) return false;
    const pos = a.compareDocumentPosition(b);
    return Boolean(pos & 4); // Node.DOCUMENT_POSITION_FOLLOWING === 4
}

function extractRefListsFromDoc(rootDoc) {
    if (!rootDoc || !rootDoc.querySelectorAll) return [];

    const candidates = rootDoc.querySelectorAll('ol.references, .reflist > ol, .mw-references-wrap > ol');
    const seenOls = new Set();
    const lists = [];

    for (let i = 0; i < candidates.length; i++) {
        const ol = candidates[i];
        if (seenOls.has(ol)) continue;
        if (ol.closest && ol.closest('li')) continue;
        if (ol.parentElement && ol.parentElement.closest && ol.parentElement.closest('ol.references')) continue;
        seenOls.add(ol);
        lists.push(ol);
    }

    const headings = Array.from(rootDoc.querySelectorAll('h1, h2, h3, h4, h5, h6'));
    const results = [];

    for (let idx = 0; idx < lists.length; idx++) {
        const ol = lists[idx];
        let sectionIdx = 0;
        for (let h = 0; h < headings.length; h++) {
            if (_isElementPreceding(headings[h], ol)) {
                sectionIdx = h;
            } else {
                break;
            }
        }
        results.push({
            olElement: ol,
            sectionIndex: sectionIdx,
            listIndex: idx
        });
    }

    return results;
}

function _isIdentifierResolverHref(normUrl) {
    if (!normUrl) return false;
    try {
        const uObj = new URL(normUrl);
        const host = uObj.hostname.toLowerCase().replace(/^www\./, '');
        const path = uObj.pathname.toLowerCase();
        if (host === 'doi.org' || host === 'dx.doi.org') return true;
        if (host === 'pubmed.ncbi.nlm.nih.gov' && /^\/\d{5,12}\/?$/.test(path)) return true;
        if (host === 'ncbi.nlm.nih.gov' && /^\/pubmed\/\d{5,12}\/?$/.test(path)) return true;
        if (host === 'pmc.ncbi.nlm.nih.gov' && /^\/articles\/pmc\d+/i.test(path)) return true;
        if (host === 'ncbi.nlm.nih.gov' && /^\/pmc\/articles\/pmc\d+/i.test(path)) return true;
        if (host === 'jstor.org' && /^\/stable\//.test(path)) return true;
        if (host === 'ui.adsabs.harvard.edu' && /^\/abs\//.test(path)) return true;
        if (host === 'arxiv.org' && /^\/(?:abs|pdf)\//.test(path)) return true;
    } catch (e) {
        return false;
    }
    return false;
}

function _extractDomPrimaryTarget(item, cleanText) {
    const scopeNode = (item.querySelector && item.querySelector('.reference-text')) || item;
    const links = scopeNode.querySelectorAll ? scopeNode.querySelectorAll('a') : [];

    let primaryExternalUrl = '';
    let primaryExternalKey = '';
    let firstResolverUrl = '';
    let firstWpUrl = '';
    let firstArchivedFallbackUrl = '';
    let firstArchivedFallbackKey = '';
    const hrefStringsForId = [];

    for (let i = 0; i < links.length; i++) {
        const link = links[i];
        if (link.closest && link.closest('.mw-cite-backlink')) continue;
        const rawHref = (link.getAttribute('href') || '').trim();
        if (!rawHref || rawHref.charAt(0) === '#') continue;

        let decodedHref = rawHref;
        try {
            decodedHref = decodeURIComponent(rawHref);
        } catch (e) {
            decodedHref = rawHref;
        }
        if (
            /special:booksources\//i.test(decodedHref) ||
            decodedHref.indexOf('पुस्तक_स्रोत/') !== -1 ||
            decodedHref.indexOf('पुस्तक स्रोत/') !== -1
        ) {
            hrefStringsForId.push(decodedHref);
            continue;
        }

        const normUrl = normalizeExternalUrl(rawHref);
        if (!normUrl) continue;

        if (isWikipediaUrl(normUrl)) {
            if (!firstWpUrl && normUrl.indexOf('_(identifier)') === -1) {
                firstWpUrl = normUrl;
            }
            continue;
        }

        const linkText = (link.textContent || '').trim();
        if (isIgnoredUrl(normUrl, linkText)) {
            if (!firstArchivedFallbackUrl) {
                const unwrapped = unwrapWaybackArchiveUrl(normUrl);
                if (unwrapped && !isWikipediaUrl(unwrapped) && !isIgnoredUrl(unwrapped, '')) {
                    const unwrappedKey = normalizeUrlKey(unwrapped);
                    if (unwrappedKey) {
                        firstArchivedFallbackUrl = unwrapped;
                        firstArchivedFallbackKey = unwrappedKey;
                    }
                }
            }
            continue;
        }

        if (_isIdentifierResolverHref(normUrl)) {
            hrefStringsForId.push(normUrl);
            if (!firstResolverUrl) firstResolverUrl = normUrl;
            continue;
        }

        if (!primaryExternalUrl) {
            const urlKey = normalizeUrlKey(normUrl);
            if (urlKey) {
                primaryExternalUrl = normUrl;
                primaryExternalKey = urlKey;
            }
        }
    }

    // 1. Primary non-resolver external URL (unless secondary author/wp links were skipped cleanly above)
    if (primaryExternalUrl && primaryExternalKey) {
        return {
            kind: 'url',
            key: primaryExternalKey,
            url: primaryExternalUrl,
            urlKey: primaryExternalKey,
            isGenericRoot: isGenericRootUrl(primaryExternalUrl)
        };
    }

    // 2. Canonical identifiers (from hrefs like doi.org / Special:BookSources or cleanText)
    const combinedIdInput = (hrefStringsForId.length > 0 ? hrefStringsForId.join(' ') + ' ' : '') + (cleanText || '');
    const ids = extractIdentifiersFromText(combinedIdInput);
    if (ids.length > 0) {
        const primaryId = ids[0];
        return {
            kind: 'id',
            key: primaryId.key,
            url: firstResolverUrl || '',
            urlKey: primaryId.key,
            isGenericRoot: false
        };
    }

    // 3. Fallback resolver URL if somehow regex didn't parse it
    if (firstResolverUrl) {
        const resKey = normalizeUrlKey(firstResolverUrl);
        if (resKey) {
            return {
                kind: 'url',
                key: resKey,
                url: firstResolverUrl,
                urlKey: resKey,
                isGenericRoot: false
            };
        }
    }

    // 4. Archived Wayback wrapper whose live target matches another live reference (CS1 dead/bot: unknown links)
    if (firstArchivedFallbackUrl && firstArchivedFallbackKey) {
        return {
            kind: 'url',
            key: firstArchivedFallbackKey,
            url: firstArchivedFallbackUrl,
            urlKey: firstArchivedFallbackKey,
            isGenericRoot: isGenericRootUrl(firstArchivedFallbackUrl),
            isArchiveFallback: true
        };
    }

    // 5. Wikipedia-only citation (primary target is Wikipedia) -> excluded
    if (firstWpUrl) {
        return null;
    }

    return null;
}

function _clusterBucketRefs(bucketRefs, requiredSim) {
    if (bucketRefs.length < 2) return [];
    if (requiredSim <= 0) {
        return [bucketRefs.slice()];
    }

    const assigned = new Array(bucketRefs.length).fill(false);
    const clusters = [];

    for (let i = 0; i < bucketRefs.length; i++) {
        if (assigned[i]) continue;
        const cluster = [bucketRefs[i]];
        assigned[i] = true;

        for (let j = i + 1; j < bucketRefs.length; j++) {
            if (assigned[j]) continue;
            const cand = bucketRefs[j];
            let fitsAll = true;
            for (let m = 0; m < cluster.length; m++) {
                const sim = calculateSimilarityPct(cluster[m].text, cand.text, requiredSim);
                if (sim < requiredSim) {
                    fitsAll = false;
                    break;
                }
            }
            if (fitsAll) {
                cluster.push(cand);
                assigned[j] = true;
            }
        }

        if (cluster.length > 1) {
            clusters.push(cluster);
        }
    }

    return clusters;
}

function extractDuplicatesFromDOM(rootDoc, minSimilarityPct) {
    const minSim = (typeof minSimilarityPct === 'number' && !isNaN(minSimilarityPct)) ? minSimilarityPct : 0;
    const refLists = extractRefListsFromDoc(rootDoc);
    if (refLists.length === 0) return [];

    const duplicates = [];

    for (let l = 0; l < refLists.length; l++) {
        const listInfo = refLists[l];
        const olEl = listInfo.olElement;
        const listIdx = listInfo.listIndex;
        const sectionIdx = listInfo.sectionIndex;

        // Per-list scoping so duplicate in list 2 is never suppressed by list 1
        const seenKeysInList = new Set();
        const targetMap = new Map();
        const items = Array.from(olEl.children || []);
        let refCounter = 0;

        for (let idx = 0; idx < items.length; idx++) {
            const item = items[idx];
            if (!item.tagName || item.tagName.toLowerCase() !== 'li') continue;
            refCounter++;

            if (isRefFromExcerptInDoc(item, rootDoc)) {
                continue;
            }

            const refId = item.id || ('ref-' + listIdx + '-' + refCounter);
            const refNumStr = String(refCounter);
            const cleanClone = _prepareCleanRefClone(item);
            const refText = cleanClone ? (cleanClone.textContent || '').replace(/\s+/g, ' ').trim() : '';
            const target = _extractDomPrimaryTarget(item, refText);
            if (!target || !target.key) continue;

            const quoteCheckText = cleanClone ? _extractQuoteCheckTextFromClone(cleanClone) : refText;

            const qNodes = item.querySelectorAll ? item.querySelectorAll('q') : [];
            const quotes = [];
            for (let q = 0; q < qNodes.length; q++) {
                const qt = (qNodes[q].textContent || '').trim();
                if (qt) quotes.push(qt);
            }

            const refObj = {
                id: refId,
                num: refNumStr,
                number: refCounter,
                text: refText,
                quoteCheckText: quoteCheckText,
                sectionIndex: sectionIdx,
                quotes: quotes,
                isArchiveFallback: Boolean(target.isArchiveFallback)
            };

            const diffKey = extractDomDifferentiatingKey(target.url || target.key, refObj);
            const clusterTargetKey = canonicalClusterTargetKey(target.key) || target.key;
            const bucketKey = clusterTargetKey + '::' + diffKey;

            if (targetMap.has(bucketKey)) {
                const bucket = targetMap.get(bucketKey);
                bucket.refs.push(refObj);
                if (bucket.target.isArchiveFallback && !target.isArchiveFallback) {
                    bucket.target = target;
                    bucket.targetKey = target.key;
                }
            } else {
                targetMap.set(bucketKey, {
                    targetKey: target.key,
                    clusterTargetKey: clusterTargetKey,
                    bucketKey: bucketKey,
                    target: target,
                    refs: [refObj]
                });
            }
        }

        targetMap.forEach(function (entry) {
            const targetKey = entry.targetKey;
            const bucketKey = entry.bucketKey;
            if (entry.refs.length < 2 || seenKeysInList.has(bucketKey)) return;

            const requiredSim = entry.target.isGenericRoot ? Math.max(minSim, 80) : minSim;
            const clusters = _clusterBucketRefs(entry.refs, requiredSim);

            for (let c = 0; c < clusters.length; c++) {
                const cluster = clusters[c];
                // Never flag two bare archive-snapshot-only refs unless at least one carries a live/direct target
                if (!cluster.some(function (r) { return !r.isArchiveFallback; })) continue;
                if (areIntentionallyDifferentCitations(targetKey, cluster)) continue;

                let minPairSim = 100;
                let maxPairSim = 0;
                const orig = cluster[0];

                for (let a = 0; a < cluster.length; a++) {
                    for (let b = a + 1; b < cluster.length; b++) {
                        const pairSim = calculateSimilarityPct(cluster[a].text, cluster[b].text);
                        if (pairSim < minPairSim) minPairSim = pairSim;
                        if (pairSim > maxPairSim) maxPairSim = pairSim;
                    }
                }

                if (requiredSim > 0 && minPairSim < requiredSim) {
                    continue;
                }

                const outRefs = cluster.map(function (r, idxInCluster) {
                    const base = {
                        id: r.id,
                        num: r.num,
                        number: r.number,
                        text: r.text,
                        sectionIndex: r.sectionIndex
                    };
                    if (idxInCluster > 0) {
                        const simVsFirst = calculateSimilarityPct(orig.text, r.text);
                        base.simNum = simVsFirst;
                        base.simStr = simVsFirst + '%';
                    }
                    return base;
                });

                seenKeysInList.add(bucketKey);
                duplicates.push({
                    key: targetKey,
                    kind: entry.target.kind,
                    url: entry.target.url,
                    urlKey: entry.target.urlKey,
                    minSim: minPairSim,
                    maxSim: maxPairSim,
                    listIndex: listIdx,
                    refs: outRefs
                });
            }
        });
    }

    return duplicates;
}

// @bundle-ignore-start
module.exports = {
    getCleanRefText,
    isRefFromExcerptInDoc,
    extractRefListsFromDoc,
    extractDuplicatesFromDOM
};
// @bundle-ignore-end
