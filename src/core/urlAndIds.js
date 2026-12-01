'use strict';

// @bundle-ignore-start
const { IGNORED_ARCHIVE_HOSTS, IDENTIFIER_TYPES } = require('./constants');
// @bundle-ignore-end

function _trimTrailingUrlPunctuation(rawUrl) {
    let u = String(rawUrl || '').trim();
    while (u.length > 0) {
        const last = u.charAt(u.length - 1);
        if (last === '.' || last === ',' || last === ';' || last === ':' || last === '!' || last === '?' || last === ']' || last === "'" || last === '"') {
            u = u.slice(0, -1);
            continue;
        }
        if (last === ')') {
            let openCount = 0;
            let closeCount = 0;
            for (let i = 0; i < u.length; i++) {
                const ch = u.charAt(i);
                if (ch === '(') openCount++;
                else if (ch === ')') closeCount++;
            }
            if (closeCount > openCount) {
                u = u.slice(0, -1);
                continue;
            }
        }
        break;
    }
    return u;
}

function _safeDecodeUriPath(pathname) {
    try {
        return decodeURIComponent(pathname);
    } catch (e) {
        return pathname.replace(/%[0-9A-Fa-f]{2}/g, function (seq) {
            try {
                return decodeURIComponent(seq);
            } catch (err) {
                return seq;
            }
        });
    }
}

function isWikipediaUrl(url) {
    if (!url || typeof url !== 'string') return false;
    let trimmed = url.trim();
    if (!trimmed) return false;
    if (trimmed.indexOf('//') === 0) {
        trimmed = 'https:' + trimmed;
    }
    if (!/^https?:\/\//i.test(trimmed)) return false;
    try {
        const host = new URL(trimmed).hostname.toLowerCase();
        return host === 'wikipedia.org' || host.endsWith('.wikipedia.org');
    } catch (e) {
        return /^(?:https?:)?\/\/(?:[a-z0-9-]+\.)*wikipedia\.org(?:[/:?#]|$)/i.test(trimmed);
    }
}

function normalizeExternalUrl(rawHref) {
    if (!rawHref || typeof rawHref !== 'string') return '';
    let h = _trimTrailingUrlPunctuation(rawHref);
    if (!h) return '';
    if (h.indexOf('//') === 0) {
        h = 'https:' + h;
    }
    if (!/^https?:\/\//i.test(h)) {
        return '';
    }
    try {
        return new URL(h).href;
    } catch (e) {
        return h;
    }
}

/**
 * Unwraps nested Wayback Machine archive wrappers (`web.archive.org/web/<ts>/<origUrl>`)
 * iteratively up to 5 levels, returning the normalized inner external URL or ''.
 */
function unwrapWaybackArchiveUrl(rawUrl) {
    let cur = normalizeExternalUrl(rawUrl);
    if (!cur) return '';
    let unwrappedAny = false;
    for (let hop = 0; hop < 5; hop++) {
        let host = '';
        let pathAndRest = '';
        try {
            const uObj = new URL(cur);
            host = uObj.hostname.toLowerCase();
            pathAndRest = uObj.pathname + uObj.search + uObj.hash;
        } catch (e) {
            break;
        }
        if (host !== 'web.archive.org' && host !== 'wayback.archive.org' && host !== 'web-beta.archive.org') {
            break;
        }
        const m = pathAndRest.match(/^\/web\/(?:[0-9]{4,14}[a-z_*]*|\*)(?:\/(?:id_|if_|fw_|js_|cs_|im_|mp_|oe_))?\/((?:https?:)?\/\/.+)$/i);
        if (!m || !m[1]) break;
        const inner = normalizeExternalUrl(m[1]);
        if (!inner || inner === cur) break;
        cur = inner;
        unwrappedAny = true;
    }
    return unwrappedAny ? cur : '';
}

const _TRACKING_QUERY_PARAMS = new Set([
    'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
    'utm_id', 'utm_name', 'fbclid', 'gclid', 'dclid', 'msclkid',
    'mc_cid', 'mc_eid', 'igshid', '_ga', '_gl', 'ref_src', 'ref_url'
]);

function normalizeUrlKey(rawUrl) {
    const norm = normalizeExternalUrl(rawUrl);
    if (!norm) return '';
    try {
        const uObj = new URL(norm);
        const host = uObj.hostname.toLowerCase().replace(/^www\./, '');
        const path = _safeDecodeUriPath(uObj.pathname).replace(/\/+$/, '');
        let search = uObj.search;
        if (search && search.length > 1) {
            const kept = [];
            uObj.searchParams.forEach(function (val, key) {
                const lk = String(key || '').toLowerCase();
                if (!_TRACKING_QUERY_PARAMS.has(lk) && lk.indexOf('utm_') !== 0) {
                    kept.push(encodeURIComponent(key) + (val !== '' ? '=' + encodeURIComponent(val) : ''));
                }
            });
            search = kept.length > 0 ? ('?' + kept.join('&')) : '';
        }
        return host + path + search + uObj.hash;
    } catch (e) {
        return norm.toLowerCase().replace(/^https?:\/\/(?:www\.)?/, '').replace(/\/+$/, '');
    }
}

function isbn10To13(isbn10) {
    const clean = String(isbn10 || '').replace(/[\s–-]+/g, '').toUpperCase();
    if (!/^\d{9}[\dX]$/.test(clean)) return '';
    const body12 = '978' + clean.slice(0, 9);
    let sum = 0;
    for (let i = 0; i < 12; i++) {
        const d = body12.charCodeAt(i) - 48;
        sum += (i % 2 === 0) ? d : d * 3;
    }
    const check = (10 - (sum % 10)) % 10;
    return body12 + String(check);
}

function canonicalClusterTargetKey(rawKey) {
    if (!rawKey || typeof rawKey !== 'string') return '';
    const k = rawKey.trim();
    if (!k) return '';

    if (k.indexOf('isbn:') === 0) {
        const isbnVal = k.slice(5);
        if (isbnVal.length === 10) {
            const isbn13 = isbn10To13(isbnVal);
            if (isbn13) return 'isbn:' + isbn13;
        }
        return k;
    }
    if (k.indexOf('doi.org/') === 0) {
        return 'doi:' + k.slice(8).toLowerCase();
    }
    if (k.indexOf('dx.doi.org/') === 0) {
        return 'doi:' + k.slice(11).toLowerCase();
    }
    const pmidMatch = k.match(/^(?:pubmed\.ncbi\.nlm\.nih\.gov|ncbi\.nlm\.nih\.gov\/pubmed)\/(\d{4,12})\/?$/i);
    if (pmidMatch) {
        return 'pmid:' + pmidMatch[1];
    }
    const pmcMatch = k.match(/^(?:pmc\.ncbi\.nlm\.nih\.gov\/articles|ncbi\.nlm\.nih\.gov\/pmc\/articles)\/pmc(\d{4,12})(?:\/.*)?$/i);
    if (pmcMatch) {
        return 'pmc:' + pmcMatch[1];
    }
    const arxivMatch = k.match(/^arxiv\.org\/(?:abs|pdf)\/([a-z-]+\/\d{7}|\d{4}\.\d{4,5}(?:v\d+)?)(?:\.pdf)?$/i);
    if (arxivMatch) {
        return 'arxiv:' + arxivMatch[1].toLowerCase();
    }
    const jstorMatch = k.match(/^jstor\.org\/stable\/([a-z0-9._-]+)$/i);
    if (jstorMatch) {
        return 'jstor:' + jstorMatch[1].toLowerCase();
    }
    const bibMatch = k.match(/^ui\.adsabs\.harvard\.edu\/abs\/(\d{4}[a-z0-9.&]{15})(?:\/.*)?$/i);
    if (bibMatch) {
        return 'bibcode:' + bibMatch[1].toLowerCase();
    }
    if (k.indexOf('doi:') === 0 || k.indexOf('arxiv:') === 0 || k.indexOf('jstor:') === 0 || k.indexOf('bibcode:') === 0) {
        return k.toLowerCase();
    }
    return k;
}

function isGenericRootUrl(rawUrl) {
    const norm = normalizeExternalUrl(rawUrl);
    if (!norm) return false;
    try {
        const uObj = new URL(norm);
        const cleanPath = uObj.pathname.replace(/\/+/g, '/').toLowerCase();
        const isHomePath = (
            cleanPath === '' ||
            cleanPath === '/' ||
            cleanPath === '/index.html' ||
            cleanPath === '/index.htm' ||
            cleanPath === '/index.php' ||
            cleanPath === '/index.aspx' ||
            cleanPath === '/index.jsp' ||
            cleanPath === '/default.aspx' ||
            cleanPath === '/default.html' ||
            cleanPath === '/default.htm' ||
            cleanPath === '/home' ||
            cleanPath === '/home.html' ||
            cleanPath === '/home.htm'
        );
        return isHomePath && !uObj.search && !uObj.hash;
    } catch (e) {
        return false;
    }
}

function isIgnoredUrl(url, linkText) {
    const norm = normalizeExternalUrl(url);
    if (!norm) return true;

    const lText = (linkText || '').trim().toLowerCase();
    if (
        lText === 'archived' ||
        lText === 'पुरालेखित' ||
        lText === 'public domain material' ||
        lText === 'सार्वजनिक डोमेन सामग्री'
    ) {
        return true;
    }

    if (isWikipediaUrl(norm)) return true;

    try {
        const uObj = new URL(norm);
        const host = uObj.hostname.toLowerCase();
        if (uObj.pathname.indexOf('_(identifier)') !== -1) return true;
        if (host === 'search.worldcat.org') return true;
        if (host === 'books.google.com' || /^books\.google\.[a-z.]+$/i.test(host)) return true;

        for (let i = 0; i < IGNORED_ARCHIVE_HOSTS.length; i++) {
            const arch = IGNORED_ARCHIVE_HOSTS[i];
            if (host === arch || host.endsWith('.' + arch)) {
                return true;
            }
        }
    } catch (e) {
        return false;
    }

    return false;
}

function extractIdentifiersFromText(text) {
    const found = [];
    if (!text || typeof text !== 'string') return found;

    const cleaned = text.replace(/<!--[\s\S]*?-->/g, ' ');
    const seenKeys = new Set();

    function addId(type, value) {
        if (!value) return;
        const key = type + ':' + value;
        if (!seenKeys.has(key)) {
            seenKeys.add(key);
            found.push({ type: type, value: value, key: key });
        }
    }

    const byType = {
        doi: [],
        pmid: [],
        pmc: [],
        jstor: [],
        bibcode: [],
        arxiv: [],
        isbn: []
    };

    // 1. Template parameter forms: |doi=..., |pmid=..., |pmc=..., |jstor=..., |bibcode=..., |arxiv=..., |isbn=...
    const paramRe = /(?:^|\|)\s*(doi|pmid|pmc|jstor|bibcode|arxiv|isbn)\s*=\s*([^|\}\r\n]+)/gi;
    let pm;
    while ((pm = paramRe.exec(cleaned)) !== null) {
        const pType = pm[1].toLowerCase();
        let pVal = pm[2].trim();
        if (!pVal || pVal.indexOf('{') === 0) continue;

        if (pType === 'doi') {
            pVal = pVal.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '');
            pVal = _trimTrailingUrlPunctuation(pVal).toLowerCase();
            if (/^10\.\d{4,9}\/\S+$/.test(pVal)) {
                byType.doi.push(pVal);
            }
        } else if (pType === 'pmid') {
            const m = pVal.match(/^(\d{4,12})\b/);
            if (m) byType.pmid.push(m[1]);
        } else if (pType === 'pmc') {
            const m = pVal.match(/^(?:pmc\s*)?(\d{4,12})\b/i);
            if (m) byType.pmc.push(m[1]);
        } else if (pType === 'jstor') {
            pVal = pVal.replace(/^https?:\/\/(?:www\.)?jstor\.org\/stable\//i, '');
            pVal = _trimTrailingUrlPunctuation(pVal).toLowerCase();
            if (pVal && /^[a-z0-9._-]+$/i.test(pVal)) {
                byType.jstor.push(pVal);
            }
        } else if (pType === 'bibcode') {
            const m = pVal.match(/^(\d{4}[A-Za-z0-9.&]{15})\b/);
            if (m) byType.bibcode.push(m[1].toLowerCase());
        } else if (pType === 'arxiv') {
            pVal = pVal.replace(/^https?:\/\/arxiv\.org\/(?:abs|pdf)\//i, '').replace(/^arxiv\s*:\s*/i, '');
            pVal = _trimTrailingUrlPunctuation(pVal).toLowerCase();
            if (/^(?:[a-z-]+\/\d{7}|\d{4}\.\d{4,5}(?:v\d+)?)$/.test(pVal)) {
                byType.arxiv.push(pVal);
            }
        } else if (pType === 'isbn') {
            const rawDigits = pVal.replace(/[\s–-]+/g, '').toUpperCase();
            const m = rawDigits.match(/^(\d{9}[\dX]|\d{13})\b/);
            if (m) byType.isbn.push(m[1]);
        }
    }

    // 2. Plain-text / URL forms
    const doiTextRe = /(?:https?:\/\/(?:dx\.)?doi\.org\/|\bdoi\s*:\s*)(10\.\d{4,9}\/[^\s|<>"'\[\]{}]+)/gi;
    let m;
    while ((m = doiTextRe.exec(cleaned)) !== null) {
        const val = _trimTrailingUrlPunctuation(m[1]).toLowerCase();
        if (/^10\.\d{4,9}\/\S+$/.test(val)) byType.doi.push(val);
    }

    const pmidTextRe = /(?:https?:\/\/(?:pubmed\.ncbi\.nlm\.nih\.gov|www\.ncbi\.nlm\.nih\.gov\/pubmed)\/|\bpmid\s*:?\s*)(\d{5,12})\b/gi;
    while ((m = pmidTextRe.exec(cleaned)) !== null) {
        byType.pmid.push(m[1]);
    }

    const pmcTextRe = /(?:https?:\/\/(?:pmc\.ncbi\.nlm\.nih\.gov\/articles|www\.ncbi\.nlm\.nih\.gov\/pmc\/articles)\/|\b)pmc\s*:?\s*(\d{4,12})\b/gi;
    while ((m = pmcTextRe.exec(cleaned)) !== null) {
        byType.pmc.push(m[1]);
    }

    const jstorTextRe = /(?:https?:\/\/(?:www\.)?jstor\.org\/stable\/|\bjstor\s*:\s*)([a-z0-9._-]+)/gi;
    while ((m = jstorTextRe.exec(cleaned)) !== null) {
        const val = _trimTrailingUrlPunctuation(m[1]).toLowerCase();
        if (val) byType.jstor.push(val);
    }

    const bibcodeTextRe = /(?:https?:\/\/ui\.adsabs\.harvard\.edu\/abs\/|\bbibcode\s*:\s*)(\d{4}[a-z0-9.&]{15})\b/gi;
    while ((m = bibcodeTextRe.exec(cleaned)) !== null) {
        byType.bibcode.push(m[1].toLowerCase());
    }

    const arxivTextRe = /(?:https?:\/\/arxiv\.org\/(?:abs|pdf)\/|\barxiv\s*:\s*)([a-z-]+\/\d{7}|\d{4}\.\d{4,5}(?:v\d+)?)\b/gi;
    while ((m = arxivTextRe.exec(cleaned)) !== null) {
        byType.arxiv.push(m[1].toLowerCase());
    }

    const isbnTextRe = /(?:\bisbn(?:-1[03])?\s*:?\s*|(?:Special:BookSources|(?:विशेष:)?पुस्तक[_ ]स्रोत)\/)((?:97[89][\s–-]?)?(?:\d[\s–-]?){9}[\dXx])\b/gi;
    while ((m = isbnTextRe.exec(cleaned)) !== null) {
        const cleanIsbn = m[1].replace(/[\s–-]+/g, '').toUpperCase();
        if (/^(?:\d{9}[\dX]|\d{13})$/.test(cleanIsbn)) {
            byType.isbn.push(cleanIsbn);
        }
    }

    for (let t = 0; t < IDENTIFIER_TYPES.length; t++) {
        const type = IDENTIFIER_TYPES[t];
        const vals = byType[type];
        for (let j = 0; j < vals.length; j++) {
            addId(type, vals[j]);
        }
    }

    return found;
}

function _extractTopLevelParamValues(text, paramNameLower) {
    const results = [];
    if (!text || typeof text !== 'string') return results;

    let inComment = false;
    let inNowiki = false;
    let tplDepth = 0;
    let linkDepth = 0;
    let activeParam = null;
    const len = text.length;
    let i = 0;

    function flushParam(endIdx) {
        if (activeParam && !activeParam.readingName && activeParam.paramName === paramNameLower) {
            const val = text.slice(activeParam.valStart, endIdx).trim();
            if (val) {
                results.push(val);
            }
        }
        activeParam = null;
    }

    while (i < len) {
        if (inComment) {
            if (text.startsWith('-->', i)) {
                inComment = false;
                i += 3;
            } else {
                i++;
            }
            continue;
        }

        if (inNowiki) {
            if (text.charAt(i) === '<') {
                const nwClose = /^<\/nowiki\s*>/i.exec(text.slice(i, i + 32));
                if (nwClose) {
                    inNowiki = false;
                    i += nwClose[0].length;
                    continue;
                }
            }
            i++;
            continue;
        }

        if (text.startsWith('<!--', i)) {
            inComment = true;
            i += 4;
            continue;
        }

        if (text.charAt(i) === '<' && /^<nowiki(?=[\s>/])/i.test(text.slice(i, i + 10))) {
            let q = '';
            let lastNonWs = '';
            let k = i + 7;
            let foundGt = -1;
            while (k < len) {
                const c = text.charAt(k);
                if (q) {
                    if (c === q) q = '';
                } else if (c === '"' || c === "'") {
                    q = c;
                    lastNonWs = c;
                } else if (c === '>') {
                    foundGt = k;
                    break;
                } else if (!/\s/.test(c)) {
                    lastNonWs = c;
                }
                k++;
            }
            if (foundGt !== -1) {
                if (lastNonWs !== '/') {
                    inNowiki = true;
                }
                i = foundGt + 1;
                continue;
            }
        }

        if (text.startsWith('{{', i)) {
            tplDepth++;
            i += 2;
            continue;
        }

        if (text.startsWith('}}', i)) {
            if (activeParam && tplDepth - 1 < activeParam.paramPipeDepth) {
                flushParam(i);
            }
            if (tplDepth > 0) tplDepth--;
            i += 2;
            continue;
        }

        if (text.startsWith('[[', i)) {
            linkDepth++;
            i += 2;
            continue;
        }

        if (text.startsWith(']]', i)) {
            if (linkDepth > 0) linkDepth--;
            i += 2;
            continue;
        }

        const ch = text.charAt(i);
        if (ch === '|' && tplDepth > 0 && linkDepth === 0) {
            if (activeParam && tplDepth <= activeParam.paramPipeDepth) {
                flushParam(i);
            }
            if (!activeParam) {
                activeParam = {
                    paramPipeDepth: tplDepth,
                    readingName: true,
                    nameBuf: '',
                    paramName: '',
                    valStart: -1
                };
            }
            i++;
            continue;
        }

        if (ch === '=' && activeParam && activeParam.readingName && tplDepth === activeParam.paramPipeDepth && linkDepth === 0) {
            activeParam.paramName = activeParam.nameBuf.trim().toLowerCase();
            activeParam.readingName = false;
            activeParam.valStart = i + 1;
            i++;
            continue;
        }

        if (activeParam && activeParam.readingName && tplDepth === activeParam.paramPipeDepth && linkDepth === 0) {
            activeParam.nameBuf += ch;
        }

        i++;
    }

    if (activeParam && !activeParam.readingName) {
        flushParam(len);
    }

    return results;
}

function extractPrimaryTargetFromWikitext(refContent) {
    const emptyResult = {
        kind: 'none',
        key: '',
        url: '',
        idObj: null,
        isWikipediaPrimary: false,
        isGenericRoot: false
    };
    if (!refContent || typeof refContent !== 'string') return emptyResult;

    const cleaned = refContent.replace(/<!--[\s\S]*?-->/g, ' ');

    // 1. Explicit top-level |url= parameter takes highest precedence (balanced against nested {{...}})
    let hasExplicitUrl = false;
    const explicitUrlCandidates = _extractTopLevelParamValues(cleaned, 'url');
    if (explicitUrlCandidates.length === 0 && /^\s*url\s*=/i.test(cleaned)) {
        const leadingUrlMatch = cleaned.match(/^\s*url\s*=\s*([^|\}]*)/i);
        if (leadingUrlMatch && leadingUrlMatch[1]) {
            explicitUrlCandidates.push(leadingUrlMatch[1].trim());
        }
    }
    for (let u = 0; u < explicitUrlCandidates.length; u++) {
        const rawField = explicitUrlCandidates[u];
        if (!rawField) continue;
        const urlInsideField = rawField.match(/(?:https?:)?\/\/[^\s|<>"'\[\]{}]+/i);
        if (urlInsideField) {
            const expNorm = normalizeExternalUrl(urlInsideField[0]);
            if (expNorm) {
                if (isWikipediaUrl(expNorm)) {
                    return {
                        kind: 'none',
                        key: '',
                        url: expNorm,
                        idObj: null,
                        isWikipediaPrimary: true,
                        isGenericRoot: false
                    };
                }
                if (!isIgnoredUrl(expNorm, '')) {
                    hasExplicitUrl = true;
                    const urlKey = normalizeUrlKey(expNorm);
                    if (urlKey) {
                        return {
                            kind: 'url',
                            key: urlKey,
                            url: expNorm,
                            idObj: null,
                            isWikipediaPrimary: false,
                            isGenericRoot: isGenericRootUrl(expNorm)
                        };
                    }
                }
            }
        }
    }

    // 2. Primary canonical identifier (doi, pmid, pmc, jstor, bibcode, arxiv, isbn)
    const ids = extractIdentifiersFromText(cleaned);
    if (ids.length > 0) {
        const primaryId = ids[0];
        return {
            kind: 'id',
            key: primaryId.key,
            url: '',
            idObj: primaryId,
            isWikipediaPrimary: false,
            isGenericRoot: false
        };
    }

    if (hasExplicitUrl) {
        return emptyResult;
    }

    // 3. First non-archive/non-ignored URL (excluding secondary archive/author/editor/translator/publisher links)
    const withoutSecondaryParams = cleaned.replace(
        /\|\s*(?:archive-?url|author-?link\d*|editor-?link\d*|translator-?link\d*|publisher-?link|via)\s*=\s*[^|\}]*/gi,
        ''
    );
    const urlMatches = withoutSecondaryParams.match(/(?:^|[\s\[=(|])((?:https?:)?\/\/[^\s|<>"'\[\]{}]+)/gi) || [];
    let firstWpUrl = '';

    for (let i = 0; i < urlMatches.length; i++) {
        const rawCandidate = urlMatches[i].replace(/^[\s\[=(|]+/, '');
        const normU = normalizeExternalUrl(rawCandidate);
        if (!normU) continue;
        if (isWikipediaUrl(normU)) {
            if (!firstWpUrl) firstWpUrl = normU;
            continue;
        }
        if (!isIgnoredUrl(normU, '')) {
            const urlKey = normalizeUrlKey(normU);
            if (urlKey) {
                return {
                    kind: 'url',
                    key: urlKey,
                    url: normU,
                    idObj: null,
                    isWikipediaPrimary: false,
                    isGenericRoot: isGenericRootUrl(normU)
                };
            }
        }
    }

    if (firstWpUrl) {
        return {
            kind: 'none',
            key: '',
            url: firstWpUrl,
            idObj: null,
            isWikipediaPrimary: true,
            isGenericRoot: false
        };
    }

    return emptyResult;
}

const _TOP_CITE_TPL_RE = /^\{\{\s*(?:(?:template|साँचा|सांचा)\s*:\s*)?(?:cite[\s_a-z]*|citation|harv(?:nb|col|colnb|s|txt)?|उद्धरण|सन्दर्भ|वेब\s+सन्दर्भ|पुस्तक\s+सन्दर्भ|समाचार\s+सन्दर्भ)(?=[|\s}])/i;
const _TOP_WEBARCHIVE_TPL_RE = /^\{\{\s*(?:(?:template|साँचा|सांचा)\s*:\s*)?webarchive(?=[|\s}])/i;

function isCompositeCitationWikitext(rawContent) {
    if (!rawContent || typeof rawContent !== 'string') return false;
    const cleaned = rawContent.replace(/<!--[\s\S]*?-->/g, ' ').trim();
    if (!cleaned) return false;

    // 1. Count top-level citation templates outside nested braces
    let citeCount = 0;
    let nonCiteTextParts = [];
    let tplDepth = 0;
    let nonCiteCopyStart = 0;
    let inArchiveTpl = false;
    let len = cleaned.length;

    for (let i = 0; i < len; ) {
        if (cleaned.startsWith('{{', i)) {
            if (tplDepth === 0) {
                nonCiteTextParts.push(cleaned.slice(nonCiteCopyStart, i));
                const head = cleaned.slice(i, i + 64);
                if (_TOP_CITE_TPL_RE.test(head)) {
                    citeCount++;
                    inArchiveTpl = false;
                } else {
                    inArchiveTpl = _TOP_WEBARCHIVE_TPL_RE.test(head);
                }
            }
            tplDepth++;
            i += 2;
            continue;
        }
        if (cleaned.startsWith('}}', i)) {
            if (tplDepth > 0) {
                tplDepth--;
                if (tplDepth === 0) {
                    if (!inArchiveTpl) {
                        // Keep non-citation template text? Only top-level non-cite text is outside templates
                    }
                    inArchiveTpl = false;
                    nonCiteCopyStart = i + 2;
                }
            }
            i += 2;
            continue;
        }
        i++;
    }
    if (tplDepth === 0 && nonCiteCopyStart < len) {
        nonCiteTextParts.push(cleaned.slice(nonCiteCopyStart));
    }

    if (citeCount >= 2) {
        return true;
    }

    // 2. If single cite template, check whether it has multiple distinct canonical IDs of same type (excluding ISBN-10/13 pair)
    const strippedForUrl = cleaned
        .replace(/\{\{\s*(?:(?:template|साँचा|सांचा)\s*:\s*)?webarchive\b[^}]*\}\}/gi, ' ')
        .replace(/\|\s*(?:archive-?url|author-?link\d*|editor-?link\d*|translator-?link\d*|publisher-?link|via)\s*=\s*[^|\}]*/gi, ' ');

    const idList = extractIdentifiersFromText(strippedForUrl);
    const seenByType = Object.create(null);
    for (let k = 0; k < idList.length; k++) {
        const tp = idList[k].type;
        const canon = canonicalClusterTargetKey(idList[k].key) || idList[k].key;
        if (!seenByType[tp]) {
            seenByType[tp] = new Set();
        }
        seenByType[tp].add(canon);
        if (seenByType[tp].size >= 2) {
            return true;
        }
    }

    // 3. Multiple distinct non-ignored external URLs when not wrapped in a single citation template
    if (citeCount === 0) {
        const distinctUrlKeys = new Set();
        const urlRe = /(?:^|[\s\[=(|])((?:https?:)?\/\/[^\s|<>"'\[\]{}]+)/gi;
        let m;
        while ((m = urlRe.exec(nonCiteTextParts.join(' '))) !== null) {
            const normU = normalizeExternalUrl(m[1]);
            if (!normU || isWikipediaUrl(normU) || isIgnoredUrl(normU, '')) continue;
            const uk = normalizeUrlKey(normU);
            if (uk) distinctUrlKeys.add(uk);
            if (distinctUrlKeys.size >= 2) {
                return true;
            }
        }
    }

    return false;
}

// @bundle-ignore-start
module.exports = {
    isWikipediaUrl,
    normalizeExternalUrl,
    unwrapWaybackArchiveUrl,
    normalizeUrlKey,
    isGenericRootUrl,
    isIgnoredUrl,
    extractIdentifiersFromText,
    extractPrimaryTargetFromWikitext,
    isbn10To13,
    canonicalClusterTargetKey,
    isCompositeCitationWikitext
};
// @bundle-ignore-end
