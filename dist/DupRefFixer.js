// <nowiki>
/**
 * DupRefFixer.js — Unified Duplicate Reference Manager (Hindi Wikipedia)
 * Built from modular sources under src/ — do not edit dist/DupRefFixer.js manually.
 */
(function (window, document, mw, $) {
'use strict';

// === Module: src/core/constants.js ===
const DRM_VERSION = '6.0.0';
const DRM_USER_AGENT = 'DupRefManager/6.0 (Hindi Wikipedia)';

const OPEN_TPL = '{' + '{';
const CLOSE_TPL = '}' + '}';
const OPEN_LINK = '[' + '[';
const CLOSE_LINK = ']' + ']';
const TOOL_SUMMARY_TAG = ' (' + OPEN_LINK + 'सदस्य:विक्रम प्रताप/DupRefFixer.js|द्विरुक्त सन्दर्भ प्रबन्धक' + CLOSE_LINK + ')';

const HINDI_MONTHS = [
    'जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून',
    'जुलाई', 'अगस्त', 'सितम्बर', 'अक्टूबर', 'नवम्बर', 'दिसम्बर'
];

const REF_HEADINGS_LIST = [
    'सन्दर्भ', 'टिप्पणियाँ', 'सन्दर्भ सूची', 'References',
    'टिप्पणी सूची', 'संदर्भ सूची', 'संदर्भ', 'टिप्पणी'
];

const TARGET_CHECK_CATEGORIES = [
    'श्रेणी:डुप्लिकेट सन्दर्भों वाले सभी लेख',
    'श्रेणी:डुप्लीकेट सन्दर्भों वाले सभी लेख',
    'श्रेणी:निर्वाचित लेख',
    'श्रेणी:अच्छे लेख'
];

const MAINTENANCE_TEMPLATE_ALIASES = [
    'duplicated citations',
    'duplicate references',
    'duplicate citations',
    'dupiref',
    'डुप्लिकेट सन्दर्भ',
    'डुप्लीकेट सन्दर्भ',
    'द्विरुक्त सन्दर्भ'
];

const SHORTHAND_BACKREFS = [
    'ibid',
    'opcit',
    'loccit',
    'idem',
    'वही',
    'तदेव',
    'पूर्वोक्त',
    'उपर्युक्त'
];

const VIDEO_HOSTS = [
    'youtube.com',
    'youtu.be',
    'vimeo.com'
];

const IGNORED_ARCHIVE_HOSTS = [
    'archive.org',
    'archive.today',
    'archive.is',
    'archive.ph',
    'archive.vn',
    'archive.md',
    'ghostarchive.org',
    'webcitation.org'
];

const IDENTIFIER_TYPES = [
    'doi',
    'pmid',
    'pmc',
    'jstor',
    'bibcode',
    'arxiv',
    'isbn'
];

// === Module: src/core/wikitextRanges.js ===
const _IGNORED_TAG_RE = /^<(nowiki|pre|syntaxhighlight|source|code|math|timeline|templatedata|noinclude|includeonly|onlyinclude|score|graph|mapframe|hiero|ce|chem)(?=[\s>/])/i;
const _REFLIST_START_RE = /\{\{\s*(?:(?:template|साँचा|सांचा)\s*:\s*)?(?:reflist|टिप्पणीसूची|सन्दर्भसूची|संदर्भसूची|notelist|सन्दर्भ|संदर्भ)(?=[\s|}]|<!--)/gi;

function _findOpeningTagEnd(text, scanStart) {
    let inQuote = '';
    let lastNonWsOutside = '';
    let i = scanStart;
    while (i < text.length) {
        const ch = text.charAt(i);
        if (inQuote) {
            if (ch === inQuote) {
                inQuote = '';
            }
            i++;
            continue;
        }
        if (ch === '"' || ch === "'") {
            inQuote = ch;
            lastNonWsOutside = ch;
            i++;
            continue;
        }
        if (ch === '>') {
            return {
                tagEnd: i + 1,
                isSelfClosing: lastNonWsOutside === '/'
            };
        }
        if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '\n') {
            lastNonWsOutside = ch;
        }
        i++;
    }
    return null;
}

function getIgnoredRanges(wikitext) {
    const ranges = [];
    if (!wikitext || typeof wikitext !== 'string') return ranges;

    let i = 0;
    const len = wikitext.length;

    while (i < len) {
        const ltIdx = wikitext.indexOf('<', i);
        if (ltIdx === -1) break;

        if (wikitext.startsWith('<!--', ltIdx)) {
            const closeIdx = wikitext.indexOf('-->', ltIdx + 4);
            if (closeIdx !== -1) {
                ranges.push({ start: ltIdx, end: closeIdx + 3, tag: 'comment' });
                i = closeIdx + 3;
            } else {
                ranges.push({ start: ltIdx, end: len, tag: 'comment' });
                break;
            }
            continue;
        }

        const slice = wikitext.slice(ltIdx, ltIdx + 24);
        const tagMatch = _IGNORED_TAG_RE.exec(slice);
        if (tagMatch) {
            const tagName = tagMatch[1].toLowerCase();
            const openInfo = _findOpeningTagEnd(wikitext, ltIdx + 1 + tagName.length);
            if (!openInfo) {
                i = ltIdx + 1;
                continue;
            }
            if (openInfo.isSelfClosing) {
                ranges.push({ start: ltIdx, end: openInfo.tagEnd, tag: tagName });
                i = openInfo.tagEnd;
                continue;
            }
            const closeRe = new RegExp('</' + tagName + '\\s*>', 'gi');
            closeRe.lastIndex = openInfo.tagEnd;
            const closeMatch = closeRe.exec(wikitext);
            if (closeMatch) {
                const closeEnd = closeMatch.index + closeMatch[0].length;
                ranges.push({ start: ltIdx, end: closeEnd, tag: tagName });
                i = closeEnd;
                continue;
            }
            i = openInfo.tagEnd;
            continue;
        }

        i = ltIdx + 1;
    }

    return ranges;
}

function getRangeContaining(index, sortedRanges) {
    if (!Array.isArray(sortedRanges) || sortedRanges.length === 0) return null;
    let lo = 0;
    let hi = sortedRanges.length - 1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const r = sortedRanges[mid];
        if (index < r.start) {
            hi = mid - 1;
        } else if (index >= r.end) {
            lo = mid + 1;
        } else {
            return r;
        }
    }
    return null;
}

function isIndexInRanges(index, sortedRanges) {
    return getRangeContaining(index, sortedRanges) !== null;
}

function getLdrRanges(wikitext, ignoredRanges) {
    const ldrRanges = [];
    if (!wikitext || typeof wikitext !== 'string') return ldrRanges;

    const ignored = Array.isArray(ignoredRanges) ? ignoredRanges : getIgnoredRanges(wikitext);

    // 1. <references ...>...</references> (excluding self-closing <references />)
    const refsStartRe = /<references(?=[\s>/])/gi;
    let rm;
    while ((rm = refsStartRe.exec(wikitext)) !== null) {
        if (isIndexInRanges(rm.index, ignored)) continue;
        const openInfo = _findOpeningTagEnd(wikitext, rm.index + 11);
        if (!openInfo) continue;
        if (openInfo.isSelfClosing) {
            refsStartRe.lastIndex = openInfo.tagEnd;
            continue;
        }
        const closeRe = /<\/references\s*>/gi;
        closeRe.lastIndex = openInfo.tagEnd;
        let cm;
        let closeEnd = -1;
        while ((cm = closeRe.exec(wikitext)) !== null) {
            if (!isIndexInRanges(cm.index, ignored)) {
                closeEnd = cm.index + cm[0].length;
                break;
            }
        }
        if (closeEnd !== -1) {
            ldrRanges.push({ start: rm.index, end: closeEnd, kind: 'references' });
            refsStartRe.lastIndex = closeEnd;
        }
    }

    // 2. {{Reflist|...refs=...}} and Hindi / namespace aliases
    _REFLIST_START_RE.lastIndex = 0;
    let lm;
    while ((lm = _REFLIST_START_RE.exec(wikitext)) !== null) {
        const startPos = lm.index;
        if (isIndexInRanges(startPos, ignored)) continue;
        if (startPos > 0 && wikitext.charAt(startPos - 1) === '{') continue;

        let depth = 0;
        let cursor = startPos;
        let endPos = -1;
        let topLevelChars = '';

        while (cursor < wikitext.length - 1) {
            const ign = getRangeContaining(cursor, ignored);
            if (ign) {
                cursor = ign.end;
                continue;
            }
            const two = wikitext.substring(cursor, cursor + 2);
            if (two === OPEN_TPL) {
                depth++;
                cursor += 2;
            } else if (two === CLOSE_TPL) {
                depth--;
                cursor += 2;
                if (depth === 0) {
                    endPos = cursor;
                    break;
                }
            } else {
                if (depth === 1) {
                    topLevelChars += wikitext.charAt(cursor);
                }
                cursor++;
            }
        }

        if (endPos !== -1 && /\|\s*refs\s*=/i.test(topLevelChars)) {
            ldrRanges.push({ start: startPos, end: endPos, kind: 'reflist' });
        }
    }

    ldrRanges.sort(function (a, b) {
        return a.start - b.start;
    });

    // Deduplicate/merge if overlapping (e.g., <references> somehow inside {{Reflist}})
    const merged = [];
    for (let i = 0; i < ldrRanges.length; i++) {
        const cur = ldrRanges[i];
        if (merged.length === 0 || cur.start >= merged[merged.length - 1].end) {
            merged.push(cur);
        } else if (cur.end > merged[merged.length - 1].end) {
            merged[merged.length - 1].end = cur.end;
        }
    }

    return merged;
}

// === Module: src/core/urlAndIds.js ===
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

// === Module: src/core/similarity.js ===
const _SIM_CHAR_COUNTS = new Int32Array(65536);
const _SIM_TRIGRAM_BUCKETS = new Int32Array(4096);

function calculateSimilarityPct(a, b, minPctHint) {
    if (a === b) return 100;
    if (!a || !b) return 0;

    const strA = a.substring(0, 800);
    const strB = b.substring(0, 800);
    const lenA = strA.length;
    const lenB = strB.length;
    const maxLen = Math.max(lenA, lenB);

    if (maxLen === 0) return 100;

    const hint = (typeof minPctHint === 'number' && minPctHint > 0) ? minPctHint : 0;
    const lenDiff = Math.abs(lenA - lenB);
    if (hint > 0) {
        const upperBoundPct = Math.max(0, Math.round(((maxLen - lenDiff) / maxLen) * 100));
        if (upperBoundPct < hint) {
            return upperBoundPct;
        }

        // Exact O(n) 1-gram character multiset overlap bound: maxLen - overlap <= levenshtein(A, B)
        let overlap1 = 0;
        for (let i = 0; i < lenA; i++) {
            _SIM_CHAR_COUNTS[strA.charCodeAt(i)]++;
        }
        for (let i = 0; i < lenB; i++) {
            const code = strB.charCodeAt(i);
            if (_SIM_CHAR_COUNTS[code] > 0) {
                _SIM_CHAR_COUNTS[code]--;
                overlap1++;
            }
        }
        for (let i = 0; i < lenA; i++) {
            _SIM_CHAR_COUNTS[strA.charCodeAt(i)] = 0;
        }
        const minDist1 = maxLen - overlap1;
        const charUpperBoundPct = Math.max(0, Math.round(((maxLen - minDist1) / maxLen) * 100));
        if (charUpperBoundPct < hint) {
            return charUpperBoundPct;
        }

        // Exact O(n) 3-gram multiset overlap bound: each edit alters at most 3 trigrams
        if (lenA >= 3 && lenB >= 3) {
            let overlap3 = 0;
            for (let i = 0; i <= lenA - 3; i++) {
                const bIdx = ((strA.charCodeAt(i) * 131 + strA.charCodeAt(i + 1)) * 131 + strA.charCodeAt(i + 2)) & 4095;
                _SIM_TRIGRAM_BUCKETS[bIdx]++;
            }
            for (let i = 0; i <= lenB - 3; i++) {
                const bIdx = ((strB.charCodeAt(i) * 131 + strB.charCodeAt(i + 1)) * 131 + strB.charCodeAt(i + 2)) & 4095;
                if (_SIM_TRIGRAM_BUCKETS[bIdx] > 0) {
                    _SIM_TRIGRAM_BUCKETS[bIdx]--;
                    overlap3++;
                }
            }
            for (let i = 0; i <= lenA - 3; i++) {
                const bIdx = ((strA.charCodeAt(i) * 131 + strA.charCodeAt(i + 1)) * 131 + strA.charCodeAt(i + 2)) & 4095;
                _SIM_TRIGRAM_BUCKETS[bIdx] = 0;
            }
            const minDist3 = Math.ceil(Math.max(0, maxLen - 2 - overlap3) / 3);
            const triUpperBoundPct = Math.max(0, Math.round(((maxLen - minDist3) / maxLen) * 100));
            if (triUpperBoundPct < hint) {
                return triUpperBoundPct;
            }
        }
    }

    const shortStr = lenA <= lenB ? strA : strB;
    const longStr = lenA <= lenB ? strB : strA;
    const m = shortStr.length;
    const n = longStr.length;

    const maxAllowedDist = hint > 0
        ? Math.floor(maxLen * (1 - (hint - 0.5) / 100) + 1e-9)
        : n;
    const infCost = maxAllowedDist + 1;

    let prev = new Int32Array(m + 1);
    let curr = new Int32Array(m + 1);

    for (let j = 0; j <= m; j++) {
        prev[j] = j;
    }

    for (let i = 1; i <= n; i++) {
        const jStart = hint > 0 ? Math.max(1, i - maxAllowedDist) : 1;
        const jEnd = hint > 0 ? Math.min(m, i + maxAllowedDist) : m;

        if (jStart === 1) {
            curr[0] = i;
        } else {
            curr[jStart - 1] = infCost;
        }
        if (hint > 0 && jEnd === i + maxAllowedDist) {
            prev[jEnd] = infCost;
        }

        let rowMin = (jStart === 1) ? curr[0] : infCost;
        const chLong = longStr.charCodeAt(i - 1);

        for (let j = jStart; j <= jEnd; j++) {
            let cost;
            if (chLong === shortStr.charCodeAt(j - 1)) {
                cost = prev[j - 1];
            } else {
                const sub = prev[j - 1];
                const ins = curr[j - 1];
                const del = prev[j];
                cost = 1 + (sub < ins ? (sub < del ? sub : del) : (ins < del ? ins : del));
            }
            curr[j] = cost;
            if (cost < rowMin) {
                rowMin = cost;
            }
        }

        if (hint > 0 && rowMin > maxAllowedDist) {
            return Math.max(0, Math.round(((maxLen - rowMin) / maxLen) * 100));
        }

        const tmp = prev;
        prev = curr;
        curr = tmp;
    }

    const dist = prev[m];
    return Math.max(0, Math.round(((maxLen - dist) / maxLen) * 100));
}

function normalizeCitationTextForComparison(text) {
    const cleaned = String(text || '')
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/[\u0966-\u096F]/g, function (ch) {
            return String(ch.charCodeAt(0) - 0x0966);
        })
        .replace(/\s+/g, ' ')
        .trim();
    if (!cleaned) return '';
    return cleaned.toLowerCase();
}

function _tokenizeCitationWords(text) {
    const norm = normalizeCitationTextForComparison(text)
        .replace(/[{}[\]|=<>"'.,;:!?()\\/–—\-]+/g, ' ');
    if (!norm) return [];
    const parts = norm.split(/\s+/);
    const tokens = [];
    for (let i = 0; i < parts.length; i++) {
        const tok = parts[i];
        if (tok && tok.length >= 2) {
            tokens.push(tok);
        }
    }
    return tokens;
}

function calculateTokenSimilarityPct(a, b) {
    const normA = normalizeCitationTextForComparison(a);
    const normB = normalizeCitationTextForComparison(b);
    if (normA === normB) return 100;
    if (!normA || !normB) return 0;

    const tokA = _tokenizeCitationWords(normA);
    const tokB = _tokenizeCitationWords(normB);
    if (tokA.length === 0 || tokB.length === 0) {
        return calculateSimilarityPct(normA, normB);
    }

    const freqA = Object.create(null);
    for (let i = 0; i < tokA.length; i++) {
        freqA[tokA[i]] = (freqA[tokA[i]] || 0) + 1;
    }

    let matches = 0;
    for (let j = 0; j < tokB.length; j++) {
        const t = tokB[j];
        if (freqA[t] > 0) {
            freqA[t]--;
            matches++;
        }
    }

    return Math.round((2 * matches / (tokA.length + tokB.length)) * 100);
}

// === Module: src/core/differentiation.js ===
const _DIFF_PAGE_PARAMS = [
    'page', 'pages', 'at', 'loc', 'p', 'pp',
    'पृष्ठ', 'पृ', 'पृष्ठ संख्या', 'पृष्ठों', 'पेज', 'पेज़', 'पन्ना', 'पन्ने'
];
const _DIFF_CHAPTER_PARAMS = [
    'chapter', 'section', 'अध्याय', 'अनुभाग', 'entry', 'article',
    'part', 'अंश', 'भाग', 'खंड', 'खं', 'सर्ग', 'कांड', 'काण्ड', 'पर्व'
];
const _DIFF_VOLUME_ISSUE_PARAMS = [
    'volume', 'vol', 'issue', 'number', 'no', 'edition', 'संस्करण', 'अंक'
];
const _DIFF_SPECIAL_LOC_PARAMS = [
    'verse', 'verses', 'sheet', 'column', 'col', 'line', 'lines',
    'para', 'paragraph', 'श्लोक', 'अनुच्छेद', 'धारा', 'दोहा', 'चौपाई',
    'पद', 'सूक्त', 'मंत्र', 'तालिका', 'चित्र', 'परिशिष्ट', 'स्तंभ'
];
const _DIFF_QUOTE_PARAMS = ['quote', 'उद्धरण'];
const _DIFF_TIME_PARAMS = ['time', 'minutes', 'समय'];

const _NON_LOCATOR_TEMPLATE_PARAMS = new Set([
    'url', 'archive-url', 'archiveurl', 'title', 'trans-title', 'script-title',
    'website', 'work', 'publisher', 'newspaper', 'journal', 'magazine',
    'date', 'access-date', 'accessdate', 'archive-date', 'archivedate',
    'publication-date', 'year', 'author-link', 'editor-link', 'via',
    'isbn', 'issn', 'doi', 'pmid', 'pmc', 'jstor', 'bibcode', 'arxiv', 'oclc',
    'शीर्षक', 'यूआरएल', 'तिथि', 'दिनांक', 'वर्ष', 'लेखक', 'प्रकाशक',
    'वेबसाइट', 'पत्रिका', 'समाचारपत्र', 'संग्रह-यूआरएल', 'संग्रह-तिथि',
    'पहुँच-तिथि', 'भाषा', 'आईएसबीएन', 'डीओआई', 'आईएसएसएन'
]);

const _DEVANAGARI_DIGITS_RE = /[\u0966-\u096F]/g;

function _toAsciiDigits(text) {
    return String(text || '').replace(_DEVANAGARI_DIGITS_RE, function (ch) {
        return String(ch.charCodeAt(0) - 0x0966);
    });
}

function _stripCommentsAndUrlNoise(text) {
    return String(text || '')
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/(?:https?:)?\/\/[^\s|<>"'\[\]{}]+/gi, ' ')
        .replace(/\b10\.\d{4,9}\/[^\s|<>"'\[\]{}]+/gi, ' ')
        .replace(/\b(?:isbn|issn)(?:-1[03])?\s*[:.\u0970]?\s*(?:97[89][\s–-]?)?(?:\d[\s–-]?){7,13}[\dXx]\b/gi, ' ');
}

// Strip non-locator template parameter values (titles, dates, URLs) so prose range checks ignore "1947-50" inside |title=
function _stripNonLocatorTemplateParamValues(wikitext) {
    const s = String(wikitext || '');
    if (s.indexOf('{{') === -1) return s;

    const out = [];
    let tplDepth = 0;
    let linkDepth = 0;
    let inComment = false;
    let activeParam = null;
    let copyFrom = 0;

    for (let i = 0; i < s.length; ) {
        if (inComment) {
            if (s.startsWith('-->', i)) {
                inComment = false;
                i += 3;
            } else {
                i++;
            }
            continue;
        }
        if (s.startsWith('<!--', i)) {
            inComment = true;
            i += 4;
            continue;
        }
        if (s.startsWith('{{', i)) {
            tplDepth++;
            i += 2;
            continue;
        }
        if (s.startsWith('}}', i)) {
            if (activeParam && tplDepth - 1 < activeParam.paramPipeDepth) {
                if (!activeParam.readingName && _NON_LOCATOR_TEMPLATE_PARAMS.has(activeParam.paramName)) {
                    out.push(s.slice(copyFrom, activeParam.valStart));
                    out.push(' ');
                    copyFrom = i;
                }
                activeParam = null;
            }
            if (tplDepth > 0) tplDepth--;
            i += 2;
            continue;
        }
        if (s.startsWith('[[', i)) {
            linkDepth++;
            i += 2;
            continue;
        }
        if (s.startsWith(']]', i)) {
            if (linkDepth > 0) linkDepth--;
            i += 2;
            continue;
        }
        const ch = s.charAt(i);
        if (ch === '|' && tplDepth > 0 && linkDepth === 0) {
            if (activeParam && tplDepth <= activeParam.paramPipeDepth) {
                if (!activeParam.readingName && _NON_LOCATOR_TEMPLATE_PARAMS.has(activeParam.paramName)) {
                    out.push(s.slice(copyFrom, activeParam.valStart));
                    out.push(' ');
                    copyFrom = i;
                }
                activeParam = null;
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

    if (activeParam && !activeParam.readingName && _NON_LOCATOR_TEMPLATE_PARAMS.has(activeParam.paramName)) {
        out.push(s.slice(copyFrom, activeParam.valStart));
        out.push(' ');
    } else {
        out.push(s.slice(copyFrom));
    }

    return out.join('');
}

const _PAGE_PREFIX_KW =
    '(?:' +
        'pp[.\u0970]?|PP[.\u0970]?|Pp[.\u0970]?|' +
        'pgs?\\.?|pages?(?:\\s+no\\.?)?|p\\.?\\s*no\\.?|' +
        'p\\.(?=\\s*[:\\-]?\\s*[0-9\\u0966-\\u096F]|\\s+[A-Za-z][0-9\\u0966-\\u096F]|\\s+(?:[ivx]{1,6}|[ivxlcdm]{2,7})(?=$|[\\s,;–—\\-/।)\\]]|\\s+(?:से|to|तक)))|' +
        'p(?=\\s+[0-9\\u0966-\\u096F])|' +
        'P\\.(?=\\s*[:\\-]?\\s*[0-9\\u0966-\\u096F])|' +
        'पृष्ठ(?:ों)?|' +
        'पृष्ठ\\s*(?:सं[.\u0970]?|संख्या|क्र[.\u0970]?|क्रमांक)?[.\u0970]?|' +
        'पृ[.\u0970]?(?:\\s*(?:सं[.\u0970]?|संख्या|क्र[.\u0970]?|क्रमांक)[.\u0970]?)?|' +
        'पे(?:ज़|ज)\\s*(?:सं[.\u0970]?|संख्या|नं[.\u0970]?|नंबर)?[.\u0970]?|' +
        'पन्नों|पन्ने|पन्ना' +
    ')';

const _PAGE_NUM_TOKEN =
    '(?:' +
        '[A-Za-z]?[0-9\\u0966-\\u096F]+[A-Za-z\\u0900-\\u097F]?|' +
        '(?:[ivx]{1,6}|[ivxlcdm]{2,7})(?=$|[\\s,;–—\\-/।)\\]]|\\s+(?:से|to|तक))' +
    ')';

const _PAGE_RANGE_SEP = '(?:[\\s,–—\\-/]+|\\s+(?:से\\s+लेकर|से|to|तथा|और|एवं|and)\\s+)';

const _PAGE_PREFIX_RE = new RegExp(
    '(?<![A-Za-z0-9\\u0900-\\u097F&.])' +
    _PAGE_PREFIX_KW +
    '(?:\\s*[:\\-]\\s*|\\s*)' +
    _PAGE_NUM_TOKEN +
    '(?:' + _PAGE_RANGE_SEP + _PAGE_NUM_TOKEN + ')*' +
    '(?:\\s+तक)?',
    'g'
);

const _PAGE_SUFFIX_RE = new RegExp(
    '(?<![A-Za-z0-9\\u0900-\\u097F.\\-])' +
    '[0-9\\u0966-\\u096F]+' +
    '(?:' + _PAGE_RANGE_SEP + '[0-9\\u0966-\\u096F]+)*' +
    '(?:वें|वाँ|वां|th|st|nd|rd)?' +
    '\\s*(?:पृष्ठ(?:ों)?|पृ[.\u0970]?|पे(?:ज़|ज)|पन्नों|पन्ने|पन्ना|pages?)' +
    '(?=$|[\\s.,;:\'"()\\[\\]।])' +
    '(?:\\s+तक)?',
    'g'
);

const _UNLABELED_HINDI_RANGE_RE =
    /(?<![A-Za-z0-9\u0900-\u097F.\-])([0-9\u0966-\u096F]{1,4})\s+(?:से\s+लेकर|से)\s+([0-9\u0966-\u096F]{1,4})(\s+तक)?(?=$|[\s.,;:'"()\[\]।])/g;

const _TRAILING_DASH_RANGE_RE =
    /(?:^|[,;(।\s])([0-9\u0966-\u096F]{1,4})\s*[–—\-]\s*([0-9\u0966-\u096F]{1,4})(\s+तक)?(?=\s*[)\].,;।\s]*$)/g;

const _STRUCTURAL_LOCATOR_RE = new RegExp(
    '(?<![A-Za-z0-9\\u0900-\\u097F&.])(' +
        'भाग|खंड|खं[.\u0970]?|अध्याय|अनुभाग|अंक|सर्ग|कांड|काण्ड|पर्व|श्लोक|दोहा|चौपाई|पद|सूत्र|मंत्र|अनुच्छेद|धारा|तालिका|चित्र|परिशिष्ट|स्तंभ|संस्करण|' +
        'volumes?|vol\\.?|issues?|chapters?|chap\\.?|ch\\.?|sections?|sec\\.?|articles?|art\\.?|paragraphs?|para\\.?|figures?|fig\\.?|tables?|col\\.?|verses?|parts?|pt\\.?|editions?|ed\\.' +
    ')(?:\\s*[:\\-]\\s*|\\s+)' +
    '([0-9\\u0966-\\u096F]+(?:[A-Za-z\\u0900-\\u097F]?)(?:(?:' + _PAGE_RANGE_SEP + ')[0-9\\u0966-\\u096F]+)*|(?:[ivx]{1,6}|[ivxlcdm]{2,7})(?=$|[\\s,;–—\\-/।)\\]]|\\s+(?:से|to|तक)))',
    'gi'
);

function _isLikelyYearPair(aStr, bStr) {
    const a = parseInt(_toAsciiDigits(aStr), 10);
    const b = parseInt(_toAsciiDigits(bStr), 10);
    return a >= 1800 && a <= 2099 && b >= 1800 && b <= 2099 && _toAsciiDigits(aStr).length === 4 && _toAsciiDigits(bStr).length === 4;
}

function _canonicalizePageExpr(expr) {
    let s = _toAsciiDigits(expr).toLowerCase();
    // Strip page keywords (prefix & suffix) and ordinal markers to canonicalize ranges cleanly
    s = s.replace(
        /\b(?:pp|pgs?|pages?|p\s*no|page\s*no|p)\b[.\u0970]?/gi,
        ' '
    );
    s = s.replace(
        /(?:^|[\s,(])(?:पृष्ठ(?:ों)?|पृ|पे(?:ज़|ज)|पन्नों|पन्ने|पन्ना|संख्या|सं|क्रमांक|क्र|नं|नंबर)[.\u0970]?(?=$|[\s:.,;\u0970)\-0-9])/g,
        ' '
    );
    s = s.replace(/(\d)(?:वें|वाँ|वां|th|st|nd|rd)(?=$|[\s.,;:'"()\[\]।])/gi, '$1');
    s = s.replace(/[:\u0970]+/g, ' ');
    s = s.replace(/(^|[^\d])\./g, '$1 ');
    s = s.replace(/\.(?!\d)/g, ' ');
    s = s.replace(/\s+(?:से\s+लेकर|से|to|तथा|और|एवं|and)\s+/gi, '-');
    s = s.replace(/\s*[–—\-]\s*/g, '-');
    s = s.replace(/\s+तक(?=$|[\s.,;:'"()\[\]।])/g, '');
    s = s.replace(/\s*,\s*/g, ',');
    s = s.replace(/\s+/g, ' ').trim();
    return s;
}

function _formatPageForRpDisplay(rawExpr) {
    const raw = String(rawExpr || '').trim();
    if (!raw) return '';
    const keepDevanagari = /[\u0966-\u096F]/.test(raw) && !/[0-9]/.test(raw);
    let s = keepDevanagari ? raw : _toAsciiDigits(raw);
    s = s.replace(
        /\b(?:pp|pgs?|pages?|p\s*no|page\s*no|p)\b[.\u0970]?/gi,
        ' '
    );
    s = s.replace(
        /(?:^|[\s,(])(?:पृष्ठ(?:ों)?|पृ|पे(?:ज़|ज)|पन्नों|पन्ने|पन्ना|संख्या|सं|क्रमांक|क्र|नं|नंबर)[.\u0970]?(?=$|[\s:.,;\u0970)\-0-9\u0966-\u096F])/g,
        ' '
    );
    s = s.replace(/(\d|[\u0966-\u096F])(?:वें|वाँ|वां|th|st|nd|rd)(?=$|[\s.,;:'"()\[\]।])/gi, '$1');
    s = s.replace(/[:\u0970]+/g, ' ');
    s = s.replace(/(^|[^\d\u0966-\u096F])\./g, '$1 ');
    s = s.replace(/\.(?![\d\u0966-\u096F])/g, ' ');
    s = s.replace(/\s+(?:से\s+लेकर|से|to|तथा|और|एवं|and)\s+/gi, '–');
    s = s.replace(/\s*[–—\-]\s*/g, '–');
    s = s.replace(/\s+तक(?=$|[\s.,;:'"()\[\]।])/g, '');
    s = s.replace(/\s*,\s*/g, ', ');
    s = s.replace(/\s+/g, ' ').trim();
    return s;
}

function _overlapsAnySpan(start, end, spans) {
    for (let i = 0; i < spans.length; i++) {
        if (start < spans[i].end && end > spans[i].start) {
            return true;
        }
    }
    return false;
}

function _scanPageMentionsWithSpans(text) {
    const matches = [];
    if (!text || typeof text !== 'string') return matches;

    const cleaned = _stripCommentsAndUrlNoise(text);

    _PAGE_PREFIX_RE.lastIndex = 0;
    let m;
    while ((m = _PAGE_PREFIX_RE.exec(cleaned)) !== null) {
        const val = m[0].replace(/[\s,–—\-]+$/, '').trim();
        if (val) {
            matches.push({ start: m.index, end: m.index + m[0].length, raw: val });
        }
    }

    _PAGE_SUFFIX_RE.lastIndex = 0;
    while ((m = _PAGE_SUFFIX_RE.exec(cleaned)) !== null) {
        if (_overlapsAnySpan(m.index, m.index + m[0].length, matches)) {
            continue;
        }
        const val = m[0].replace(/[\s,–—\-]+$/, '').trim();
        if (val) {
            matches.push({ start: m.index, end: m.index + m[0].length, raw: val });
        }
    }

    matches.sort(function (a, b) {
        return a.start - b.start;
    });
    return matches;
}

function _extractUnlabeledRangeMentions(text, excludeSpans) {
    const ranges = [];
    if (!text || typeof text !== 'string') return ranges;

    const stripped = _stripCommentsAndUrlNoise(_stripNonLocatorTemplateParamValues(text));
    const spans = Array.isArray(excludeSpans) ? excludeSpans : [];

    _UNLABELED_HINDI_RANGE_RE.lastIndex = 0;
    let m;
    while ((m = _UNLABELED_HINDI_RANGE_RE.exec(stripped)) !== null) {
        const endPos = m.index + m[0].length;
        if (_overlapsAnySpan(m.index, endPos, spans)) continue;
        if (!m[3] && _isLikelyYearPair(m[1], m[2])) continue;
        ranges.push(_toAsciiDigits(m[1]) + '-' + _toAsciiDigits(m[2]));
    }

    _TRAILING_DASH_RANGE_RE.lastIndex = 0;
    while ((m = _TRAILING_DASH_RANGE_RE.exec(stripped)) !== null) {
        const endPos = m.index + m[0].length;
        if (_overlapsAnySpan(m.index, endPos, spans)) continue;
        if (!m[3] && _isLikelyYearPair(m[1], m[2])) continue;
        const norm = _toAsciiDigits(m[1]) + '-' + _toAsciiDigits(m[2]);
        if (ranges.indexOf(norm) === -1) {
            ranges.push(norm);
        }
    }

    return ranges;
}

function _extractStructuralLocators(text) {
    const found = [];
    if (!text || typeof text !== 'string') return found;

    const stripped = _stripCommentsAndUrlNoise(_stripNonLocatorTemplateParamValues(text));
    _STRUCTURAL_LOCATOR_RE.lastIndex = 0;
    let m;
    while ((m = _STRUCTURAL_LOCATOR_RE.exec(stripped)) !== null) {
        const kw = m[1].replace(/[.\u0970]+$/, '').toLowerCase();
        const val = _canonicalizePageExpr(m[2]);
        if (kw && val) {
            found.push(kw + ':' + val);
        }
    }
    return found;
}

function extractBalancedParamValue(wikitext, paramNames) {
    const results = [];
    if (!wikitext || typeof wikitext !== 'string' || !Array.isArray(paramNames) || paramNames.length === 0) {
        return results;
    }

    const targetSet = new Set();
    for (let p = 0; p < paramNames.length; p++) {
        targetSet.add(String(paramNames[p]).trim().toLowerCase());
    }

    let inComment = false;
    let inNowiki = false;
    let tplDepth = 0;
    let linkDepth = 0;
    let activeParam = null;
    const len = wikitext.length;
    let i = 0;

    function flushActiveParam(endIdx) {
        if (activeParam && !activeParam.readingName && targetSet.has(activeParam.paramName)) {
            const val = wikitext.slice(activeParam.valStart, endIdx).trim();
            if (val) {
                results.push(val);
            }
        }
        activeParam = null;
    }

    while (i < len) {
        if (inComment) {
            if (wikitext.startsWith('-->', i)) {
                inComment = false;
                i += 3;
            } else {
                i++;
            }
            continue;
        }

        if (inNowiki) {
            if (wikitext.charAt(i) === '<') {
                const nwClose = /^<\/nowiki\s*>/i.exec(wikitext.slice(i, i + 32));
                if (nwClose) {
                    inNowiki = false;
                    i += nwClose[0].length;
                    continue;
                }
            }
            i++;
            continue;
        }

        if (wikitext.startsWith('<!--', i)) {
            inComment = true;
            i += 4;
            continue;
        }

        if (wikitext.charAt(i) === '<' && /^<nowiki(?=[\s>/])/i.test(wikitext.slice(i, i + 10))) {
            let q = '';
            let lastNonWs = '';
            let k = i + 7;
            let foundGt = -1;
            while (k < len) {
                const c = wikitext.charAt(k);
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

        if (wikitext.startsWith('{{', i)) {
            tplDepth++;
            i += 2;
            continue;
        }

        if (wikitext.startsWith('}}', i)) {
            if (activeParam && tplDepth - 1 < activeParam.paramPipeDepth) {
                flushActiveParam(i);
            }
            if (tplDepth > 0) tplDepth--;
            i += 2;
            continue;
        }

        if (wikitext.startsWith('[[', i)) {
            linkDepth++;
            i += 2;
            continue;
        }

        if (wikitext.startsWith(']]', i)) {
            if (linkDepth > 0) linkDepth--;
            i += 2;
            continue;
        }

        const ch = wikitext.charAt(i);
        if (ch === '|' && tplDepth > 0 && linkDepth === 0) {
            if (activeParam && tplDepth <= activeParam.paramPipeDepth) {
                flushActiveParam(i);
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
        flushActiveParam(len);
    }

    return results;
}

function extractPageMentionsUnicode(text) {
    const spans = _scanPageMentionsWithSpans(text);
    return spans.map(function (s) {
        return s.raw;
    });
}

function extractDiffBreakdown(refContent) {
    if (!refContent || typeof refContent !== 'string') {
        return {
            fullDiffKey: '',
            nonPageDiffKey: '',
            pageRangeText: '',
            hasNestedPageMarkup: false
        };
    }

    const allDiffs = [];
    const nonPageDiffs = [];
    let hasNestedPageMarkup = false;
    let firstCanonicalPage = '';
    let firstRawPage = '';

    const pageVals = extractBalancedParamValue(refContent, _DIFF_PAGE_PARAMS);
    if (pageVals.length > 0) {
        const canonPageVals = pageVals.map(function (v) {
            // Preserve nested template, wikilink, quotes, HTML, or external URL link markup verbatim while normalizing plain numeric ranges
            if (/[<>{}\[\]|="']|(?:https?:)?\/\//i.test(v)) {
                hasNestedPageMarkup = true;
                return v.replace(/\s+/g, ' ').trim().toLowerCase();
            }
            return _canonicalizePageExpr(v);
        });
        if (!hasNestedPageMarkup && canonPageVals[0]) {
            firstCanonicalPage = canonPageVals[0];
            firstRawPage = pageVals.join(', ');
        }
        allDiffs.push('page:' + canonPageVals.join(','));
    }

    const chapVals = extractBalancedParamValue(refContent, _DIFF_CHAPTER_PARAMS);
    if (chapVals.length > 0) {
        const entry = 'chapter:' + chapVals.join(',').replace(/\s+/g, ' ').trim().toLowerCase();
        allDiffs.push(entry);
        nonPageDiffs.push(entry);
    }

    const volVals = extractBalancedParamValue(refContent, _DIFF_VOLUME_ISSUE_PARAMS);
    if (volVals.length > 0) {
        const entry = 'vol:' + volVals.join(',').replace(/\s+/g, ' ').trim().toLowerCase();
        allDiffs.push(entry);
        nonPageDiffs.push(entry);
    }

    const specLocVals = extractBalancedParamValue(refContent, _DIFF_SPECIAL_LOC_PARAMS);
    if (specLocVals.length > 0) {
        const entry = 'loc:' + specLocVals.join(',').replace(/\s+/g, ' ').trim().toLowerCase();
        allDiffs.push(entry);
        nonPageDiffs.push(entry);
    }

    const quoteVals = extractBalancedParamValue(refContent, _DIFF_QUOTE_PARAMS);
    if (quoteVals.length > 0) {
        const entry = 'quote:' + quoteVals.join(',').replace(/\s+/g, ' ').trim().toLowerCase();
        allDiffs.push(entry);
        nonPageDiffs.push(entry);
    }

    const timeVals = extractBalancedParamValue(refContent, _DIFF_TIME_PARAMS);
    if (timeVals.length > 0) {
        const entry = 'time:' + timeVals.join(',').replace(/\s+/g, ' ').trim().toLowerCase();
        allDiffs.push(entry);
        nonPageDiffs.push(entry);
    }

    const uncommentedRef = refContent.replace(/<!--[\s\S]*?-->/g, ' ');
    const proseInput = _stripNonLocatorTemplateParamValues(uncommentedRef);

    // Protect volume/part/edition tokens embedded inside |title= or |series= (e.g. 'Vol. 7' vs 'Vol. 8')
    if (/(?:volumes?|vol\.?|parts?|pt\.?|books?|tome|editions?|ed\.?|खंड|खं|भाग|अंक|संस्करण)/i.test(uncommentedRef)) {
        const titleSeriesVals = extractBalancedParamValue(uncommentedRef, ['title', 'trans-title', 'series', 'शीर्षक']);
        if (titleSeriesVals.length > 0) {
            const titleVols = [];
            const tVolRe = /(?:^|[\s(,;\[])((?:volumes?|vol\.?|parts?|pt\.?|books?|tome|editions?|ed\.?|खंड|खं[.\u0970]?|भाग|अंक|संस्करण)\s*[:.\-\s]*(?:[0-9\u0966-\u096F]+|[ivxlcdm]{1,6}))(?=$|[\s).,;\]])/gi;
            const joinedTitles = titleSeriesVals.join(' ');
            let tvm;
            while ((tvm = tVolRe.exec(joinedTitles)) !== null) {
                const normTv = _toAsciiDigits(tvm[1]).toLowerCase().replace(/[:.\u0970]+/g, ' ').replace(/\s+/g, ' ').trim();
                if (normTv && titleVols.indexOf(normTv) === -1) {
                    titleVols.push(normTv);
                }
            }
            if (titleVols.length > 0) {
                const tvEntry = 'titlevol:' + titleVols.join(',');
                allDiffs.push(tvEntry);
                nonPageDiffs.push(tvEntry);
            }
        }
    }

    // Extract page-pinning locators inside primary scan URLs (Google Books &pg=, Archive.org /page/, HathiTrust seq=, PDF #page=)
    if (/books\.google\.|archive\.org\/details\/|babel\.hathitrust\.org\/|\.pdf#/i.test(uncommentedRef)) {
        const urlPinSource = uncommentedRef
            .replace(/\{\{\s*(?:(?:template|साँचा|सांचा)\s*:\s*)?webarchive\b[^}]*\}\}/gi, ' ')
            .replace(/\|\s*archive-?url\s*=\s*[^|}\]]*/gi, ' ');
        const urlPages = [];
        let um;
        const gbPageRe = /https?:\/\/(?:www\.)?books\.google\.[^\s|}\]<>"]*[?&](?:pg|lpg)=([a-z]{0,3}\d+)/gi;
        while ((um = gbPageRe.exec(urlPinSource)) !== null) {
            const tok = 'gb:' + um[1].toLowerCase();
            if (urlPages.indexOf(tok) === -1) urlPages.push(tok);
        }
        const iaPageRe = /https?:\/\/(?:www\.)?archive\.org\/details\/[^/\s|}\]<>"]+\/page\/([a-z]?\d+)/gi;
        while ((um = iaPageRe.exec(urlPinSource)) !== null) {
            const tok = 'ia:' + um[1].toLowerCase();
            if (urlPages.indexOf(tok) === -1) urlPages.push(tok);
        }
        const htPageRe = /https?:\/\/babel\.hathitrust\.org\/[^\s|}\]<>"]*[?&;]seq=(\d+)/gi;
        while ((um = htPageRe.exec(urlPinSource)) !== null) {
            const tok = 'ht:' + um[1];
            if (urlPages.indexOf(tok) === -1) urlPages.push(tok);
        }
        const pdfPageRe = /\.pdf#(?:page|p)=(\d+)/gi;
        while ((um = pdfPageRe.exec(urlPinSource)) !== null) {
            const tok = 'pdf:' + um[1];
            if (urlPages.indexOf(tok) === -1) urlPages.push(tok);
        }
        if (urlPages.length > 0) {
            const upEntry = 'urlpage:' + urlPages.join(',');
            allDiffs.push(upEntry);
            nonPageDiffs.push(upEntry);
        }
    }

    // Protect verbatim prose quotes outside templates (e.g. 'उद्धरण: "..."') inside nonPageDiffKey
    const outsideTemplateProse = _stripTopLevelTemplates(uncommentedRef);
    const proseQuoted = _extractQuotedSegments(outsideTemplateProse);
    if (proseQuoted) {
        nonPageDiffs.push('prosequote:' + proseQuoted);
    }

    const pageSpans = _scanPageMentionsWithSpans(proseInput);
    const unlabeledRanges = _extractUnlabeledRangeMentions(uncommentedRef, pageSpans);
    const canonPlainPages = [];

    for (let i = 0; i < pageSpans.length; i++) {
        const c = _canonicalizePageExpr(pageSpans[i].raw);
        if (c && canonPlainPages.indexOf(c) === -1) {
            canonPlainPages.push(c);
        }
    }
    for (let i = 0; i < unlabeledRanges.length; i++) {
        if (canonPlainPages.indexOf(unlabeledRanges[i]) === -1) {
            canonPlainPages.push(unlabeledRanges[i]);
        }
    }

    if (canonPlainPages.length > 0) {
        allDiffs.push('plainpage:' + canonPlainPages.join(','));
        if (!firstCanonicalPage && !hasNestedPageMarkup) {
            firstCanonicalPage = canonPlainPages.join(', ');
            if (pageSpans.length > 0) {
                firstRawPage = pageSpans.map(function (sp) { return sp.raw; }).join(', ');
            } else {
                firstRawPage = unlabeledRanges.join(', ');
            }
        }
    }

    const structLocs = _extractStructuralLocators(uncommentedRef);
    if (structLocs.length > 0) {
        const entry = 'struct:' + structLocs.join(',');
        allDiffs.push(entry);
        nonPageDiffs.push(entry);
    }

    const lowerRef = uncommentedRef.toLowerCase();
    let hasVideoHost = false;
    for (let v = 0; v < VIDEO_HOSTS.length; v++) {
        if (lowerRef.indexOf(VIDEO_HOSTS[v]) !== -1) {
            hasVideoHost = true;
            break;
        }
    }
    if (hasVideoHost) {
        const vidTime = uncommentedRef.match(/\b\d{1,2}:\d{2}(?:[–\-]\d{1,2}:\d{2})?\b/g);
        if (vidTime) {
            const entry = 'vidtime:' + vidTime.join(',');
            allDiffs.push(entry);
            nonPageDiffs.push(entry);
        }
    }

    const pageRangeText = (!hasNestedPageMarkup && (firstRawPage || firstCanonicalPage))
        ? _formatPageForRpDisplay(firstRawPage || firstCanonicalPage)
        : '';

    return {
        fullDiffKey: allDiffs.join('||'),
        nonPageDiffKey: nonPageDiffs.join('||'),
        pageRangeText: pageRangeText,
        hasNestedPageMarkup: hasNestedPageMarkup
    };
}

function extractDifferentiatingParams(refContent) {
    return extractDiffBreakdown(refContent).fullDiffKey;
}

function _stripTopLevelTemplates(text) {
    const s = String(text || '');
    if (!s || s.indexOf('{{') === -1) return s;
    const out = [];
    let depth = 0;
    let copyFrom = 0;
    for (let i = 0; i < s.length; ) {
        if (s.startsWith('{{', i)) {
            if (depth === 0) out.push(s.slice(copyFrom, i));
            depth++;
            i += 2;
        } else if (s.startsWith('}}', i)) {
            if (depth > 0) {
                depth--;
                if (depth === 0) copyFrom = i + 2;
            }
            i += 2;
        } else {
            i++;
        }
    }
    if (depth === 0 && copyFrom < s.length) out.push(s.slice(copyFrom));
    return out.join(' ');
}

const _RP_STRIP_PAGE_PARAM_SET = new Set([
    'page', 'pages', 'at', 'loc', 'p', 'pp',
    'पृष्ठ', 'पृ', 'पृष्ठ संख्या', 'पृष्ठों', 'पेज', 'पेज़', 'पन्ना', 'पन्ने', 'स्थान'
]);

function stripPageLocatorsForRp(refContent) {
    if (!refContent || typeof refContent !== 'string') return '';

    // 1. Remove top-level page template parameters cleanly
    const out = [];
    let tplDepth = 0;
    let linkDepth = 0;
    let inComment = false;
    let activeParam = null;
    let copyFrom = 0;
    const len = refContent.length;

    for (let i = 0; i < len; ) {
        if (inComment) {
            if (refContent.startsWith('-->', i)) {
                inComment = false;
                i += 3;
            } else {
                i++;
            }
            continue;
        }
        if (refContent.startsWith('<!--', i)) {
            inComment = true;
            i += 4;
            continue;
        }
        if (refContent.startsWith('{{', i)) {
            tplDepth++;
            i += 2;
            continue;
        }
        if (refContent.startsWith('}}', i)) {
            if (activeParam && tplDepth - 1 < activeParam.paramPipeDepth) {
                if (!activeParam.readingName && _RP_STRIP_PAGE_PARAM_SET.has(activeParam.paramName)) {
                    out.push(refContent.slice(copyFrom, activeParam.pipeStart));
                    copyFrom = i;
                }
                activeParam = null;
            }
            if (tplDepth > 0) tplDepth--;
            i += 2;
            continue;
        }
        if (refContent.startsWith('[[', i)) {
            linkDepth++;
            i += 2;
            continue;
        }
        if (refContent.startsWith(']]', i)) {
            if (linkDepth > 0) linkDepth--;
            i += 2;
            continue;
        }
        const ch = refContent.charAt(i);
        if (ch === '|' && tplDepth > 0 && linkDepth === 0) {
            if (activeParam && tplDepth <= activeParam.paramPipeDepth) {
                if (!activeParam.readingName && _RP_STRIP_PAGE_PARAM_SET.has(activeParam.paramName)) {
                    out.push(refContent.slice(copyFrom, activeParam.pipeStart));
                    copyFrom = i;
                }
                activeParam = null;
            }
            if (!activeParam) {
                activeParam = {
                    paramPipeDepth: tplDepth,
                    pipeStart: i,
                    readingName: true,
                    nameBuf: '',
                    paramName: ''
                };
            }
            i++;
            continue;
        }
        if (ch === '=' && activeParam && activeParam.readingName && tplDepth === activeParam.paramPipeDepth && linkDepth === 0) {
            activeParam.paramName = activeParam.nameBuf.trim().toLowerCase();
            activeParam.readingName = false;
            i++;
            continue;
        }
        if (activeParam && activeParam.readingName && tplDepth === activeParam.paramPipeDepth && linkDepth === 0) {
            activeParam.nameBuf += ch;
        }
        i++;
    }
    out.push(refContent.slice(copyFrom));
    let res = out.join('').trim();

    // 2. Strip trailing prose page mentions outside templates/links/URLs
    const trailingProsePatterns = [
        new RegExp('[,;:\\s]*' + _PAGE_PREFIX_KW + '(?:\\s*[:\\-]\\s*|\\s*)' + _PAGE_NUM_TOKEN + '(?:' + _PAGE_RANGE_SEP + _PAGE_NUM_TOKEN + ')*(?:\\s+तक)?[\\s.,;।]*$', 'g'),
        new RegExp('[,;:\\s]*[0-9\\u0966-\\u096F]+(?:' + _PAGE_RANGE_SEP + '[0-9\\u0966-\\u096F]+)*(?:वें|वाँ|वां|th|st|nd|rd)?\\s*(?:पृष्ठ(?:ों)?|पृ[.\\u0970]?|पे(?:ज़|ज)|पन्नों|पन्ने|पन्ना|pages?)(?:\\s+तक)?[\\s.,;।]*$', 'g'),
        /[,;:\s]*([0-9\u0966-\u096F]{1,4})\s+(?:से\s+लेकर|से)\s+([0-9\u0966-\u096F]{1,4})(?:\s+तक)?[\s.,;।]*$/g,
        /[,;:\s]*\(([0-9\u0966-\u096F]{1,4})\s*[–—\-]\s*([0-9\u0966-\u096F]{1,4})(?:\s+तक)?\)[\s.,;।]*$/g,
        /(?:[,;]\s*|\s+)([0-9\u0966-\u096F]{1,4})\s*[–—\-]\s*([0-9\u0966-\u096F]{1,4})(?:\s+तक)?[\s.,;।]*$/g
    ];

    let changed = true;
    while (changed) {
        changed = false;
        for (let p = 0; p < trailingProsePatterns.length; p++) {
            const re = trailingProsePatterns[p];
            re.lastIndex = 0;
            const m = re.exec(res);
            if (m) {
                // Only strip if match starts outside {{...}} and [[...]] and is not a year pair in unlabeled regexes
                const prefix = res.slice(0, m.index);
                const openTpl = (prefix.match(/\{\{/g) || []).length - (prefix.match(/\}\}/g) || []).length;
                const openLink = (prefix.match(/\[\[/g) || []).length - (prefix.match(/\]\]/g) || []).length;
                if (openTpl <= 0 && openLink <= 0) {
                    if (p >= 2 && m[1] && m[2] && _isLikelyYearPair(m[1], m[2]) && m[0].indexOf('तक') === -1) {
                        continue;
                    }
                    res = prefix.replace(/[,;:\s]+$/, '').trim();
                    changed = true;
                    break;
                }
            }
        }
    }

    // 3. Also strip mid-prose labeled page mentions strictly outside templates, wikilinks, comments, and URLs
    const midPrefixRe = new RegExp(
        '[,;:\\s]*' + _PAGE_PREFIX_KW + '(?:\\s*[:\\-]\\s*|\\s*)' + _PAGE_NUM_TOKEN + '(?:' + _PAGE_RANGE_SEP + _PAGE_NUM_TOKEN + ')*(?:\\s+तक)?(?=$|[\\s.,;।)\\]])',
        'g'
    );
    const midSuffixRe = new RegExp(
        '[,;:\\s]*[0-9\\u0966-\\u096F]+(?:' + _PAGE_RANGE_SEP + '[0-9\\u0966-\\u096F]+)*(?:वें|वाँ|वां|th|st|nd|rd)?\\s*(?:पृष्ठ(?:ों)?|पृ[.\\u0970]?|पे(?:ज़|ज)|पन्नों|पन्ने|पन्ना|pages?)(?:\\s+तक)?(?=$|[\\s.,;।)\\]])',
        'g'
    );

    const rebuilt = [];
    let segTplDepth = 0;
    let segLinkDepth = 0;
    let segInComment = false;
    let segStart = 0;

    function cleanPlainSeg(segText) {
        if (!segText) return '';
        // Preserve URL spans intact inside plain prose segments
        const urlRe = /(?:https?:)?\/\/[^\s|<>"'\[\]{}]+/gi;
        const parts = [];
        let lastU = 0;
        let um;
        while ((um = urlRe.exec(segText)) !== null) {
            parts.push(segText.slice(lastU, um.index).replace(midPrefixRe, '').replace(midSuffixRe, ''));
            parts.push(um[0]);
            lastU = um.index + um[0].length;
        }
        parts.push(segText.slice(lastU).replace(midPrefixRe, '').replace(midSuffixRe, ''));
        const nextText = parts.join('');
        if (nextText === segText) return segText;
        return nextText.replace(/\s*,\s*(?=[,;।])/g, '');
    }

    for (let idx = 0; idx < res.length; ) {
        if (segInComment) {
            if (res.startsWith('-->', idx)) {
                segInComment = false;
                idx += 3;
                rebuilt.push(res.slice(segStart, idx));
                segStart = idx;
            } else {
                idx++;
            }
            continue;
        }
        if (res.startsWith('<!--', idx)) {
            if (segTplDepth === 0 && segLinkDepth === 0) {
                rebuilt.push(cleanPlainSeg(res.slice(segStart, idx)));
                segStart = idx;
            }
            segInComment = true;
            idx += 4;
            continue;
        }
        if (res.startsWith('{{', idx)) {
            if (segTplDepth === 0 && segLinkDepth === 0) {
                rebuilt.push(cleanPlainSeg(res.slice(segStart, idx)));
                segStart = idx;
            }
            segTplDepth++;
            idx += 2;
            continue;
        }
        if (res.startsWith('}}', idx)) {
            if (segTplDepth > 0) segTplDepth--;
            idx += 2;
            if (segTplDepth === 0 && segLinkDepth === 0) {
                rebuilt.push(res.slice(segStart, idx));
                segStart = idx;
            }
            continue;
        }
        if (res.startsWith('[[', idx)) {
            if (segTplDepth === 0 && segLinkDepth === 0) {
                rebuilt.push(cleanPlainSeg(res.slice(segStart, idx)));
                segStart = idx;
            }
            segLinkDepth++;
            idx += 2;
            continue;
        }
        if (res.startsWith(']]', idx)) {
            if (segLinkDepth > 0) segLinkDepth--;
            idx += 2;
            if (segTplDepth === 0 && segLinkDepth === 0) {
                rebuilt.push(res.slice(segStart, idx));
                segStart = idx;
            }
            continue;
        }
        idx++;
    }
    if (segStart < res.length) {
        if (segTplDepth === 0 && segLinkDepth === 0 && !segInComment) {
            rebuilt.push(cleanPlainSeg(res.slice(segStart)));
        } else {
            rebuilt.push(res.slice(segStart));
        }
    }

    res = rebuilt.join('').replace(/\s{2,}/g, ' ').replace(/^[,\s]+/, '').trim();
    return res;
}

function isShorthandBackRef(text) {
    if (!text || typeof text !== 'string') return true;
    const trimmed = text.trim();
    if (!trimmed) return true;
    if (/https?:\/\/|\{\{|\[\[/.test(trimmed) || trimmed.length > 100) {
        return false;
    }

    // Linear-time O(n) prefix + locator validation (ReDoS-safe, supports parenthesized and Hindi prose locators)
    const prefixMatch = trimmed.match(
        /^[\s.,;:'"(\[।]*(ibid|op\.?\s*cit|loc\.?\s*cit|idem|वही|तदेव|पूर्वोक्त|उपर्युक्त)(?=$|[\s.,;:'"()\[\]।])/i
    );
    if (!prefixMatch) {
        return false;
    }

    const normalizedKw = prefixMatch[1].replace(/[\s.]+/g, '').toLowerCase();
    if (SHORTHAND_BACKREFS.indexOf(normalizedKw) === -1) {
        return false;
    }

    const rest = trimmed.slice(prefixMatch[0].length);
    let pos = 0;
    let sawPageWord = false;
    let sawDigit = false;
    const rLen = rest.length;

    while (pos < rLen) {
        const sub = rest.slice(pos);
        const punctMatch = sub.match(/^[\s.,;:'"()\[\]।\u0970–—\-/]+/);
        if (punctMatch) {
            pos += punctMatch[0].length;
            continue;
        }
        const pageWordMatch = sub.match(
            /^(?:pages?|pgs?|pp?|no|पृष्ठ(?:ों)?|पृ|पे(?:ज़|ज)|पन्नों|पन्ने|पन्ना|संख्या|सं|क्रमांक|क्र|नं|भाग|खंड|अध्याय|अनुच्छेद|धारा|श्लोक)(?=$|[\s.,;:'"()\[\]।\u0970–—\-0-9\u0966-\u096F])/i
        );
        if (pageWordMatch) {
            sawPageWord = true;
            pos += pageWordMatch[0].length;
            continue;
        }
        const connMatch = sub.match(/^(?:से\s+लेकर|से|तक|तथा|और|एवं|to|and)(?=$|[\s.,;:'"()\[\]।\u0970–—\-0-9\u0966-\u096F])/i);
        if (connMatch) {
            pos += connMatch[0].length;
            continue;
        }
        const digitMatch = sub.match(/^[0-9\u0966-\u096F]+/);
        if (digitMatch) {
            sawDigit = true;
            pos += digitMatch[0].length;
            continue;
        }
        if (sawPageWord) {
            const romanMatch = sub.match(/^(?:[ivx]{1,6}|[ivxlcdm]{2,7})(?=$|[\s.,;:'"()\[\]।–—\-])/i);
            if (romanMatch) {
                sawDigit = true;
                pos += romanMatch[0].length;
                continue;
            }
        }
        return false;
    }

    if (sawPageWord && !sawDigit) {
        return false;
    }

    return true;
}

function _extractQuotedSegments(text) {
    if (!text) return '';
    const matches = [];
    const quoteRe = /\u201c([^\u201d]+)\u201d|"([^"]+)"|\u2018([^\u2019]+)\u2019|(?:^|[\s(\[])'([^'\n]{2,})'(?=$|[\s.,;:!?)\]])/g;
    let m;
    while ((m = quoteRe.exec(text)) !== null) {
        const found = (m[1] || m[2] || m[3] || m[4] || '').trim().toLowerCase();
        if (found) matches.push(found);
    }
    return matches.join('||');
}

function extractDomDifferentiatingKey(targetKeyOrUrl, refObj) {
    if (!refObj) return '';
    const text = String(refObj.text || '');
    const diffs = [];

    const lowerTarget = String(targetKeyOrUrl || '').toLowerCase();
    let isVideo = false;
    for (let v = 0; v < VIDEO_HOSTS.length; v++) {
        if (lowerTarget.indexOf(VIDEO_HOSTS[v]) !== -1) {
            isVideo = true;
            break;
        }
    }
    if (isVideo) {
        const vidTime = text.match(/\b\d{1,2}:\d{2}(?:[–\-]\d{1,2}:\d{2})?\b/g);
        if (vidTime) {
            diffs.push('vidtime:' + vidTime.join(','));
        }
    }

    if (Array.isArray(refObj.quotes) && refObj.quotes.length > 0) {
        const qt = refObj.quotes.map(function (q) { return String(q).trim().toLowerCase(); }).filter(Boolean).join('||');
        if (qt) diffs.push('q:' + qt);
    }

    const quoteSourceText = (typeof refObj.quoteCheckText === 'string') ? refObj.quoteCheckText : text;
    const quotedTitles = _extractQuotedSegments(quoteSourceText);
    if (quotedTitles) {
        diffs.push('quoted:' + quotedTitles);
    }

    const pageSpans = _scanPageMentionsWithSpans(text);
    const unlabeledRanges = _extractUnlabeledRangeMentions(text, pageSpans);
    const canonPages = [];
    for (let i = 0; i < pageSpans.length; i++) {
        const c = _canonicalizePageExpr(pageSpans[i].raw);
        if (c && canonPages.indexOf(c) === -1) canonPages.push(c);
    }
    for (let i = 0; i < unlabeledRanges.length; i++) {
        if (canonPages.indexOf(unlabeledRanges[i]) === -1) canonPages.push(unlabeledRanges[i]);
    }
    if (canonPages.length > 0) {
        diffs.push('plainpage:' + canonPages.join(','));
    }

    const structLocs = _extractStructuralLocators(text);
    if (structLocs.length > 0) {
        diffs.push('struct:' + structLocs.join(','));
    }

    return diffs.join('||');
}

function areIntentionallyDifferentCitations(targetKey, refs) {
    if (!Array.isArray(refs) || refs.length < 2) return false;

    const lowerTarget = String(targetKey || '').toLowerCase();
    let isVideo = false;
    for (let v = 0; v < VIDEO_HOSTS.length; v++) {
        if (lowerTarget.indexOf(VIDEO_HOSTS[v]) !== -1) {
            isVideo = true;
            break;
        }
    }
    if (isVideo) {
        const timePattern = /\b\d{1,2}:\d{2}(?:[–\-]\d{1,2}:\d{2})?\b/g;
        const timeSets = refs.map(function (ref) {
            const matches = String(ref.text || '').match(timePattern);
            return matches ? matches.join('||') : '';
        });
        if (timeSets.some(function (t) { return t !== ''; }) && new Set(timeSets).size > 1) {
            return true;
        }
    }

    const explicitQuotes = refs.map(function (ref) {
        if (!Array.isArray(ref.quotes) || ref.quotes.length === 0) return '';
        return ref.quotes.map(function (q) { return String(q).trim().toLowerCase(); }).filter(Boolean).join('||');
    });
    if (explicitQuotes.some(function (t) { return t !== ''; }) && new Set(explicitQuotes).size > 1) {
        return true;
    }

    const quotedTitles = refs.map(function (ref) {
        const qSrc = (ref && typeof ref.quoteCheckText === 'string') ? ref.quoteCheckText : String((ref && ref.text) || '');
        return _extractQuotedSegments(qSrc);
    });
    if (quotedTitles.some(function (t) { return t !== ''; }) && new Set(quotedTitles).size > 1) {
        return true;
    }

    const pageRefs = refs.map(function (ref) {
        const text = String(ref.text || '');
        const spans = _scanPageMentionsWithSpans(text);
        const unlabeled = _extractUnlabeledRangeMentions(text, spans);
        const canon = [];
        for (let i = 0; i < spans.length; i++) {
            const c = _canonicalizePageExpr(spans[i].raw);
            if (c && canon.indexOf(c) === -1) canon.push(c);
        }
        for (let i = 0; i < unlabeled.length; i++) {
            if (canon.indexOf(unlabeled[i]) === -1) canon.push(unlabeled[i]);
        }
        return canon.join('||');
    });
    if (pageRefs.some(function (p) { return p !== ''; }) && new Set(pageRefs).size > 1) {
        return true;
    }

    const structRefs = refs.map(function (ref) {
        return _extractStructuralLocators(String(ref.text || '')).join('||');
    });
    if (structRefs.some(function (s) { return s !== ''; }) && new Set(structRefs).size > 1) {
        return true;
    }

    return false;
}

// === Module: src/core/refParser.js ===
const _REF_TAG_HEAD_RE = /<(\/?)ref(?=[\s>/])/gi;
const _HEADING_INSIDE_REF_RE = /\n==+[^=\n]+==+/;

function _findRefTagCloseGt(wikitext, scanStart) {
    let inQuote = '';
    let lastNonWsOutside = '';
    let i = scanStart;
    while (i < wikitext.length) {
        const ch = wikitext.charAt(i);
        if (inQuote) {
            if (ch === inQuote) {
                inQuote = '';
            }
            i++;
            continue;
        }
        if (ch === '"' || ch === "'") {
            inQuote = ch;
            lastNonWsOutside = ch;
            i++;
            continue;
        }
        if (ch === '>') {
            return {
                tagEnd: i + 1,
                isSelfClosing: lastNonWsOutside === '/'
            };
        }
        if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '\n') {
            lastNonWsOutside = ch;
        }
        i++;
    }
    return null;
}

function _parseRefAttributes(attrRaw) {
    const result = {
        name: '',
        group: '',
        follow: '',
        extends: '',
        extraAttrsRaw: ''
    };
    if (!attrRaw) return result;

    let s = attrRaw.trim();
    if (s.endsWith('/')) {
        s = s.slice(0, -1).trim();
    }
    if (!s) return result;

    const extras = [];
    let i = 0;
    const len = s.length;

    while (i < len) {
        while (i < len && /\s/.test(s.charAt(i))) i++;
        if (i >= len) break;

        const attrStart = i;
        while (i < len && /[A-Za-z0-9_.:-]/.test(s.charAt(i))) i++;
        if (i === attrStart) {
            i++;
            continue;
        }

        const attrName = s.slice(attrStart, i);
        const attrLower = attrName.toLowerCase();

        while (i < len && /\s/.test(s.charAt(i))) i++;

        let val = '';
        if (i < len && s.charAt(i) === '=') {
            i++;
            while (i < len && /\s/.test(s.charAt(i))) i++;
            if (i < len && (s.charAt(i) === '"' || s.charAt(i) === "'")) {
                const quote = s.charAt(i);
                i++;
                const valStart = i;
                while (i < len && s.charAt(i) !== quote) i++;
                val = s.slice(valStart, i);
                if (i < len && s.charAt(i) === quote) i++;
            } else {
                const valStart = i;
                while (i < len && !/\s/.test(s.charAt(i))) i++;
                val = s.slice(valStart, i);
            }
        }

        const rawAttrSegment = s.slice(attrStart, i).trim();

        if (attrLower === 'name') {
            result.name = val.trim();
        } else if (attrLower === 'group') {
            result.group = val.trim();
        } else if (attrLower === 'follow') {
            result.follow = val.trim();
        } else if (attrLower === 'extends') {
            result.extends = val.trim();
        } else if (rawAttrSegment) {
            extras.push(rawAttrSegment);
        }
    }

    result.extraAttrsRaw = extras.join(' ');
    return result;
}

function _findLdrRangeIdForPos(pos, ldrRanges) {
    if (!Array.isArray(ldrRanges) || ldrRanges.length === 0) return -1;
    let lo = 0;
    let hi = ldrRanges.length - 1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const r = ldrRanges[mid];
        if (pos < r.start) {
            hi = mid - 1;
        } else if (pos >= r.end) {
            lo = mid + 1;
        } else {
            return mid;
        }
    }
    return -1;
}

function parseRefTokensSafely(wikitext, ignoredRanges, ldrRanges) {
    const tokens = [];
    if (!wikitext || typeof wikitext !== 'string') return tokens;

    const ignored = Array.isArray(ignoredRanges) ? ignoredRanges : getIgnoredRanges(wikitext);
    const ldr = Array.isArray(ldrRanges) ? ldrRanges : getLdrRanges(wikitext, ignored);

    let pendingOpen = null;
    _REF_TAG_HEAD_RE.lastIndex = 0;
    let m;

    while ((m = _REF_TAG_HEAD_RE.exec(wikitext)) !== null) {
        if (isIndexInRanges(m.index, ignored)) {
            continue;
        }

        const isClosing = (m[1] === '/');
        const headEnd = m.index + m[0].length;
        const closeInfo = _findRefTagCloseGt(wikitext, headEnd);
        if (!closeInfo) {
            continue;
        }

        const tagEnd = closeInfo.tagEnd;
        _REF_TAG_HEAD_RE.lastIndex = tagEnd;

        const rawTag = wikitext.slice(m.index, tagEnd);
        const ldrId = _findLdrRangeIdForPos(m.index, ldr);

        if (isClosing) {
            if (pendingOpen !== null) {
                if (pendingOpen.ldrRangeId !== ldrId) {
                    // Never pair <ref> and </ref> across an LDR boundary
                    pendingOpen = null;
                    continue;
                }
                const innerContent = wikitext.slice(pendingOpen.tagEnd, m.index).trim();
                if (!_HEADING_INSIDE_REF_RE.test(innerContent)) {
                    const startPos = pendingOpen.start;
                    const endPos = tagEnd;
                    tokens.push({
                        start: startPos,
                        end: endPos,
                        isSelfClosing: false,
                        isInsideLDR: pendingOpen.ldrRangeId !== -1,
                        ldrRangeId: pendingOpen.ldrRangeId,
                        name: pendingOpen.attrs.name,
                        group: pendingOpen.attrs.group,
                        follow: pendingOpen.attrs.follow,
                        extends: pendingOpen.attrs.extends,
                        extraAttrsRaw: pendingOpen.attrs.extraAttrsRaw,
                        content: innerContent,
                        fullRaw: wikitext.slice(startPos, endPos)
                    });
                }
                pendingOpen = null;
            }
        } else {
            const attrRaw = wikitext.slice(headEnd, tagEnd - 1);
            const attrs = _parseRefAttributes(attrRaw);

            if (closeInfo.isSelfClosing) {
                pendingOpen = null;
                tokens.push({
                    start: m.index,
                    end: tagEnd,
                    isSelfClosing: true,
                    isInsideLDR: ldrId !== -1,
                    ldrRangeId: ldrId,
                    name: attrs.name,
                    group: attrs.group,
                    follow: attrs.follow,
                    extends: attrs.extends,
                    extraAttrsRaw: attrs.extraAttrsRaw,
                    content: '',
                    fullRaw: rawTag
                });
            } else {
                pendingOpen = {
                    start: m.index,
                    tagEnd: tagEnd,
                    ldrRangeId: ldrId,
                    attrs: attrs
                };
            }
        }
    }

    return tokens;
}

function extractUniqueRefBlocksFromWikitext(wikitext) {
    const blocks = [];
    if (!wikitext || typeof wikitext !== 'string') return blocks;

    const ignoredRanges = getIgnoredRanges(wikitext);
    const ldrRanges = getLdrRanges(wikitext, ignoredRanges);
    const tokens = parseRefTokensSafely(wikitext, ignoredRanges, ldrRanges);
    const namedRefMap = new Set();

    for (let i = 0; i < tokens.length; i++) {
        const tk = tokens[i];
        if (tk.isSelfClosing || !tk.content) continue;
        const target = extractPrimaryTargetFromWikitext(tk.content);
        if (target.isWikipediaPrimary) continue;

        if (tk.name) {
            const key = (tk.group || '') + '::' + tk.name;
            if (!namedRefMap.has(key)) {
                namedRefMap.add(key);
                blocks.push(tk.content);
            }
        } else {
            blocks.push(tk.content);
        }
    }

    return blocks;
}

// === Module: src/core/templateOps.js ===
function _escapeRegexChars(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeTemplateName(rawName) {
    if (!rawName || typeof rawName !== 'string') return '';
    let s = rawName.trim();
    s = s.replace(/^(?:template|साँचा|सांचा)\s*:\s*/i, '');
    s = s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
    return s;
}

function findMaintenanceTemplates(wikitext, ignoredRanges) {
    const found = [];
    if (!wikitext || typeof wikitext !== 'string') return found;

    const ignored = Array.isArray(ignoredRanges) ? ignoredRanges : getIgnoredRanges(wikitext);
    let searchPos = 0;

    while (searchPos < wikitext.length) {
        const openBraces = wikitext.indexOf(OPEN_TPL, searchPos);
        if (openBraces === -1) break;

        const ign = getRangeContaining(openBraces, ignored);
        if (ign) {
            searchPos = ign.end;
            continue;
        }

        // Skip triple braces {{{param}}}
        if (wikitext.charAt(openBraces + 2) === '{') {
            searchPos = openBraces + 3;
            continue;
        }

        // Extract template name up to |, }}, or newline
        let nameCursor = openBraces + 2;
        while (nameCursor < wikitext.length) {
            const cIgn = getRangeContaining(nameCursor, ignored);
            if (cIgn) {
                nameCursor = cIgn.end;
                continue;
            }
            const ch = wikitext.charAt(nameCursor);
            if (ch === '|' || ch === '\n' || ch === '\r' || wikitext.startsWith(CLOSE_TPL, nameCursor)) {
                break;
            }
            nameCursor++;
        }

        const rawTplName = wikitext.slice(openBraces + 2, nameCursor).replace(/<!--[\s\S]*?-->/g, '').trim();
        const normName = normalizeTemplateName(rawTplName);

        if (MAINTENANCE_TEMPLATE_ALIASES.indexOf(normName) === -1) {
            searchPos = openBraces + 2;
            continue;
        }

        let depth = 0;
        let cursor = openBraces;
        let endBraces = -1;
        let abortedOnHeading = false;

        while (cursor < wikitext.length - 1) {
            const innerIgn = getRangeContaining(cursor, ignored);
            if (innerIgn) {
                cursor = innerIgn.end;
                continue;
            }
            if (wikitext.substring(cursor, cursor + 3) === '\n==') {
                abortedOnHeading = true;
                break;
            }
            const two = wikitext.substring(cursor, cursor + 2);
            if (two === OPEN_TPL) {
                depth++;
                cursor += 2;
            } else if (two === CLOSE_TPL) {
                depth--;
                cursor += 2;
                if (depth === 0) {
                    endBraces = cursor;
                    break;
                }
            } else {
                cursor++;
            }
        }

        if (endBraces !== -1 && !abortedOnHeading) {
            found.push({
                start: openBraces,
                end: endBraces,
                name: rawTplName,
                raw: wikitext.slice(openBraces, endBraces)
            });
            searchPos = endBraces;
        } else {
            searchPos = openBraces + 2;
        }
    }

    return found;
}

function hasDuplicateTemplate(wikitext, ignoredRanges) {
    return findMaintenanceTemplates(wikitext, ignoredRanges).length > 0;
}

function removeDuplicateCitationsTemplate(wikitext) {
    if (!wikitext || typeof wikitext !== 'string') {
        return { wikitext: wikit || '', templateRemoved: false, removedTemplates: [] };
    }

    const ignoredRanges = getIgnoredRanges(wikitext);
    const matches = findMaintenanceTemplates(wikitext, ignoredRanges);

    if (matches.length === 0) {
        return { wikitext: wikitext, templateRemoved: false, removedTemplates: [] };
    }

    const removals = [];
    const removedTemplates = [];

    for (let i = 0; i < matches.length; i++) {
        const m = matches[i];
        let removeStart = m.start;
        let removeEnd = m.end;

        const lineStartIdx = wikitext.lastIndexOf('\n', m.start - 1) + 1;
        const beforeOnLine = wikitext.substring(lineStartIdx, m.start);
        if (/^[ \t]*$/.test(beforeOnLine)) {
            let afterCursor = m.end;
            while (afterCursor < wikitext.length && (wikitext.charAt(afterCursor) === ' ' || wikitext.charAt(afterCursor) === '\t')) {
                afterCursor++;
            }
            if (afterCursor >= wikitext.length || wikitext.charAt(afterCursor) === '\n' || wikitext.charAt(afterCursor) === '\r') {
                removeStart = lineStartIdx;
                removeEnd = afterCursor;
                if (wikitext.charAt(removeEnd) === '\r') removeEnd++;
                if (wikitext.charAt(removeEnd) === '\n') removeEnd++;
            }
        }

        removals.push({ start: removeStart, end: removeEnd });
        if (m.name && removedTemplates.indexOf(m.name) === -1) {
            removedTemplates.push(m.name);
        }
    }

    let result = wikitext;
    for (let r = removals.length - 1; r >= 0; r--) {
        result = result.substring(0, removals[r].start) + result.substring(removals[r].end);
    }

    return {
        wikitext: result,
        templateRemoved: true,
        removedTemplates: removedTemplates
    };
}

function escapeTemplateParamValue(text) {
    if (!text && text !== 0) return '';
    return String(text)
        .replace(/\|/g, '&#124;')
        .replace(/=/g, '&#61;')
        .replace(/\{\{/g, '&#123;&#123;')
        .replace(/\}\}/g, '&#125;&#125;');
}

function findReferencesHeadingInsertPos(wikitext, ignoredRanges) {
    if (!wikitext || typeof wikitext !== 'string') return -1;
    const ignored = Array.isArray(ignoredRanges) ? ignoredRanges : getIgnoredRanges(wikitext);
    const headingAlternation = REF_HEADINGS_LIST.map(_escapeRegexChars).join('|');
    const headingRe = new RegExp(
        '^(==+\\s*(?:' + headingAlternation + ')\\s*==+(?:[ \\t]*<!--(?:(?!-->)[^\\r\\n])*-->)*[ \\t]*)$',
        'gim'
    );

    let hm;
    while ((hm = headingRe.exec(wikitext)) !== null) {
        if (!isIndexInRanges(hm.index, ignored)) {
            return hm.index + hm[0].length;
        }
    }
    return -1;
}

function applyDuplicateTemplateToWikitext(wikitext, duplicateInfo, nowDate) {
    if (!wikitext || typeof wikitext !== 'string') {
        return { changed: false, reason: 'missing_wikitext', newWikitext: wikitext || '' };
    }

    const ignoredRanges = getIgnoredRanges(wikitext);
    if (hasDuplicateTemplate(wikitext, ignoredRanges)) {
        return { changed: false, reason: 'already_tagged', newWikitext: wikitext };
    }

    const insertPos = findReferencesHeadingInsertPos(wikitext, ignoredRanges);
    if (insertPos === -1) {
        return { changed: false, reason: 'no_references_heading', newWikitext: wikitext };
    }

    const dt = (nowDate instanceof Date) ? nowDate : new Date();
    const dateParam = '|date=' + HINDI_MONTHS[dt.getMonth()] + ' ' + dt.getFullYear();

    let reason = 'द्विरुक्त सन्दर्भ प्रबन्धक द्वारा चिह्नित:\n';
    const items = Array.isArray(duplicateInfo) ? duplicateInfo : [];
    for (let i = 0; i < items.length; i++) {
        const info = items[i];
        const label = escapeTemplateParamValue(info.url || info.key || '');
        const refs = Array.isArray(info.refs) ? info.refs : [];
        const nums = refs.map(function (r) { return r.num !== undefined ? r.num : r.number; }).filter(Boolean).join(', ');
        reason += '* ' + label + (nums ? ' (सन्दर्भ क्रमांक: ' + nums + ')' : '') + '\n';
    }

    const after = wikitext.substring(insertPos);
    const trailingNl = (after.charAt(0) === '\n' || after.charAt(0) === '\r') ? '' : '\n';
    const templateToInsert = OPEN_TPL + 'Duplicated citations|reason=' + reason + dateParam + CLOSE_TPL + trailingNl;
    const newWikitext = wikitext.substring(0, insertPos) + '\n' + templateToInsert + after;

    return {
        changed: true,
        newWikitext: newWikitext
    };
}

function buildTagEditSummary(duplicateInfo) {
    const urlCount = Array.isArray(duplicateInfo) ? duplicateInfo.length : 0;
    const tplText = OPEN_TPL + 'Duplicated citations' + CLOSE_TPL;

    if (urlCount > 0) {
        return urlCount + ' द्विरुक्त सन्दर्भ चिह्नित: ' + tplText + ' जोड़ा' + TOOL_SUMMARY_TAG;
    }
    return 'द्विरुक्त सन्दर्भ चिह्नित: ' + tplText + ' जोड़ा' + TOOL_SUMMARY_TAG;
}

const _TPL_STANDARD_CITE_NAMES = new Set([
    'cite web',
    'cite news',
    'cite book',
    'cite journal',
    'cite magazine',
    'cite encyclopedia',
    'cite press release',
    'cite report',
    'cite conference',
    'cite thesis',
    'cite av media',
    'cite podcast',
    'cite interview',
    'cite episode',
    'citation',
    'समाचार सन्दर्भ',
    'वेब सन्दर्भ',
    'पुस्तक सन्दर्भ',
    'पत्रिका सन्दर्भ',
    'सन्दर्भ',
    'उद्धरण',
    'समाचार संदर्भ',
    'वेब संदर्भ',
    'पुस्तक संदर्भ',
    'पत्रिका संदर्भ'
]);

const _TPL_AUTO_NAME_RE = /^(?::\d+|\d+|(?:ref|auto|cite|source|सन्दर्भ|संदर्भ)[_-]?\d+)$/i;

const _TPL_DEPRECATED_KEYS = new Set([
    'deadurl', 'dead-url', 'dead_url',
    'accessdate', 'access_date',
    'archiveurl', 'archive_url',
    'archivedate', 'archive_date',
    'airdate', 'air_date'
]);

const _TPL_PARAM_ALIASES = {
    accessdate: 'access-date',
    access_date: 'access-date',
    'पहुँच-तिथि': 'access-date',
    'पहुंच-तिथि': 'access-date',
    'अभिगमन तिथि': 'access-date',
    archiveurl: 'archive-url',
    archive_url: 'archive-url',
    'संग्रह-यूआरएल': 'archive-url',
    archivedate: 'archive-date',
    archive_date: 'archive-date',
    'संग्रह-तिथि': 'archive-date',
    airdate: 'air-date',
    air_date: 'air-date',
    deadurl: 'url-status',
    'dead-url': 'url-status',
    dead_url: 'url-status',
    'शीर्षक': 'title',
    'यूआरएल': 'url',
    'तिथि': 'date',
    'दिनांक': 'date',
    'वर्ष': 'year',
    'लेखक': 'author',
    'प्रकाशक': 'publisher',
    'वेबसाइट': 'website',
    'पत्रिका': 'journal',
    'समाचारपत्र': 'newspaper',
    'पृष्ठ': 'pages',
    'पृ': 'pages',
    'भाषा': 'language',
    'आईएसबीएन': 'isbn',
    'डीओआई': 'doi',
    'आईएसएसएन': 'issn',
    'उद्धरण': 'quote',
    'पुस्तक': 'book'
};

const _TPL_VENUE_KEYS = ['website', 'work', 'newspaper', 'journal', 'magazine'];
const _TPL_AUTHOR_KEYS = ['author', 'last', 'first', 'author1', 'last1', 'first1', 'authors', 'editor', 'editor1'];
const _TPL_ENRICH_KEYS = [
    'title',
    'url',
    'date',
    'year',
    'website',
    'work',
    'newspaper',
    'journal',
    'magazine',
    'publisher',
    'language',
    'volume',
    'issue',
    'pages',
    'page',
    'edition',
    'chapter',
    'doi',
    'isbn',
    'issn',
    'archive-url',
    'archive-date',
    'url-status',
    'access-date',
    'pmid',
    'pmc',
    'jstor',
    'bibcode',
    'arxiv',
    'oclc',
    'quote',
    'trans-title'
];

function isStandardCitationTemplateName(rawName) {
    const norm = normalizeTemplateName(rawName);
    if (!norm) return false;
    return _TPL_STANDARD_CITE_NAMES.has(norm) || /^cite\s+[a-z0-9]/i.test(norm);
}

function isMeaningfulUserRefName(name) {
    if (typeof name !== 'string') return false;
    const trimmed = name.trim();
    return trimmed.length > 0 && !_TPL_AUTO_NAME_RE.test(trimmed);
}

function canonicalizeCitationParamKey(rawKey) {
    const cleanLower = String(rawKey || '').trim().toLowerCase();
    if (!cleanLower) return '';
    if (Object.prototype.hasOwnProperty.call(_TPL_PARAM_ALIASES, cleanLower)) {
        return _TPL_PARAM_ALIASES[cleanLower];
    }
    const dashed = cleanLower.replace(/[\s_]+/g, '-');
    if (Object.prototype.hasOwnProperty.call(_TPL_PARAM_ALIASES, dashed)) {
        return _TPL_PARAM_ALIASES[dashed];
    }
    return dashed;
}

function _tplHasBalancedMarkup(str) {
    const s = String(str || '');
    const ignored = getIgnoredRanges(s);
    let tplDepth = 0;
    let linkDepth = 0;
    let i = 0;
    while (i < s.length) {
        const ign = getRangeContaining(i, ignored);
        if (ign) {
            i = ign.end;
            continue;
        }
        if (s.startsWith(OPEN_TPL, i)) {
            tplDepth++;
            i += 2;
            continue;
        }
        if (s.startsWith(CLOSE_TPL, i)) {
            if (tplDepth === 0) return false;
            tplDepth--;
            i += 2;
            continue;
        }
        if (s.startsWith(OPEN_LINK, i)) {
            linkDepth++;
            i += 2;
            continue;
        }
        if (s.startsWith(CLOSE_LINK, i)) {
            if (linkDepth === 0) return false;
            linkDepth--;
            i += 2;
            continue;
        }
        i++;
    }
    return tplDepth === 0 && linkDepth === 0;
}

function _tplIsValidHttpUrl(val) {
    return /^https?:\/\/[^\s<>"'\[\]{}]+$/i.test(String(val || '').trim());
}

function _tplIsValidDoi(val) {
    const cleaned = String(val || '').trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').replace(/^doi:/i, '').trim();
    return /^10\.\d{4,9}\/[^\s<>"'\[\]{}]+$/i.test(cleaned);
}

function _tplIsValidIsbn(val) {
    const clean = String(val || '').replace(/[\u0966-\u096F]/g, function (c) {
        return String(c.charCodeAt(0) - 0x0966);
    }).replace(/[^0-9Xx]/g, '').toUpperCase();
    if (clean.length === 10) {
        return isbn10To13(clean) !== '';
    }
    if (clean.length === 13 && /^(978|979)\d{10}$/.test(clean)) {
        let sum = 0;
        for (let i = 0; i < 12; i++) {
            sum += parseInt(clean.charAt(i), 10) * (i % 2 === 0 ? 1 : 3);
        }
        const check = (10 - (sum % 10)) % 10;
        return check === parseInt(clean.charAt(12), 10);
    }
    return false;
}

function _tplIsValidIssn(val) {
    const clean = String(val || '').replace(/[\u0966-\u096F]/g, function (c) {
        return String(c.charCodeAt(0) - 0x0966);
    }).replace(/[^0-9Xx]/g, '').toUpperCase();
    if (clean.length !== 8 || !/^\d{7}[0-9X]$/.test(clean)) return false;
    let sum = 0;
    for (let i = 0; i < 8; i++) {
        const d = clean.charAt(i) === 'X' ? 10 : parseInt(clean.charAt(i), 10);
        sum += d * (8 - i);
    }
    return sum % 11 === 0;
}

function _tplIsGenericPlaceholderTitle(titleVal, urlVal) {
    const t = String(titleVal || '').trim().toLowerCase();
    if (!t) return true;
    if (/^(?:untitled|home|homepage|index|welcome|404|403|error|not found|access denied|redirecting|loading|वेब सन्दर्भ|सन्दर्भ)$/.test(t)) {
        return true;
    }
    if (/^https?:\/\/\S+$/i.test(t)) return true;
    if (urlVal) {
        const uHostMatch = String(urlVal).toLowerCase().match(/^https?:\/\/(?:www\.)?([^/?#]+)/);
        if (uHostMatch) {
            const host = uHostMatch[1];
            if (t === host || t === 'www.' + host || t === host + ' वेब सन्दर्भ') {
                return true;
            }
        }
    }
    return false;
}

function _tplIsTrailingDecorOnly(str) {
    const rem = String(str || '')
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/\{\{\s*(?:(?:template|साँचा|सांचा)\s*:\s*)?(?:dead[_ ]?link|मृत[_ ]?कड़ी|full[_ ]?citation[_ ]?needed|clarify|fv)(?:\|[^}]*)?\}\}/gi, ' ')
        .replace(/[.\s।,;:\u0964]+/g, '')
        .trim();
    return rem === '';
}

function _extractCs1CiteTagBlocks(rawContent) {
    const raw = String(rawContent || '');
    const blocks = [];
    if (!/<\s*cite\b/i.test(raw)) return blocks;

    const ignored = getIgnoredRanges(raw);
    let pos = 0;

    while (pos < raw.length) {
        const lt = raw.indexOf('<', pos);
        if (lt === -1) break;
        const ign = getRangeContaining(lt, ignored);
        if (ign) {
            pos = ign.end;
            continue;
        }
        const slice = raw.slice(lt);
        if (!/^<\s*cite(?=[\s>/])/i.test(slice)) {
            pos = lt + 1;
            continue;
        }

        // Scan opening <cite ...> handling quoted attributes
        let p = lt + 5;
        let q = '';
        let openGt = -1;
        while (p < raw.length) {
            const ch = raw.charAt(p);
            if (q) {
                if (ch === q) q = '';
            } else if (ch === '"' || ch === "'") {
                q = ch;
            } else if (ch === '>') {
                openGt = p;
                break;
            }
            p++;
        }
        if (openGt === -1) {
            pos = lt + 1;
            continue;
        }

        const openTagText = raw.slice(lt, openGt + 1);
        const attrText = raw.slice(lt + 5, openGt);
        if (/\/\s*>$/.test(openTagText)) {
            pos = openGt + 1;
            continue;
        }

        // Scan matching </cite> respecting nested <cite> if any
        let depth = 1;
        let scan = openGt + 1;
        let closeEnd = -1;
        let innerEnd = -1;
        while (scan < raw.length) {
            const nextLt = raw.indexOf('<', scan);
            if (nextLt === -1) break;
            const cIgn = getRangeContaining(nextLt, ignored);
            if (cIgn) {
                scan = cIgn.end;
                continue;
            }
            const rest = raw.slice(nextLt);
            if (/^<\s*\/\s*cite\s*>/i.test(rest)) {
                const closeMatch = /^<\s*\/\s*cite\s*>/i.exec(rest);
                depth--;
                if (depth === 0) {
                    innerEnd = nextLt;
                    closeEnd = nextLt + closeMatch[0].length;
                    break;
                }
                scan = nextLt + closeMatch[0].length;
                continue;
            }
            if (/^<\s*cite(?=[\s>/])/i.test(rest)) {
                // Skip non-self-closing nested <cite>
                let np = nextLt + 5;
                let nq = '';
                let nGt = -1;
                while (np < raw.length) {
                    const nch = raw.charAt(np);
                    if (nq) {
                        if (nch === nq) nq = '';
                    } else if (nch === '"' || nch === "'") {
                        nq = nch;
                    } else if (nch === '>') {
                        nGt = np;
                        break;
                    }
                    np++;
                }
                if (nGt !== -1) {
                    if (!/\/\s*>$/.test(raw.slice(nextLt, nGt + 1))) {
                        depth++;
                    }
                    scan = nGt + 1;
                    continue;
                }
            }
            scan = nextLt + 1;
        }

        if (closeEnd === -1) {
            pos = openGt + 1;
            continue;
        }

        const hasVeIgnore = /\bdata-ve-ignore\b/i.test(attrText);
        const hasCitationClass = /\bclass\s*=\s*(?:"[^"]*\b(?:citation|cs1|cs2)\b[^"]*"|'[^']*\b(?:citation|cs1|cs2)\b[^']*'|[^\s>]*\b(?:citation|cs1|cs2)\b[^\s>]*)/i.test(attrText);
        const hasCiterefId = /\bid\s*=\s*(?:"CITEREF[^"]*"|'CITEREF[^']*'|CITEREF\S+)/i.test(attrText);

        blocks.push({
            start: lt,
            end: closeEnd,
            attrText: attrText,
            inner: raw.slice(openGt + 1, innerEnd),
            hasVeIgnore: hasVeIgnore,
            hasCitationClass: hasCitationClass,
            hasCiterefId: hasCiterefId,
            isCs1Artifact: hasVeIgnore || hasCitationClass || hasCiterefId
        });
        pos = closeEnd;
    }

    return blocks;
}

function _citePlainTextFromHtml(html) {
    return String(html || '')
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/&nbsp;|&#160;/gi, ' ')
        .replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, '$1')
        .replace(/\[(?:https?:)?\/\/\S+\s+([^\]]+)\]/gi, '$1')
        .replace(/<[^>]+>/g, ' ')
        .replace(/'{2,5}/g, ' ')
        .replace(/[^\p{L}\p{N}\s.-]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

function _collectNormalizedSignalsForCiteCheck(rawText) {
    const str = String(rawText || '');
    const idSet = new Set();
    let decodedStr = str;
    try {
        decodedStr = decodeURIComponent(str);
    } catch (e) {
        decodedStr = str;
    }
    const ids = extractIdentifiersFromText(str).concat(decodedStr !== str ? extractIdentifiersFromText(decodedStr) : []);
    for (let i = 0; i < ids.length; i++) {
        const ck = canonicalClusterTargetKey(ids[i].key) || ids[i].key;
        if (ck) idSet.add(ck);
    }

    const urlSet = new Set();
    const urlRe = /(?:https?:)?\/\/[^\s|<>"'\[\]{}]+/gi;
    let m;
    while ((m = urlRe.exec(str)) !== null) {
        const normU = normalizeExternalUrl(m[0]);
        if (!normU || isWikipediaUrl(normU) || isIgnoredUrl(normU, '')) continue;
        const uk = normalizeUrlKey(normU);
        if (uk) urlSet.add(uk);
    }
    return { idSet: idSet, urlSet: urlSet };
}

function _setSharesAny(aSet, bSet) {
    if (!aSet || !bSet || aSet.size === 0 || bSet.size === 0) return false;
    let hit = false;
    aSet.forEach(function (v) {
        if (bSet.has(v)) hit = true;
    });
    return hit;
}

function _doesCiteBlockEchoTemplate(citeBlock, companionRaw, companionTpl, companionSignals) {
    if (!citeBlock || !citeBlock.isCs1Artifact || !companionTpl || !companionTpl.found) {
        return false;
    }
    const citeSignals = _collectNormalizedSignalsForCiteCheck(citeBlock.inner);
    if (_setSharesAny(citeSignals.idSet, companionSignals.idSet)) return true;
    if (_setSharesAny(citeSignals.urlSet, companionSignals.urlSet)) return true;

    const citePlain = _citePlainTextFromHtml(citeBlock.inner);
    if (!citePlain) return false;

    const params = companionTpl.params || {};
    const titleNorm = _citePlainTextFromHtml(params.title || params['शीर्षक'] || '');
    if (titleNorm && titleNorm.length >= 4 && citePlain.indexOf(titleNorm) !== -1) {
        return true;
    }

    const authorRaw = params.last || params.author || params.last1 || params.author1 || params['लेखक'] || '';
    const authorNorm = _citePlainTextFromHtml(authorRaw);
    const yearRaw = String(params.year || params.date || params['वर्ष'] || params['तिथि'] || '').trim().toLowerCase();
    const yrMatch = yearRaw.match(/\b(1[89]\d{2}|20\d{2})\b/);
    if (citeBlock.hasCiterefId) {
        if (authorNorm && authorNorm.length >= 3 && citePlain.indexOf(authorNorm) !== -1) return true;
        if (yrMatch && citePlain.indexOf(yrMatch[1]) !== -1 && (citeBlock.hasVeIgnore || citeBlock.hasCitationClass)) {
            return true;
        }
    }

    const companionPlain = _citePlainTextFromHtml(
        Object.keys(params).map(function (k) { return params[k]; }).join(' ')
    );
    if (companionPlain && (citeBlock.hasVeIgnore && citeBlock.hasCitationClass)) {
        if (calculateTokenSimilarityPct(citePlain, companionPlain) >= 25) {
            return true;
        }
    }
    return false;
}

function stripRedundantCitationHtmlEcho(rawContent) {
    const raw = String(rawContent || '');
    const citeBlocks = _extractCs1CiteTagBlocks(raw);
    if (citeBlocks.length === 0) {
        return { content: raw, changed: false, removedCount: 0 };
    }

    // Remove CS1 artifact blocks temporarily to inspect companion templates in the same <ref>
    let nonCiteParts = [];
    let cPos = 0;
    for (let i = 0; i < citeBlocks.length; i++) {
        if (citeBlocks[i].isCs1Artifact) {
            nonCiteParts.push(raw.slice(cPos, citeBlocks[i].start));
            cPos = citeBlocks[i].end;
        }
    }
    nonCiteParts.push(raw.slice(cPos));
    const companionRaw = nonCiteParts.join(' ').trim();
    let companionTpl = parseCitationTemplateStructure(companionRaw);
    if (!companionTpl.found) {
        const embeddedIdx = companionRaw.search(/\{\{\s*(?:(?:template|साँचा|सांचा)\s*:\s*)?(?:cite[\s_a-z0-9]*|citation|उद्धरण|सन्दर्भ|संदर्भ|वेब\s+सन्दर्भ|पुस्तक\s+सन्दर्भ|समाचार\s+सन्दर्भ|पत्रिका\s+सन्दर्भ)(?=[\s|}])/i);
        if (embeddedIdx !== -1) {
            companionTpl = parseCitationTemplateStructure(companionRaw.slice(embeddedIdx));
        }
    }
    const hasCompanionCiteTpl = Boolean(
        companionTpl.found && (companionTpl.isStandardCite || companionTpl.isOtherTemplate)
    );
    const companionSignals = hasCompanionCiteTpl ? _collectNormalizedSignalsForCiteCheck(companionRaw) : null;

    const toStrip = [];
    const keptCiteBlocks = [];

    for (let i = 0; i < citeBlocks.length; i++) {
        const blk = citeBlocks[i];
        if (!blk.isCs1Artifact) continue;

        let shouldStrip = false;
        if (hasCompanionCiteTpl && _doesCiteBlockEchoTemplate(blk, companionRaw, companionTpl, companionSignals)) {
            shouldStrip = true;
        } else if (keptCiteBlocks.length > 0) {
            const curPlain = _citePlainTextFromHtml(blk.inner);
            const curSig = _collectNormalizedSignalsForCiteCheck(blk.inner);
            for (let k = 0; k < keptCiteBlocks.length; k++) {
                const prev = keptCiteBlocks[k];
                if (_setSharesAny(curSig.idSet, prev.signals.idSet) || _setSharesAny(curSig.urlSet, prev.signals.urlSet)) {
                    shouldStrip = true;
                    break;
                }
                if (curPlain && prev.plain && calculateTokenSimilarityPct(curPlain, prev.plain) >= 75) {
                    shouldStrip = true;
                    break;
                }
            }
        }

        if (shouldStrip) {
            toStrip.push(blk);
        } else {
            keptCiteBlocks.push({
                plain: _citePlainTextFromHtml(blk.inner),
                signals: _collectNormalizedSignalsForCiteCheck(blk.inner)
            });
        }
    }

    if (toStrip.length === 0) {
        return { content: raw, changed: false, removedCount: 0 };
    }

    let outParts = [];
    let cursor = 0;
    for (let i = 0; i < toStrip.length; i++) {
        const blk = toStrip[i];
        let segBefore = raw.slice(cursor, blk.start);
        // Clean trailing whitespace between template `}}` and `<cite ...>`
        segBefore = segBefore.replace(/(\}\})[ \t]+$/g, '$1');
        outParts.push(segBefore);
        cursor = blk.end;
        // Skip redundant stray period / spaces immediately after a stripped <cite> if preceded by template `}}`
        const after = raw.slice(cursor);
        const strayTrailMatch = after.match(/^[ \t]*\.?[ \t]*(?=$)/);
        if (strayTrailMatch && hasCompanionCiteTpl) {
            cursor += strayTrailMatch[0].length;
        }
    }
    outParts.push(raw.slice(cursor));
    const cleaned = outParts.join('').trim();
    return {
        content: cleaned,
        changed: cleaned !== raw,
        removedCount: toStrip.length
    };
}

function hasRedundantCitationHtmlEcho(rawContent) {
    return stripRedundantCitationHtmlEcho(rawContent).changed;
}

function parseCitationTemplateStructure(content) {
    const raw = String(content || '');
    const ignored = getIgnoredRanges(raw);
    const out = {
        found: false,
        balanced: true,
        isSingleTopLevel: false,
        isStandardCite: false,
        isOtherTemplate: false,
        templateName: '',
        templateStart: -1,
        templateEnd: -1,
        trailingText: '',
        rawParams: [],
        params: Object.create(null),
        populatedKeys: new Set(),
        emptySlots: Object.create(null),
        syntaxIssues: {
            unbalancedBraces: false,
            unbalancedLinks: false,
            strayPipes: 0,
            emptyAssignParams: 0,
            deprecatedCount: 0
        }
    };

    let tplDepth = 0;
    let linkDepth = 0;
    let topTplStart = -1;
    let topTplEnd = -1;
    let topTplCount = 0;
    let hasPrefixText = false;
    let segments = [];
    let curSegStart = -1;

    let i = 0;
    while (i < raw.length) {
        const ign = getRangeContaining(i, ignored);
        if (ign) {
            if (tplDepth === 0 && !/\s/.test(raw.slice(i, ign.end))) {
                // HTML comments at top level are harmless; <nowiki> counts as content
                if (!raw.startsWith('<!--', i)) {
                    hasPrefixText = true;
                }
            }
            i = ign.end;
            continue;
        }
        if (raw.startsWith(OPEN_TPL, i)) {
            if (tplDepth === 0) {
                topTplCount++;
                if (topTplCount === 1) {
                    topTplStart = i;
                    curSegStart = i + 2;
                    segments = [];
                }
            }
            tplDepth++;
            i += 2;
            continue;
        }
        if (raw.startsWith(CLOSE_TPL, i)) {
            if (tplDepth === 0) {
                out.syntaxIssues.unbalancedBraces = true;
            } else {
                tplDepth--;
                if (tplDepth === 0 && topTplCount === 1) {
                    segments.push({ start: curSegStart, end: i });
                    topTplEnd = i + 2;
                }
            }
            i += 2;
            continue;
        }
        if (raw.startsWith(OPEN_LINK, i)) {
            linkDepth++;
            if (tplDepth === 0 && topTplCount === 0) {
                hasPrefixText = true;
            }
            i += 2;
            continue;
        }
        if (raw.startsWith(CLOSE_LINK, i)) {
            if (linkDepth === 0) {
                out.syntaxIssues.unbalancedLinks = true;
            } else {
                linkDepth--;
            }
            i += 2;
            continue;
        }
        if (raw.charAt(i) === '|' && tplDepth === 1 && linkDepth === 0 && topTplCount === 1) {
            segments.push({ start: curSegStart, end: i });
            curSegStart = i + 1;
        } else if (tplDepth === 0 && topTplCount === 0 && !/\s/.test(raw.charAt(i))) {
            hasPrefixText = true;
        }
        i++;
    }

    if (tplDepth !== 0) out.syntaxIssues.unbalancedBraces = true;
    if (linkDepth !== 0) out.syntaxIssues.unbalancedLinks = true;
    out.balanced = !out.syntaxIssues.unbalancedBraces && !out.syntaxIssues.unbalancedLinks;

    if (topTplStart !== -1 && topTplEnd !== -1 && !hasPrefixText) {
        out.found = true;
        out.templateStart = topTplStart;
        out.templateEnd = topTplEnd;
        out.trailingText = raw.slice(topTplEnd);
        out.isSingleTopLevel = _tplIsTrailingDecorOnly(out.trailingText);

        if (segments.length > 0) {
            out.templateName = raw.slice(segments[0].start, segments[0].end).replace(/<!--[\s\S]*?-->/g, '').trim();
        }
        out.isStandardCite = isStandardCitationTemplateName(out.templateName);
        out.isOtherTemplate = Boolean(out.templateName) && !out.isStandardCite;

        for (let s = 1; s < segments.length; s++) {
            const segStart = segments[s].start;
            const segEnd = segments[s].end;
            const segText = raw.slice(segStart, segEnd);
            // Find first top-level '=' outside nested braces/links/comments
            const segIgn = getIgnoredRanges(segText);
            let eqPos = -1;
            let sTplD = 0;
            let sLinkD = 0;
            let k = 0;
            while (k < segText.length) {
                const ki = getRangeContaining(k, segIgn);
                if (ki) {
                    k = ki.end;
                    continue;
                }
                if (segText.startsWith(OPEN_TPL, k)) { sTplD++; k += 2; continue; }
                if (segText.startsWith(CLOSE_TPL, k)) { if (sTplD > 0) sTplD--; k += 2; continue; }
                if (segText.startsWith(OPEN_LINK, k)) { sLinkD++; k += 2; continue; }
                if (segText.startsWith(CLOSE_LINK, k)) { if (sLinkD > 0) sLinkD--; k += 2; continue; }
                if (segText.charAt(k) === '=' && sTplD === 0 && sLinkD === 0) {
                    eqPos = k;
                    break;
                }
                k++;
            }

            if (eqPos === -1) {
                const strippedSeg = segText.replace(/<!--[\s\S]*?-->/g, '').trim();
                if (!strippedSeg) {
                    // Empty pipe (|| or trailing |}}) — count stray pipes when not a lone trailing whitespace pipe before }}
                    if (s < segments.length - 1 || segText === '') {
                        out.syntaxIssues.strayPipes++;
                    }
                }
                continue;
            }

            const rawKey = segText.slice(0, eqPos).replace(/<!--[\s\S]*?-->/g, '').trim();
            if (!rawKey) {
                out.syntaxIssues.strayPipes++;
                continue;
            }
            const rawKeyLower = rawKey.toLowerCase();
            if (_TPL_DEPRECATED_KEYS.has(rawKeyLower) || _TPL_DEPRECATED_KEYS.has(rawKeyLower.replace(/\s+/g, '-'))) {
                out.syntaxIssues.deprecatedCount++;
            }
            const canonKey = canonicalizeCitationParamKey(rawKey);
            const rawVal = segText.slice(eqPos + 1);
            const valTrim = rawVal.trim();

            out.rawParams.push({
                rawKey: rawKey,
                canonicalKey: canonKey,
                value: valTrim,
                valStart: segStart + eqPos + 1,
                valEnd: segEnd,
                isEmpty: valTrim === ''
            });

            if (valTrim) {
                if (!Object.prototype.hasOwnProperty.call(out.params, canonKey)) {
                    out.params[canonKey] = valTrim;
                }
                out.populatedKeys.add(canonKey);
            } else {
                out.syntaxIssues.emptyAssignParams++;
                if (!Object.prototype.hasOwnProperty.call(out.emptySlots, canonKey)) {
                    out.emptySlots[canonKey] = {
                        valStart: segStart + eqPos + 1,
                        valEnd: segEnd
                    };
                }
            }
        }
    }

    return out;
}

function inspectRefOpeningTagHealth(fullRaw) {
    const raw = String(fullRaw || '');
    const res = {
        hasUnquotedAttr: false,
        hasStraySlashOrGarbage: false
    };
    if (!raw.startsWith('<')) return res;

    let i = 0;
    let inQuote = '';
    let openEnd = -1;
    while (i < raw.length) {
        const ch = raw.charAt(i);
        if (inQuote) {
            if (ch === inQuote) inQuote = '';
            i++;
            continue;
        }
        if (ch === '"' || ch === "'") {
            inQuote = ch;
            i++;
            continue;
        }
        if (ch === '>') {
            openEnd = i;
            break;
        }
        i++;
    }
    if (inQuote) {
        res.hasStraySlashOrGarbage = true;
        return res;
    }
    if (openEnd === -1) return res;

    let attrBody = raw.slice(0, openEnd).replace(/^<ref\b/i, '').trim();
    if (attrBody.endsWith('/')) {
        attrBody = attrBody.slice(0, -1).trim();
    }
    if (!attrBody) return res;

    // Check outside quotes for unquoted attributes or stray slashes inside opening tag
    let p = 0;
    let q = '';
    let prevTokenEnd = 0;
    while (p < attrBody.length) {
        const c = attrBody.charAt(p);
        if (q) {
            if (c === q) q = '';
            p++;
            continue;
        }
        if (c === '"' || c === "'") {
            q = c;
            p++;
            continue;
        }
        if (c === '/') {
            res.hasStraySlashOrGarbage = true;
        }
        if (c === '=') {
            let afterEq = p + 1;
            while (afterEq < attrBody.length && /\s/.test(attrBody.charAt(afterEq))) afterEq++;
            if (afterEq < attrBody.length && attrBody.charAt(afterEq) !== '"' && attrBody.charAt(afterEq) !== "'") {
                res.hasUnquotedAttr = true;
            }
            prevTokenEnd = afterEq;
        } else if (!/[\sA-Za-z0-9_.:=-]/.test(c)) {
            res.hasStraySlashOrGarbage = true;
        } else if (/\s/.test(c) && p === prevTokenEnd) {
            prevTokenEnd = p;
        }
        p++;
    }
    return res;
}

function scoreCitationReferenceQuality(refObj, options) {
    const opts = options || {};
    const conflictedNamesSet = opts.conflictedNamesSet instanceof Set ? opts.conflictedNamesSet : null;
    const raw = String((refObj && (refObj.rawContent !== undefined ? refObj.rawContent : refObj.content)) || '');
    const echoSanitized = stripRedundantCitationHtmlEcho(raw);
    const effectiveRaw = echoSanitized.content;
    const uncommented = effectiveRaw.replace(/<!--[\s\S]*?-->/g, ' ').trim();
    const tpl = parseCitationTemplateStructure(effectiveRaw);
    const hasWebarchive = /\{\{\s*webarchive\b/i.test(uncommented);
    const tagHealth = inspectRefOpeningTagHealth(refObj && refObj.fullRaw);
    const hasStandaloneCs1Html = !tpl.found && /<\s*cite\b[^>]*(?:\bdata-ve-ignore\b|\bclass\s*=\s*(?:"[^"]*\b(?:citation|cs1|cs2)\b[^"]*"|'[^']*\b(?:citation|cs1|cs2)\b[^']*')|\bid\s*=\s*(?:"CITEREF|'CITEREF|CITEREF))/i.test(raw);

    let score = 0;

    // 1. Format hierarchy: standard citation template > other template > titled link > prose > bare URL
    if (tpl.found && tpl.isStandardCite) {
        score += 20000;
    } else if (tpl.found && tpl.isOtherTemplate) {
        score += 8000;
    } else if (/\{\{\s*(?:(?:template|साँचा|सांचा)\s*:\s*)?(?:cite[\s_a-z0-9]*|citation|उद्धरण|सन्दर्भ|संदर्भ|वेब\s+सन्दर्भ|पुस्तक\s+सन्दर्भ|समाचार\s+सन्दर्भ|पत्रिका\s+सन्दर्भ)/i.test(uncommented)) {
        // Broken standard template that didn't close cleanly
        score += 12000;
    } else if (/^\[https?:\/\/\S+\s+[^\]]+\]$/.test(uncommented)) {
        score += 2000;
    } else if (/^https?:\/\/\S+$/i.test(uncommented) || /^\[https?:\/\/\S+\]$/i.test(uncommented)) {
        score += 100;
    } else {
        score += 1000;
    }

    // 2. Heavy syntax cleanliness penalties
    if (echoSanitized.changed) {
        score -= 4000;
    } else if (hasStandaloneCs1Html) {
        score -= 2500;
    }
    if (!tpl.balanced || tpl.syntaxIssues.unbalancedBraces || tpl.syntaxIssues.unbalancedLinks) {
        score -= 15000;
    }
    if (tpl.syntaxIssues.strayPipes > 0) {
        score -= 1500 * tpl.syntaxIssues.strayPipes;
    }
    if (tpl.syntaxIssues.emptyAssignParams > 0) {
        score -= 20 * tpl.syntaxIssues.emptyAssignParams;
    }
    if (tpl.syntaxIssues.deprecatedCount > 0) {
        score -= 25 * tpl.syntaxIssues.deprecatedCount;
    }
    if (tagHealth.hasStraySlashOrGarbage) {
        score -= 1500;
    } else if (tagHealth.hasUnquotedAttr) {
        score -= 150;
    }

    // 3. Valid structured metadata richness inside template
    const params = tpl.params;
    const urlVal = params.url || '';
    if (urlVal) {
        score += _tplIsValidHttpUrl(urlVal) ? 300 : -800;
    }

    const titleVal = params.title || '';
    if (titleVal && _tplHasBalancedMarkup(titleVal)) {
        score += _tplIsGenericPlaceholderTitle(titleVal, urlVal) ? 20 : 350;
    }

    let hasAuthor = false;
    for (let a = 0; a < _TPL_AUTHOR_KEYS.length; a++) {
        if (params[_TPL_AUTHOR_KEYS[a]]) {
            hasAuthor = true;
            break;
        }
    }
    if (hasAuthor) {
        score += 250;
        if (params.last && params.first) {
            score += 60;
        }
    }

    if (params.date || params.year) {
        score += 250;
        if (params.date && !/^\d{4}$/.test(params.date.trim())) {
            score += 40;
        }
    }

    let hasVenue = Boolean(params.publisher);
    for (let v = 0; v < _TPL_VENUE_KEYS.length; v++) {
        if (params[_TPL_VENUE_KEYS[v]]) {
            hasVenue = true;
            break;
        }
    }
    if (hasVenue) {
        score += 220;
    }

    const archUrl = params['archive-url'] || '';
    if (archUrl) {
        score += _tplIsValidHttpUrl(archUrl) ? 320 : -800;
    } else if (hasWebarchive) {
        score += 320;
    }
    if (params['archive-date']) score += 150;
    if (params['url-status']) score += 100;
    if (params['access-date']) score += 150;

    if (params.doi) {
        score += _tplIsValidDoi(params.doi) ? 260 : -800;
    }
    if (params.isbn) {
        score += _tplIsValidIsbn(params.isbn) ? 260 : -800;
    }
    if (params.issn) {
        score += _tplIsValidIssn(params.issn) ? 260 : -800;
    }

    const otherIdKeys = ['pmid', 'pmc', 'jstor', 'bibcode', 'arxiv', 'oclc'];
    for (let oi = 0; oi < otherIdKeys.length; oi++) {
        if (params[otherIdKeys[oi]]) score += 240;
    }

    const suppKeys = ['language', 'pages', 'page', 'volume', 'issue', 'edition', 'chapter', 'quote', 'trans-title'];
    for (let sk = 0; sk < suppKeys.length; sk++) {
        if (params[suppKeys[sk]]) score += 90;
    }

    // 4. Meaningful non-conflicted user-authored ref name bonus
    const refName = (refObj && refObj.name) || '';
    const refGroup = (refObj && refObj.group) || '';
    const nameKey = refGroup + '::' + refName;
    if (refName && isMeaningfulUserRefName(refName) && (!conflictedNamesSet || !conflictedNamesSet.has(nameKey))) {
        score += 180;
    }

    // 5. Gentle length tie-breaker capped low so junk/noise never overrides clean citations
    score += Math.floor(Math.min(uncommented.length, 300) / 10);
    return score;
}

function _tplValidateEnrichValue(canonKey, rawVal) {
    const val = String(rawVal || '').trim();
    if (!val) return '';
    if (!_tplHasBalancedMarkup(val)) return '';
    if (/<\s*\/?\s*ref\b/i.test(val)) return '';
    if (/^(?:javascript|vbscript|data):/i.test(val)) return '';
    if (canonKey === 'url' || canonKey === 'archive-url') {
        return _tplIsValidHttpUrl(val) ? val : '';
    }
    if (canonKey === 'isbn') {
        return _tplIsValidIsbn(val) ? val : '';
    }
    if (canonKey === 'issn') {
        return _tplIsValidIssn(val) ? val : '';
    }
    if (canonKey === 'doi') {
        return _tplIsValidDoi(val) ? val : '';
    }
    if (canonKey === 'url-status') {
        const low = val.toLowerCase();
        if (low === 'yes' || low === 'y' || low === 'true' || low === '1' || low === 'dead') return 'dead';
        if (low === 'no' || low === 'n' || low === 'false' || low === '0' || low === 'live') return 'live';
        if (low === 'unfit' || low === 'usurped' || low === 'bot: unknown' || low === 'deviated') return low;
        return '';
    }
    if (canonKey === 'title' && _tplIsGenericPlaceholderTitle(val, '')) {
        return '';
    }
    return val;
}

function _tplExtractWebarchiveParams(donorContent) {
    const s = String(donorContent || '');
    const waMatch = /\{\{\s*(?:(?:template|साँचा|सांचा)\s*:\s*)?webarchive\b([^}]*)\}\}/i.exec(s);
    if (!waMatch) return null;
    const body = waMatch[1] || '';
    const out = {};
    const uMatch = /\|\s*url\s*=\s*([^|}\s]+)/i.exec(body);
    if (uMatch && _tplIsValidHttpUrl(uMatch[1])) {
        out['archive-url'] = uMatch[1].trim();
    }
    const dMatch = /\|\s*date\s*=\s*([^|}]+)/i.exec(body);
    if (dMatch && dMatch[1].trim()) {
        out['archive-date'] = dMatch[1].trim();
    }
    return out['archive-url'] ? out : null;
}

function enrichCanonicalCitationTemplate(masterContent, cluster, options) {
    const rawMaster = String(masterContent || '');
    if (!Array.isArray(cluster) || cluster.length < 2) {
        return { content: rawMaster, enrichedFields: [] };
    }

    const masterTpl = parseCitationTemplateStructure(rawMaster);
    if (!masterTpl.found || !masterTpl.balanced || !masterTpl.isSingleTopLevel || (!masterTpl.isStandardCite && !masterTpl.isOtherTemplate)) {
        return { content: rawMaster, enrichedFields: [] };
    }

    const opts = options || {};
    const sortedDonors = cluster.slice().sort(function (a, b) {
        return scoreCitationReferenceQuality(b, opts) - scoreCitationReferenceQuality(a, opts);
    });

    const populated = new Set(masterTpl.populatedKeys);
    let hasAuthor = _TPL_AUTHOR_KEYS.some(function (k) { return populated.has(k); });
    let hasVenue = _TPL_VENUE_KEYS.some(function (k) { return populated.has(k); });

    const additions = [];
    const enrichedFields = [];

    function recordAddition(key, validVal) {
        additions.push({ key: key, val: validVal });
        populated.add(key);
        enrichedFields.push(key);
    }

    for (let d = 0; d < sortedDonors.length; d++) {
        const donor = sortedDonors[d];
        const donorRaw = (donor && donor.content) || '';
        if (!donorRaw || donorRaw === rawMaster) continue;

        const donorTpl = parseCitationTemplateStructure(donorRaw);
        const donorParams = Object.create(null);

        if (donorTpl.found && donorTpl.balanced) {
            const pKeys = Object.keys(donorTpl.params);
            for (let pk = 0; pk < pKeys.length; pk++) {
                donorParams[pKeys[pk]] = donorTpl.params[pKeys[pk]];
            }
        }
        // Also harvest {{Webarchive|url=...|date=...}} when donor has an archive wrapper
        const waMeta = _tplExtractWebarchiveParams(donorRaw);
        if (waMeta) {
            if (!donorParams['archive-url'] && waMeta['archive-url']) {
                donorParams['archive-url'] = waMeta['archive-url'];
            }
            if (!donorParams['archive-date'] && waMeta['archive-date']) {
                donorParams['archive-date'] = waMeta['archive-date'];
            }
        }

        // Atomic author import only when canonical has no author at all
        if (!hasAuthor) {
            const dLast = _tplValidateEnrichValue('last', donorParams.last);
            const dFirst = _tplValidateEnrichValue('first', donorParams.first);
            const dAuthor = _tplValidateEnrichValue('author', donorParams.author);
            if (dLast && dFirst) {
                recordAddition('last', dLast);
                recordAddition('first', dFirst);
                hasAuthor = true;
            } else if (dAuthor) {
                recordAddition('author', dAuthor);
                hasAuthor = true;
            } else if (dLast) {
                recordAddition('last', dLast);
                hasAuthor = true;
            }
        }

        for (let ek = 0; ek < _TPL_ENRICH_KEYS.length; ek++) {
            const key = _TPL_ENRICH_KEYS[ek];
            if (_TPL_VENUE_KEYS.indexOf(key) !== -1 && hasVenue) continue;
            if (populated.has(key)) continue;
            if (key === 'pages' && populated.has('page')) continue;
            if (key === 'page' && populated.has('pages')) continue;
            if (key === 'year' && populated.has('date')) continue;
            if (key === 'date' && populated.has('year')) continue;

            const validVal = _tplValidateEnrichValue(key, donorParams[key]);
            if (!validVal) continue;
            recordAddition(key, validVal);
            if (_TPL_VENUE_KEYS.indexOf(key) !== -1) {
                hasVenue = true;
            }
        }
    }

    if (additions.length === 0) {
        return { content: rawMaster, enrichedFields: [] };
    }

    const slotEdits = [];
    const appendPairs = [];

    for (let i = 0; i < additions.length; i++) {
        const add = additions[i];
        const emptySlot = masterTpl.emptySlots[add.key];
        if (emptySlot) {
            slotEdits.push({
                start: emptySlot.valStart,
                end: emptySlot.valEnd,
                text: add.val
            });
        } else {
            appendPairs.push('|' + add.key + '=' + add.val);
        }
    }

    let updated = rawMaster;
    if (slotEdits.length > 0) {
        slotEdits.sort(function (a, b) { return b.start - a.start; });
        for (let se = 0; se < slotEdits.length; se++) {
            const edit = slotEdits[se];
            updated = updated.slice(0, edit.start) + edit.text + updated.slice(edit.end);
        }
    }

    if (appendPairs.length > 0) {
        const updatedTpl = parseCitationTemplateStructure(updated);
        const closeEnd = updatedTpl.templateEnd !== -1 ? updatedTpl.templateEnd : updated.lastIndexOf(CLOSE_TPL) + 2;
        const closeStart = closeEnd - 2;
        if (closeStart >= 0 && updated.startsWith(CLOSE_TPL, closeStart)) {
            let beforeClose = updated.slice(0, closeStart).replace(/\s+$/, '');
            if (beforeClose.endsWith('|')) {
                beforeClose = beforeClose.slice(0, -1).replace(/\s+$/, '');
            }
            const afterClose = updated.slice(closeEnd);
            updated = beforeClose + appendPairs.join('') + CLOSE_TPL + afterClose;
        }
    }

    return {
        content: updated,
        enrichedFields: enrichedFields
    };
}

// === Module: src/core/wikitextFixer.js ===
function isValidRefName(name) {
    if (typeof name !== 'string') return false;
    const trimmed = name.trim();
    return trimmed.length > 0 && !/^\d+$/.test(trimmed);
}

function generateRefNameFromTarget(targetKey, usedNamesExact, counterObj) {
    let prefix = 'ref';
    if (targetKey && typeof targetKey === 'string') {
        const cleanedKey = targetKey.replace(/^url:/i, '');
        const idPrefixMatch = cleanedKey.match(/^(doi|pmid|pmc|jstor|bibcode|arxiv|isbn):/i);
        if (idPrefixMatch) {
            prefix = idPrefixMatch[1].toLowerCase();
        } else {
            const withoutScheme = cleanedKey.replace(/^https?:\/\//i, '');
            const hostPart = withoutScheme.split('/')[0].split(':')[0].toLowerCase().replace(/^www\./, '');
            const parts = hostPart.split('.');
            if (parts.length > 0 && parts[0].length >= 2) {
                const cleanHost = parts[0].replace(/[^a-z0-9]/gi, '');
                if (cleanHost) prefix = cleanHost;
            }
        }
    }

    const counter = (counterObj && typeof counterObj === 'object') ? counterObj : { val: 0 };
    const used = usedNamesExact instanceof Set ? usedNamesExact : new Set();

    while (true) {
        counter.val++;
        const candidate = prefix + '_' + counter.val;
        if (!used.has(candidate)) {
            used.add(candidate);
            return candidate;
        }
    }
}

function _formatRefAttrValue(attrName, attrVal) {
    const q = String(attrVal).indexOf('"') !== -1 ? "'" : '"';
    return attrName + '=' + q + attrVal + q;
}

function _buildRefTagOpenAttrs(name, group, extraAttrsRaw) {
    const parts = [_formatRefAttrValue('name', name)];
    if (group) {
        parts.push(_formatRefAttrValue('group', group));
    }
    if (extraAttrsRaw) {
        parts.push(extraAttrsRaw);
    }
    return parts.join(' ');
}

function _buildFollowExtendsRefAttrs(name, group, followVal, extendsVal, extraAttrsRaw) {
    const parts = [];
    if (name) {
        parts.push(_formatRefAttrValue('name', name));
    }
    if (group) {
        parts.push(_formatRefAttrValue('group', group));
    }
    if (followVal) {
        parts.push(_formatRefAttrValue('follow', followVal));
    }
    if (extendsVal) {
        parts.push(_formatRefAttrValue('extends', extendsVal));
    }
    if (extraAttrsRaw) {
        parts.push(extraAttrsRaw);
    }
    return parts.join(' ');
}

function _applyTextReplacements(text, opsList) {
    if (!opsList || opsList.length === 0) return text;
    const sorted = opsList.slice().sort(function (a, b) {
        return a.start - b.start;
    });
    const safeOps = [];
    let lastEnd = -1;
    for (let i = 0; i < sorted.length; i++) {
        const op = sorted[i];
        if (op.start >= lastEnd && op.end <= text.length && op.start <= op.end) {
            safeOps.push(op);
            lastEnd = op.end;
        }
    }
    const out = [];
    let cursor = 0;
    for (let j = 0; j < safeOps.length; j++) {
        const op = safeOps[j];
        out.push(text.substring(cursor, op.start));
        out.push(op.text);
        cursor = op.end;
    }
    out.push(text.substring(cursor));
    return out.join('');
}

function _targetsMatchForClustering(baseRef, candRef) {
    const k1 = baseRef.clusterKey || canonicalClusterTargetKey(baseRef.targetKey);
    const k2 = candRef.clusterKey || canonicalClusterTargetKey(candRef.targetKey);
    return Boolean(k1 && k2 && k1 === k2);
}

function _normalizeRefContentForExactMatch(content) {
    const collapsed = String(content || '').replace(/\s+/g, ' ').trim();
    if (!collapsed) return '';
    const urlRe = /(?:https?:)?\/\/[^\s|<>"'\[\]{}]+/gi;
    let out = '';
    let lastIdx = 0;
    let m;
    while ((m = urlRe.exec(collapsed)) !== null) {
        if (m.index > lastIdx) {
            out += collapsed.slice(lastIdx, m.index).toLowerCase();
        }
        const rawUrl = m[0];
        const splitMatch = rawUrl.match(/^((?:https?:)?\/\/[^/?#]+)(.*)$/);
        if (splitMatch) {
            out += splitMatch[1].toLowerCase() + splitMatch[2];
        } else {
            out += rawUrl;
        }
        lastIdx = m.index + rawUrl.length;
    }
    if (lastIdx < collapsed.length) {
        out += collapsed.slice(lastIdx).toLowerCase();
    }
    return out;
}

/**
 * Identifies conflicting ref names (same case-sensitive group + name with differing definitions)
 * and records each key's active first full definition in document order (matching MediaWiki precedence).
 */
function _analyzeNameDefinitions(fullCandidateTokens) {
    const firstDefByKey = Object.create(null);
    const conflictedNames = new Set();

    for (let i = 0; i < fullCandidateTokens.length; i++) {
        const tk = fullCandidateTokens[i];
        if (tk.isSelfClosing || !tk.name || tk.follow || tk.extends) continue;
        const key = (tk.group || '') + '::' + tk.name;
        if (!firstDefByKey[key]) {
            firstDefByKey[key] = tk;
        } else {
            const first = firstDefByKey[key];
            const sameExact = first.normContent === tk.normContent &&
                ((!first.targetKey && !tk.targetKey) || _targetsMatchForClustering(first, tk));
            const sameTargetAndDiff = _targetsMatchForClustering(first, tk) && first.diffKey === tk.diffKey;
            if (!sameExact && !sameTargetAndDiff) {
                conflictedNames.add(key);
            }
        }
    }

    return {
        conflictedNames: conflictedNames,
        firstDefByKey: firstDefByKey
    };
}

function _scoreRefQuality(refObj, conflictedNamesSet) {
    return scoreCitationReferenceQuality(refObj, { conflictedNamesSet: conflictedNamesSet });
}

function _isSingleTopLevelHarvOrCiteTemplate(content) {
    // Allow trailing {{Dead link}} / punctuation after one citation or harv* template
    const cleaned = String(content || '')
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/\{\{\s*(?:(?:template|साँचा|सांचा)\s*:\s*)?(?:dead[_ ]?link|मृत[_ ]?कड़ी)(?:\|[^}]*)?\}\}/gi, ' ')
        .replace(/[.\s।,;]+$/, '')
        .trim();
    if (!cleaned.startsWith(OPEN_TPL) || !cleaned.endsWith(CLOSE_TPL)) return false;
    if (!/^\{\{\s*(?:(?:template|साँचा|सांचा)\s*:\s*)?(?:cite[\s_a-z0-9]*|citation|harv(?:nb|col|colnb|s|txt)?|उद्धरण|सन्दर्भ|संदर्भ|वेब\s+सन्दर्भ|वेब\s+संदर्भ|पुस्तक\s+सन्दर्भ|पुस्तक\s+संदर्भ|समाचार\s+सन्दर्भ|समाचार\s+संदर्भ|पत्रिका\s+सन्दर्भ|पत्रिका\s+संदर्भ)(?=[|\s}])/i.test(cleaned)) {
        return false;
    }
    const parsed = parseCitationTemplateStructure(cleaned);
    return parsed.found && parsed.balanced && parsed.isSingleTopLevel;
}

function _isSingleTopLevelCiteTemplate(content) {
    const parsed = parseCitationTemplateStructure(content);
    return parsed.found && parsed.balanced && parsed.isSingleTopLevel && (parsed.isStandardCite || isStandardCitationTemplateName(parsed.templateName));
}

function _enrichMasterTemplateContentWithMeta(masterContent, cluster, conflictedNamesSet) {
    return enrichCanonicalCitationTemplate(masterContent, cluster, { conflictedNamesSet: conflictedNamesSet });
}

function _enrichMasterTemplateContent(masterContent, cluster) {
    return _enrichMasterTemplateContentWithMeta(masterContent, cluster, null).content;
}

function _buildRTemplateRenameOps(wikitext, ignoredRanges, renamedOldRefInfoMap) {
    const ops = [];
    if (!renamedOldRefInfoMap || Object.keys(renamedOldRefInfoMap).length === 0) {
        return ops;
    }

    const rStartRe = /\{\{\s*(?:(?:template|साँचा|सांचा)\s*:\s*)?r(?=\s*\|)/gi;
    let m;
    while ((m = rStartRe.exec(wikitext)) !== null) {
        if (getRangeContaining(m.index, ignoredRanges)) continue;
        if (m.index > 0 && wikitext.charAt(m.index - 1) === '{') continue;

        let depth = 0;
        let linkDepth = 0;
        let cursor = m.index;
        let endBraces = -1;
        let inComment = false;
        const pipePositions = [];

        while (cursor < wikitext.length - 1) {
            if (inComment) {
                if (wikitext.startsWith('-->', cursor)) {
                    inComment = false;
                    cursor += 3;
                } else {
                    cursor++;
                }
                continue;
            }
            const ign = getRangeContaining(cursor, ignoredRanges);
            if (ign) {
                cursor = ign.end;
                continue;
            }
            if (wikitext.startsWith('<!--', cursor)) {
                inComment = true;
                cursor += 4;
                continue;
            }
            if (wikitext.startsWith(OPEN_TPL, cursor)) {
                depth++;
                cursor += 2;
                continue;
            }
            if (wikitext.startsWith(CLOSE_TPL, cursor)) {
                depth--;
                cursor += 2;
                if (depth === 0) {
                    endBraces = cursor;
                    break;
                }
                continue;
            }
            if (wikitext.startsWith('[[', cursor)) {
                linkDepth++;
                cursor += 2;
                continue;
            }
            if (wikitext.startsWith(']]', cursor)) {
                if (linkDepth > 0) linkDepth--;
                cursor += 2;
                continue;
            }
            if (wikitext.charAt(cursor) === '|' && depth === 1 && linkDepth === 0) {
                pipePositions.push(cursor);
            }
            cursor++;
        }

        if (endBraces === -1 || pipePositions.length === 0) continue;

        // First scan named args to determine exact group (group=, grp=, g=) and existing page params
        let rGroup = '';
        const namedParams = new Set();
        const argSegments = [];
        for (let p = 0; p < pipePositions.length; p++) {
            const segStart = pipePositions[p] + 1;
            const segEnd = (p + 1 < pipePositions.length) ? pipePositions[p + 1] : (endBraces - 2);
            const rawArg = wikitext.slice(segStart, segEnd);
            argSegments.push({ start: segStart, end: segEnd, raw: rawArg });

            const eqIdx = rawArg.indexOf('=');
            if (eqIdx !== -1) {
                const pName = rawArg.slice(0, eqIdx).trim().toLowerCase();
                namedParams.add(pName);
                if (pName === 'group' || pName === 'grp' || pName === 'g') {
                    const pVal = rawArg.slice(eqIdx + 1).trim().replace(/^(['"])(.*)\1$/, '$2').trim();
                    rGroup = pVal;
                }
            }
        }

        function hasExplicitPageForSlot(slotNum) {
            if (slotNum === 1 && (
                namedParams.has('p') || namedParams.has('pp') || namedParams.has('page') ||
                namedParams.has('pages') || namedParams.has('at') || namedParams.has('loc')
            )) {
                return true;
            }
            const s = String(slotNum);
            return (
                namedParams.has('p' + s) || namedParams.has('pp' + s) || namedParams.has('page' + s) ||
                namedParams.has('pages' + s) || namedParams.has('at' + s) || namedParams.has('loc' + s)
            );
        }

        let autoSlot = 0;
        let positionalRefCount = 0;
        const pendingRpSlots = [];

        for (let p = 0; p < argSegments.length; p++) {
            const seg = argSegments[p];
            const rawArg = seg.raw;
            const eqIdx = rawArg.indexOf('=');
            let valueOffset = 0;
            let valRaw = rawArg;
            let slotNum = 0;

            if (eqIdx !== -1) {
                const pName = rawArg.slice(0, eqIdx).trim().toLowerCase();
                if (!/^[1-9]$/.test(pName)) continue;
                slotNum = parseInt(pName, 10);
                valueOffset = eqIdx + 1;
                valRaw = rawArg.slice(valueOffset);
            } else {
                autoSlot++;
                slotNum = autoSlot;
            }

            const trimmedVal = valRaw.trim();
            if (!trimmedVal) continue;
            positionalRefCount++;
            const quoteMatch = trimmedVal.match(/^(['"])([\s\S]*)\1$/);
            const innerName = (quoteMatch ? quoteMatch[2] : trimmedVal).trim();
            const mapKey = rGroup + '::' + innerName;

            if (innerName && Object.prototype.hasOwnProperty.call(renamedOldRefInfoMap, mapKey)) {
                const rawEntry = renamedOldRefInfoMap[mapKey];
                const info = (typeof rawEntry === 'string')
                    ? { targetName: rawEntry, rpPageText: '' }
                    : rawEntry;
                if (info && info.targetName && info.targetName !== innerName) {
                    const relIdx = valRaw.indexOf(trimmedVal);
                    const leadWs = valRaw.slice(0, relIdx);
                    const trailWs = valRaw.slice(relIdx + trimmedVal.length);
                    const rewrittenVal = quoteMatch ? (quoteMatch[1] + info.targetName + quoteMatch[1]) : info.targetName;
                    ops.push({
                        start: seg.start + valueOffset,
                        end: seg.end,
                        text: leadWs + rewrittenVal + trailWs
                    });
                }
                if (
                    info &&
                    info.rpPageText &&
                    _isSafeRpPageText(info.rpPageText) &&
                    !hasExplicitPageForSlot(slotNum)
                ) {
                    pendingRpSlots.push({ slot: slotNum, page: info.rpPageText });
                }
            }
        }

        if (pendingRpSlots.length > 0 && !_hasImmediatelyFollowingRp(wikitext, endBraces)) {
            if (positionalRefCount === 1 && pendingRpSlots.length === 1) {
                ops.push({
                    start: endBraces,
                    end: endBraces,
                    text: '{{rp|' + pendingRpSlots[0].page + '}}'
                });
            } else {
                const addedParams = pendingRpSlots.map(function (s) {
                    return '|p' + s.slot + '=' + s.page;
                }).join('');
                const insertPos = endBraces - 2;
                const lastOp = ops.length > 0 ? ops[ops.length - 1] : null;
                if (lastOp && lastOp.end === insertPos) {
                    lastOp.text += addedParams;
                } else {
                    ops.push({
                        start: insertPos,
                        end: insertPos,
                        text: addedParams
                    });
                }
            }
        }
    }

    return ops;
}

const _RP_FOLLOW_RE = /^[ \t\u00A0\u2000-\u200D\uFEFF]*(?:<!--[\s\S]*?-->[ \t\u00A0\u2000-\u200D\uFEFF]*)*\{\{\s*(?:(?:template|साँचा|सांचा)\s*:\s*)?(?:rp|rps|r\/p|pn|page[_ ]?needed|पृष्ठ(?:[_ ]?चाहिए)?|full[_ ]?citation[_ ]?needed|clarify|failed[_ ]?verification|fv)(?=[\s|}])/i;

function _hasImmediatelyFollowingRp(wikitext, afterRefPos) {
    const slice = wikitext.slice(afterRefPos, afterRefPos + 120);
    return _RP_FOLLOW_RE.test(slice);
}

function _computeClusterMinSimPct(cluster) {
    if (!Array.isArray(cluster) || cluster.length < 2) return 100;
    let minPair = 100;
    for (let i = 0; i < cluster.length; i++) {
        for (let j = i + 1; j < cluster.length; j++) {
            const sim = calculateSimilarityPct(cluster[i].normContent, cluster[j].normContent);
            if (sim < minPair) minPair = sim;
        }
    }
    return minPair;
}

function _isSafeRpPageText(pageRangeText) {
    if (!pageRangeText) return true;
    const txt = String(pageRangeText).trim();
    if (!txt || txt.length > 35) return false;
    if (/[<>\[\]{}|="']|(?:https?:)?\/\//i.test(txt)) return false;
    if (!/(?:\d|[\u0966-\u096F]|^(?:[ivxlcdm]+(?:\s*[–—\-]\s*[ivxlcdm]+)?)$)/i.test(txt)) return false;
    return true;
}

function _extractJoinedParamForRpGuard(content, paramNames) {
    const vals = extractBalancedParamValue(content || '', paramNames);
    return vals.length > 0 ? vals.join(' ').replace(/\s+/g, ' ').trim().toLowerCase() : '';
}

function _extractRefPubYearForRpGuard(content) {
    const vals = extractBalancedParamValue(content || '', ['year', 'date', 'edition', 'संस्करण']);
    if (!vals.length) return '';
    const yr = vals[0].match(/\b(1[89]\d{2}|20\d{2})\b/);
    if (yr) return yr[1];
    return vals[0].replace(/\s+/g, ' ').trim().toLowerCase();
}

function _tokensOrSimCompatibleForRp(v1, v2, minPct) {
    if (!v1 || !v2 || v1 === v2) return true;
    const t1 = v1.split(/[\s,;.&()]+/).filter(function (w) { return w.length >= 2; });
    const t2 = v2.split(/[\s,;.&()]+/).filter(function (w) { return w.length >= 2; });
    for (let i = 0; i < t1.length; i++) {
        if (t2.indexOf(t1[i]) !== -1) return true;
    }
    return calculateSimilarityPct(v1, v2, minPct) >= minPct;
}

function _isSameWorkAndEditionForRp(baseRef, candRef) {
    if (!baseRef.pageRangeText && !candRef.pageRangeText) return false;
    if (!_isSafeRpPageText(baseRef.pageRangeText) || !_isSafeRpPageText(candRef.pageRangeText)) {
        return false;
    }
    const y1 = _extractRefPubYearForRpGuard(baseRef.content);
    const y2 = _extractRefPubYearForRpGuard(candRef.content);
    if (y1 && y2 && y1 !== y2) {
        return false;
    }
    const t1 = _extractJoinedParamForRpGuard(baseRef.content, ['title', 'शीर्षक']);
    const t2 = _extractJoinedParamForRpGuard(candRef.content, ['title', 'शीर्षक']);
    if (t1 && t2 && t1 !== t2 && calculateSimilarityPct(t1, t2, 55) < 55) {
        return false;
    }
    const a1 = _extractJoinedParamForRpGuard(baseRef.content, ['last', 'last1', 'author', 'author1', 'editor', 'editor1', 'लेखक']);
    const a2 = _extractJoinedParamForRpGuard(candRef.content, ['last', 'last1', 'author', 'author1', 'editor', 'editor1', 'लेखक']);
    if (!_tokensOrSimCompatibleForRp(a1, a2, 55)) {
        return false;
    }
    const pub1 = _extractJoinedParamForRpGuard(baseRef.content, ['journal', 'newspaper', 'magazine', 'work', 'website', 'पत्रिका']);
    const pub2 = _extractJoinedParamForRpGuard(candRef.content, ['journal', 'newspaper', 'magazine', 'work', 'website', 'पत्रिका']);
    if (!_tokensOrSimCompatibleForRp(pub1, pub2, 60)) {
        return false;
    }
    return true;
}

function _getLazyStrippedNorm(refObj) {
    if (refObj.strippedNorm === undefined) {
        refObj.strippedNorm = _normalizeRefContentForExactMatch(stripPageLocatorsForRp(refObj.content));
    }
    return refObj.strippedNorm;
}

function _getLazyIsSingleCiteOrHarv(refObj) {
    if (refObj.isSingleCiteOrHarv === undefined) {
        refObj.isSingleCiteOrHarv = _isSingleTopLevelHarvOrCiteTemplate(refObj.content);
    }
    return refObj.isSingleCiteOrHarv;
}

function _getLazyTplStruct(refObj) {
    if (refObj._tplStruct === undefined) {
        refObj._tplStruct = parseCitationTemplateStructure(refObj.content);
    }
    return refObj._tplStruct;
}

function _toComparableCitePlainText(rawStr) {
    return String(rawStr || '')
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/&nbsp;|&#160;/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, '$1')
        .replace(/''+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function _meetsSimilarityWithReorderedTemplateSupport(baseRef, candRef, requiredSim) {
    if (requiredSim <= 0) return true;
    const charSim = calculateSimilarityPct(baseRef.normContent, candRef.normContent, requiredSim);
    if (charSim >= requiredSim) return true;

    const bTpl = _getLazyTplStruct(baseRef);
    const cTpl = _getLazyTplStruct(candRef);
    if (bTpl.found && bTpl.balanced && bTpl.isStandardCite && cTpl.found && cTpl.balanced && cTpl.isStandardCite) {
        const bt = (bTpl.params.title || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const ct = (cTpl.params.title || '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (bt && ct && bt === ct) {
            return calculateTokenSimilarityPct(baseRef.normContent, candRef.normContent) >= requiredSim;
        }
    }

    const _CS1_HTML_CITE_RE = /<\s*cite\b[^>]*(?:\bdata-ve-ignore\b|\bclass\s*=\s*(?:"[^"]*\b(?:citation|cs1|cs2)\b[^"]*"|'[^']*\b(?:citation|cs1|cs2)\b[^']*')|\bid\s*=\s*(?:"CITEREF|'CITEREF|CITEREF))/i;
    const baseIsTpl = bTpl.found && bTpl.isStandardCite;
    const candIsTpl = cTpl.found && cTpl.isStandardCite;
    const baseIsCs1Html = _CS1_HTML_CITE_RE.test(baseRef.content);
    const candIsCs1Html = _CS1_HTML_CITE_RE.test(candRef.content);
    if ((baseIsTpl && candIsCs1Html) || (candIsTpl && baseIsCs1Html) || (baseIsCs1Html && candIsCs1Html)) {
        const aTxt = baseIsTpl
            ? Object.keys(bTpl.params).map(function (k) { return bTpl.params[k]; }).join(' ')
            : _toComparableCitePlainText(baseRef.content);
        const bTxt = candIsTpl
            ? Object.keys(cTpl.params).map(function (k) { return cTpl.params[k]; }).join(' ')
            : _toComparableCitePlainText(candRef.content);
        if (calculateTokenSimilarityPct(aTxt, bTxt) >= requiredSim) {
            return true;
        }
    }
    return false;
}

function _areRefsCompatibleForClustering(baseRef, candRef, criteria, minSim, useRpTemplate) {
    if (baseRef.group !== candRef.group) return { match: false, rpNeeded: false };

    if (
        baseRef.normContent === candRef.normContent &&
        ((!baseRef.targetKey && !candRef.targetKey) || _targetsMatchForClustering(baseRef, candRef))
    ) {
        return { match: true, rpNeeded: false };
    }

    if (criteria !== 'url_and_sim') {
        return { match: false, rpNeeded: false };
    }

    // Never merge composite/bundled multi-source citations with single citations or via {{rp}}
    if (baseRef.isComposite || candRef.isComposite) {
        if (
            baseRef.isComposite &&
            candRef.isComposite &&
            baseRef.diffKey === candRef.diffKey &&
            _targetsMatchForClustering(baseRef, candRef)
        ) {
            const reqComposite = Math.max(minSim, 80);
            if (calculateSimilarityPct(baseRef.normContent, candRef.normContent, reqComposite) >= reqComposite) {
                return { match: true, rpNeeded: false };
            }
        }
        return { match: false, rpNeeded: false };
    }

    if (_targetsMatchForClustering(baseRef, candRef)) {
        const exactDiff = (baseRef.diffKey === candRef.diffKey);
        if (exactDiff) {
            const requiredSim = baseRef.isGenericRoot ? Math.max(minSim, 80) : minSim;
            if (_meetsSimilarityWithReorderedTemplateSupport(baseRef, candRef, requiredSim)) {
                return { match: true, rpNeeded: false };
            }
            return { match: false, rpNeeded: false };
        }

        const rpCompatible = Boolean(useRpTemplate) &&
            !baseRef.hasNestedPageMarkup &&
            !candRef.hasNestedPageMarkup &&
            baseRef.nonPageDiffKey === candRef.nonPageDiffKey &&
            _isSameWorkAndEditionForRp(baseRef, candRef);

        if (rpCompatible) {
            const bothSingleTpl = _getLazyIsSingleCiteOrHarv(baseRef) && _getLazyIsSingleCiteOrHarv(candRef);
            const sBase = _getLazyStrippedNorm(baseRef);
            const sCand = _getLazyStrippedNorm(candRef);
            if (bothSingleTpl) {
                const reqSim = baseRef.isGenericRoot ? Math.max(minSim, 80) : minSim;
                if (reqSim <= 0 || calculateSimilarityPct(sBase, sCand, reqSim) >= reqSim) {
                    return { match: true, rpNeeded: true };
                }
            } else {
                const reqProseSim = Math.max(minSim, 80);
                if (
                    sBase &&
                    sCand &&
                    calculateSimilarityPct(sBase, sCand, reqProseSim) >= reqProseSim
                ) {
                    return { match: true, rpNeeded: true };
                }
            }
        }
        return { match: false, rpNeeded: false };
    }

    // Target-less identical citation/harv templates differing only by page numbers (only in opt-in {{rp}} mode)
    if (
        useRpTemplate &&
        !baseRef.targetKey &&
        !candRef.targetKey &&
        !baseRef.isWikipediaPrimary &&
        !candRef.isWikipediaPrimary &&
        !baseRef.hasNestedPageMarkup &&
        !candRef.hasNestedPageMarkup &&
        baseRef.nonPageDiffKey === candRef.nonPageDiffKey &&
        baseRef.diffKey !== candRef.diffKey &&
        (baseRef.pageRangeText || candRef.pageRangeText) &&
        _getLazyIsSingleCiteOrHarv(baseRef) &&
        _getLazyIsSingleCiteOrHarv(candRef)
    ) {
        const sBase = _getLazyStrippedNorm(baseRef);
        const sCand = _getLazyStrippedNorm(candRef);
        if (sBase && sCand && sBase.length >= 15 && _isSameWorkAndEditionForRp(baseRef, candRef)) {
            const reqTplSim = Math.max(minSim, 90);
            if (
                sBase === sCand ||
                calculateSimilarityPct(sBase, sCand, reqTplSim) >= reqTplSim
            ) {
                return { match: true, rpNeeded: true };
            }
        }
    }

    return { match: false, rpNeeded: false };
}

function _hasUnresolvedDuplicateRefs(wikitext, useRpTemplate) {
    const ignored = getIgnoredRanges(wikitext);
    const ldr = getLdrRanges(wikitext, ignored);
    const tokens = parseRefTokensSafely(wikitext, ignored, ldr);
    const inlineRefs = [];
    const ldrNamedRefs = [];

    for (let i = 0; i < tokens.length; i++) {
        const tk = tokens[i];
        if (tk.isSelfClosing || tk.follow || tk.extends || !tk.content) continue;
        const effectiveContent = !tk.isInsideLDR ? stripRedundantCitationHtmlEcho(tk.content).content : tk.content;
        if (isShorthandBackRef(effectiveContent)) continue;
        const target = extractPrimaryTargetFromWikitext(effectiveContent);
        if (target.isWikipediaPrimary) continue;
        const bd = extractDiffBreakdown(effectiveContent);

        const item = {
            name: tk.name || '',
            group: tk.group || '',
            content: effectiveContent,
            normContent: _normalizeRefContentForExactMatch(effectiveContent),
            targetKey: target.key,
            clusterKey: canonicalClusterTargetKey(target.key),
            isGenericRoot: target.isGenericRoot,
            isWikipediaPrimary: target.isWikipediaPrimary,
            isComposite: isCompositeCitationWikitext(effectiveContent),
            diffKey: bd.fullDiffKey,
            nonPageDiffKey: bd.nonPageDiffKey,
            pageRangeText: bd.pageRangeText,
            hasNestedPageMarkup: bd.hasNestedPageMarkup
        };

        if (tk.isInsideLDR) {
            if (tk.name) ldrNamedRefs.push(item);
        } else {
            inlineRefs.push(item);
        }
    }

    for (let i = 0; i < inlineRefs.length; i++) {
        const a = inlineRefs[i];
        for (let j = i + 1; j < inlineRefs.length; j++) {
            if (_areRefsCompatibleForClustering(a, inlineRefs[j], 'url_and_sim', 0, useRpTemplate).match) {
                return true;
            }
        }
        for (let k = 0; k < ldrNamedRefs.length; k++) {
            const ldrCand = ldrNamedRefs[k];
            const res = _areRefsCompatibleForClustering(ldrCand, a, 'url_and_sim', 0, useRpTemplate);
            if (res.match && !(res.rpNeeded && ldrCand.diffKey !== ldrCand.nonPageDiffKey)) {
                return true;
            }
        }
    }

    return false;
}

function consolidateDuplicateRefsInWikitext(wikitext, matchCriteria, minSimilarityPct, removeTemplateFlag, options) {
    const opts = (options && typeof options === 'object') ? options : {};
    const useRpTemplate = Boolean(opts.useRpTemplate);
    const matchLdr = opts.matchLdr !== false;
    const selectedSet = Array.isArray(opts.selectedClusterIndices)
        ? new Set(opts.selectedClusterIndices)
        : null;

    const criteria = matchCriteria || 'url_and_sim';
    const minSim = (typeof minSimilarityPct === 'number' && !isNaN(minSimilarityPct)) ? minSimilarityPct : 0;

    if (!wikitext || typeof wikitext !== 'string') {
        return {
            changed: false,
            mergedCount: 0,
            groupsCount: 0,
            collapsedRepeatCount: 0,
            cleanedCiteEchoCount: 0,
            skippedWikipediaRefs: 0,
            hasRemainingDuplicates: false,
            templateRemoved: false,
            removedTemplates: [],
            newWikitext: wikitext,
            details: []
        };
    }

    const ignoredRanges = getIgnoredRanges(wikitext);
    const ldrRanges = getLdrRanges(wikitext, ignoredRanges);
    const rawTokens = parseRefTokensSafely(wikitext, ignoredRanges, ldrRanges);

    const usedNamesExact = new Set();
    let skippedWikipediaRefs = 0;
    const refTokens = [];

    for (let idx = 0; idx < rawTokens.length; idx++) {
        const rawTk = rawTokens[idx];
        if (rawTk.name) {
            usedNamesExact.add(rawTk.name);
        }

        if (rawTk.isSelfClosing) {
            refTokens.push(rawTk);
        } else {
            const citeEchoRes = (!rawTk.isInsideLDR && !rawTk.follow && !rawTk.extends && rawTk.content)
                ? stripRedundantCitationHtmlEcho(rawTk.content)
                : { content: rawTk.content, changed: false, removedCount: 0 };
            const effectiveContent = citeEchoRes.content;
            const target = extractPrimaryTargetFromWikitext(effectiveContent);
            if (target.isWikipediaPrimary) {
                skippedWikipediaRefs++;
            }

            const normContent = _normalizeRefContentForExactMatch(effectiveContent);
            const bd = extractDiffBreakdown(effectiveContent);

            refTokens.push({
                start: rawTk.start,
                end: rawTk.end,
                isSelfClosing: false,
                isInsideLDR: rawTk.isInsideLDR,
                ldrRangeId: rawTk.ldrRangeId,
                isWikipediaPrimary: target.isWikipediaPrimary,
                isComposite: isCompositeCitationWikitext(effectiveContent),
                name: rawTk.name,
                group: rawTk.group,
                follow: rawTk.follow,
                extends: rawTk.extends,
                extraAttrsRaw: rawTk.extraAttrsRaw,
                content: effectiveContent,
                rawContent: rawTk.content,
                hasCiteEcho: Boolean(citeEchoRes.changed),
                normContent: normContent,
                primaryUrl: target.url,
                targetKey: target.key,
                clusterKey: canonicalClusterTargetKey(target.key),
                targetKind: target.kind,
                isGenericRoot: target.isGenericRoot,
                diffKey: bd.fullDiffKey,
                nonPageDiffKey: bd.nonPageDiffKey,
                pageRangeText: bd.pageRangeText,
                hasNestedPageMarkup: bd.hasNestedPageMarkup,
                fullRaw: rawTk.fullRaw
            });
        }
    }

    const nameDefAnalysis = _analyzeNameDefinitions(
        refTokens.filter(function (t) {
            return !t.isSelfClosing && !t.follow && !t.extends && t.content && t.content.length > 0;
        })
    );
    const conflictedNamesSet = nameDefAnalysis.conflictedNames;
    const firstDefByKey = nameDefAnalysis.firstDefByKey;

    const ldrNamedRefs = [];
    if (matchLdr) {
        for (let i = 0; i < refTokens.length; i++) {
            const t = refTokens[i];
            if (
                !t.isSelfClosing &&
                t.isInsideLDR &&
                t.name &&
                !t.follow &&
                !t.extends &&
                t.content.length > 0 &&
                !t.isWikipediaPrimary &&
                !isShorthandBackRef(t.content) &&
                isValidRefName(t.name) &&
                !conflictedNamesSet.has((t.group || '') + '::' + t.name)
            ) {
                ldrNamedRefs.push(t);
            }
        }
    }

    // Exclude self-closing, LDR, follow/extends, empty, wikipedia.org primary, and shorthand back-refs from inline clusters
    const fullRefs = refTokens.filter(function (t) {
        return !t.isSelfClosing &&
            !t.isInsideLDR &&
            !t.follow &&
            !t.extends &&
            t.content.length > 0 &&
            !t.isWikipediaPrimary &&
            !isShorthandBackRef(t.content);
    });

    function checkPairMatch(baseRef, candRef) {
        return _areRefsCompatibleForClustering(baseRef, candRef, criteria, minSim, useRpTemplate);
    }

    const assignedCluster = new Array(fullRefs.length).fill(-1);
    const clusters = [];

    for (let i = 0; i < fullRefs.length; i++) {
        if (assignedCluster[i] !== -1) continue;
        const baseRef = fullRefs[i];
        const currentCluster = [baseRef];
        assignedCluster[i] = clusters.length;
        let usesRp = false;

        for (let j = i + 1; j < fullRefs.length; j++) {
            if (assignedCluster[j] !== -1) continue;
            const candRef = fullRefs[j];
            const mRes = checkPairMatch(baseRef, candRef);
            if (mRes.match) {
                if (mRes.rpNeeded) usesRp = true;
                currentCluster.push(candRef);
                assignedCluster[j] = clusters.length;
            }
        }

        // Check if this inline ref/cluster matches an existing named LDR definition (without modifying the LDR block)
        let matchedLdrRef = null;
        if (matchLdr && ldrNamedRefs.length > 0) {
            for (let lIdx = 0; lIdx < ldrNamedRefs.length; lIdx++) {
                const ldrCand = ldrNamedRefs[lIdx];
                const ldrMatch = checkPairMatch(ldrCand, baseRef);
                if (!ldrMatch.match) continue;
                // Allow {{rp}} against a read-only LDR anchor only if the LDR definition has no page locator of its own
                if (ldrMatch.rpNeeded && ldrCand.diffKey !== ldrCand.nonPageDiffKey) continue;
                matchedLdrRef = ldrCand;
                if (ldrMatch.rpNeeded) usesRp = true;
                break;
            }
        }

        if (currentCluster.length > 1 || matchedLdrRef !== null) {
            clusters.push({
                members: currentCluster,
                isRpCluster: usesRp,
                ldrAnchor: matchedLdrRef
            });
        }
    }

    const replacementsMap = new Map();
    const renamedOldRefInfoMap = Object.create(null);
    const deselectedClusterStarts = new Set();
    const nameCounter = { val: 0 };
    let mergedCount = 0;
    let activeGroupsCount = 0;
    let cleanedCiteEchoCount = 0;
    const detailsList = [];

    for (let c = 0; c < clusters.length; c++) {
        const clusterObj = clusters[c];
        const cluster = clusterObj.members;
        const clusterGroup = cluster[0].group || '';
        const ldrAnchor = clusterObj.ldrAnchor;
        const isSelected = !selectedSet || selectedSet.has(c);

        // Select highest-quality canonical reference in the cluster first (tie-break: earliest)
        let bestRef = cluster[0];
        let bestScore = _scoreRefQuality(bestRef, conflictedNamesSet);
        for (let b = 1; b < cluster.length; b++) {
            const candScore = _scoreRefQuality(cluster[b], conflictedNamesSet);
            if (candScore > bestScore) {
                bestRef = cluster[b];
                bestScore = candScore;
            }
        }

        // Multi-pass canonical name selection:
        // 1) LDR anchor -> 2) bestRef's meaningful non-conflicted name -> 3) cluster meaningful name
        // -> 4) bestRef/cluster valid non-integer auto-name -> 5) generated target slug
        let chosenName = ldrAnchor ? ldrAnchor.name : '';
        const isUsableClusterName = function (candName) {
            return isValidRefName(candName) && !conflictedNamesSet.has(clusterGroup + '::' + candName);
        };
        if (!chosenName && isUsableClusterName(bestRef.name) && isMeaningfulUserRefName(bestRef.name)) {
            chosenName = bestRef.name;
        }
        if (!chosenName) {
            for (let m = 0; m < cluster.length; m++) {
                if (isUsableClusterName(cluster[m].name) && isMeaningfulUserRefName(cluster[m].name)) {
                    chosenName = cluster[m].name;
                    break;
                }
            }
        }
        if (!chosenName && isUsableClusterName(bestRef.name)) {
            chosenName = bestRef.name;
        }
        if (!chosenName) {
            for (let m = 0; m < cluster.length; m++) {
                if (isUsableClusterName(cluster[m].name)) {
                    chosenName = cluster[m].name;
                    break;
                }
            }
        }
        if (!chosenName) {
            chosenName = generateRefNameFromTarget(bestRef.targetKey || cluster[0].targetKey, usedNamesExact, nameCounter);
        }

        const enrichRes = ldrAnchor
            ? { content: '', enrichedFields: [] }
            : _enrichMasterTemplateContentWithMeta(bestRef.content, cluster, conflictedNamesSet);
        const clusterMinSim = _computeClusterMinSimPct(cluster);

        detailsList.push({
            clusterIndex: c,
            selected: isSelected,
            refName: chosenName,
            url: bestRef.primaryUrl || cluster[0].primaryUrl || bestRef.targetKey || cluster[0].targetKey || '(समान पाठ सन्दर्भ)',
            count: ldrAnchor ? (cluster.length + 1) : cluster.length,
            minSimPct: clusterMinSim,
            isRpCluster: clusterObj.isRpCluster,
            isLdrMatch: Boolean(ldrAnchor),
            canonicalUpgraded: !ldrAnchor && bestRef !== cluster[0],
            cleanedCiteEcho: !ldrAnchor && Boolean(bestRef.hasCiteEcho || cluster[0].hasCiteEcho),
            enrichedFields: enrichRes.enrichedFields.slice()
        });

        if (!isSelected) {
            for (let m = 0; m < cluster.length; m++) {
                deselectedClusterStarts.add(cluster[m].start);
            }
            continue;
        }
        activeGroupsCount++;

        function getMemberRpPage(member) {
            if (
                !clusterObj.isRpCluster ||
                !member ||
                !member.pageRangeText ||
                !_isSafeRpPageText(member.pageRangeText)
            ) {
                return '';
            }
            return member.pageRangeText;
        }

        function buildMemberRpSuffix(member) {
            const rpPage = getMemberRpPage(member);
            if (!rpPage || _hasImmediatelyFollowingRp(wikitext, member.end)) {
                return '';
            }
            return '{{rp|' + rpPage + '}}';
        }

        // Pass 2: record all distinct old names (including active first definitions of conflicted names)
        // along with per-definition page ranges so pre-existing self-closing/{{r}} calls never lose pages or orphan
        for (let m = 0; m < cluster.length; m++) {
            const member = cluster[m];
            const oldName = member.name;
            if (!oldName) continue;
            const tkKey = clusterGroup + '::' + oldName;
            const rpPageText = getMemberRpPage(member);

            if (conflictedNamesSet.has(tkKey)) {
                // Only remap a conflicted name if its active first definition was rewritten under a non-conflicted name
                if (firstDefByKey[tkKey] === member && chosenName !== oldName) {
                    renamedOldRefInfoMap[tkKey] = {
                        targetName: chosenName,
                        rpPageText: rpPageText
                    };
                }
                continue;
            }

            if ((oldName !== chosenName || rpPageText) && !Object.prototype.hasOwnProperty.call(renamedOldRefInfoMap, tkKey)) {
                renamedOldRefInfoMap[tkKey] = {
                    targetName: chosenName,
                    rpPageText: rpPageText
                };
            }
        }

        if (ldrAnchor) {
            const selfClosingAttrs = _buildRefTagOpenAttrs(chosenName, clusterGroup, '');
            const selfClosingTag = '<ref ' + selfClosingAttrs + ' />';
            for (let s = 0; s < cluster.length; s++) {
                const dupSelfAttrs = _buildRefTagOpenAttrs(chosenName, clusterGroup, cluster[s].extraAttrsRaw);
                const dupSelfTag = '<ref ' + dupSelfAttrs + ' />';
                const baseSelf = cluster[s].extraAttrsRaw ? dupSelfTag : selfClosingTag;
                replacementsMap.set(cluster[s].start, {
                    start: cluster[s].start,
                    end: cluster[s].end,
                    text: baseSelf + buildMemberRpSuffix(cluster[s])
                });
                mergedCount++;
            }
            continue;
        }

        let masterContent = enrichRes.content;
        if (clusterObj.isRpCluster) {
            masterContent = stripPageLocatorsForRp(masterContent);
        }
        if (bestRef.hasCiteEcho || cluster[0].hasCiteEcho) {
            cleanedCiteEchoCount++;
        }

        const masterAttrs = _buildRefTagOpenAttrs(chosenName, clusterGroup, cluster[0].extraAttrsRaw || bestRef.extraAttrsRaw);
        const masterTag = '<ref ' + masterAttrs + '>' + masterContent + '</ref>' + buildMemberRpSuffix(cluster[0]);

        const selfClosingAttrs = _buildRefTagOpenAttrs(chosenName, clusterGroup, '');
        const selfClosingTagBase = '<ref ' + selfClosingAttrs + ' />';

        if (cluster[0].fullRaw !== masterTag) {
            replacementsMap.set(cluster[0].start, {
                start: cluster[0].start,
                end: cluster[0].end,
                text: masterTag
            });
        }

        for (let s = 1; s < cluster.length; s++) {
            const dupSelfAttrs = _buildRefTagOpenAttrs(chosenName, clusterGroup, cluster[s].extraAttrsRaw);
            const dupSelfBase = cluster[s].extraAttrsRaw ? ('<ref ' + dupSelfAttrs + ' />') : selfClosingTagBase;
            replacementsMap.set(cluster[s].start, {
                start: cluster[s].start,
                end: cluster[s].end,
                text: dupSelfBase + buildMemberRpSuffix(cluster[s])
            });
            mergedCount++;
        }
    }

    // Also strip redundant CS1/VE `<cite ...>...</cite>` HTML echoes inside standalone non-clustered <ref> tags
    if (opts.cleanCiteEcho !== false) {
        for (let tIdx = 0; tIdx < refTokens.length; tIdx++) {
            const tk = refTokens[tIdx];
            if (
                tk.isSelfClosing ||
                tk.isInsideLDR ||
                tk.follow ||
                tk.extends ||
                !tk.hasCiteEcho ||
                replacementsMap.has(tk.start) ||
                deselectedClusterStarts.has(tk.start)
            ) {
                continue;
            }
            const openEnd = tk.fullRaw ? tk.fullRaw.indexOf('>') : -1;
            if (openEnd !== -1 && /<\/\s*ref\s*>$/i.test(tk.fullRaw)) {
                replacementsMap.set(tk.start, {
                    start: tk.start,
                    end: tk.end,
                    text: tk.fullRaw.slice(0, openEnd + 1) + tk.content + '</ref>'
                });
                cleanedCiteEchoCount++;
            }
        }
    }

    // Remap pre-existing self-closing refs and follow/extends chains in the same case-sensitive group
    for (let tIdx = 0; tIdx < refTokens.length; tIdx++) {
        const tk = refTokens[tIdx];
        const tkGroup = tk.group || '';
        if (tk.isSelfClosing && !tk.isInsideLDR && tk.name && !tk.follow && !tk.extends) {
            const tkKey = tkGroup + '::' + tk.name;
            if (Object.prototype.hasOwnProperty.call(renamedOldRefInfoMap, tkKey)) {
                const remapInfo = renamedOldRefInfoMap[tkKey];
                const targetName = remapInfo.targetName;
                const scRpSuffix = (
                    remapInfo.rpPageText &&
                    _isSafeRpPageText(remapInfo.rpPageText) &&
                    !_hasImmediatelyFollowingRp(wikitext, tk.end)
                ) ? ('{{rp|' + remapInfo.rpPageText + '}}') : '';
                if (targetName !== tk.name || scRpSuffix) {
                    const baseTag = (targetName !== tk.name)
                        ? ('<ref ' + _buildRefTagOpenAttrs(targetName, tkGroup, tk.extraAttrsRaw) + ' />')
                        : tk.fullRaw;
                    replacementsMap.set(tk.start, {
                        start: tk.start,
                        end: tk.end,
                        text: baseTag + scRpSuffix
                    });
                }
            }
        } else if (tk.follow || tk.extends) {
            let newFollow = tk.follow || '';
            let newExtends = tk.extends || '';
            let refAttrChanged = false;

            if (newFollow) {
                const followKey = tkGroup + '::' + newFollow;
                if (Object.prototype.hasOwnProperty.call(renamedOldRefInfoMap, followKey)) {
                    const mappedFollow = renamedOldRefInfoMap[followKey].targetName;
                    if (mappedFollow && mappedFollow !== newFollow) {
                        newFollow = mappedFollow;
                        refAttrChanged = true;
                    }
                }
            }
            if (newExtends) {
                const extendsKey = tkGroup + '::' + newExtends;
                if (Object.prototype.hasOwnProperty.call(renamedOldRefInfoMap, extendsKey)) {
                    const mappedExtends = renamedOldRefInfoMap[extendsKey].targetName;
                    if (mappedExtends && mappedExtends !== newExtends) {
                        newExtends = mappedExtends;
                        refAttrChanged = true;
                    }
                }
            }

            if (refAttrChanged) {
                const remappedAttrs = _buildFollowExtendsRefAttrs(
                    tk.name || '',
                    tkGroup,
                    newFollow,
                    newExtends,
                    tk.extraAttrsRaw
                );
                replacementsMap.set(tk.start, {
                    start: tk.start,
                    end: tk.end,
                    text: tk.isSelfClosing
                        ? ('<ref ' + remappedAttrs + ' />')
                        : ('<ref ' + remappedAttrs + '>' + tk.content + '</ref>')
                });
            }
        }
    }

    // Remap {{r|oldName}} and {{r|group=...|oldName}} calls for all renamed refs (preserving {{rp}} pages when stripped)
    const rTemplateOps = _buildRTemplateRenameOps(wikitext, ignoredRanges, renamedOldRefInfoMap);
    for (let rIdx = 0; rIdx < rTemplateOps.length; rIdx++) {
        replacementsMap.set(rTemplateOps[rIdx].start, rTemplateOps[rIdx]);
    }

    let newWikitext = _applyTextReplacements(wikitext, Array.from(replacementsMap.values()));

    // Collapse consecutive horizontal repeat tags for same exact-case (group, name) pairs
    let collapsedRepeatCount = 0;
    const ignoredAfter = getIgnoredRanges(newWikitext);
    const ldrAfter = getLdrRanges(newWikitext, ignoredAfter);
    const afterTokens = parseRefTokensSafely(newWikitext, ignoredAfter, ldrAfter);
    const repeatRemovals = [];

    let i = 0;
    while (i < afterTokens.length) {
        const tk = afterTokens[i];
        if (tk.isInsideLDR || !tk.name || tk.follow || tk.extends) {
            i++;
            continue;
        }
        // Do not collapse if an {{rp|...}} template immediately distinguishes this ref
        if (_hasImmediatelyFollowingRp(newWikitext, tk.end)) {
            i++;
            continue;
        }

        const tkExtra = (tk.extraAttrsRaw || '').trim();
        let prevTk = tk;
        let j = i + 1;
        while (j < afterTokens.length) {
            const nextTk = afterTokens[j];
            if (
                !nextTk.isSelfClosing ||
                nextTk.isInsideLDR ||
                nextTk.ldrRangeId !== tk.ldrRangeId ||
                nextTk.follow ||
                nextTk.extends ||
                (nextTk.group || '') !== (tk.group || '') ||
                nextTk.name !== tk.name ||
                _hasImmediatelyFollowingRp(newWikitext, nextTk.end)
            ) {
                break;
            }
            const nextExtra = (nextTk.extraAttrsRaw || '').trim();
            if ((nextExtra && nextExtra !== tkExtra) || (tk.isSelfClosing && nextExtra !== tkExtra)) {
                break;
            }
            const gap = newWikitext.slice(prevTk.end, nextTk.start);
            if (!/^[ \t]*$/.test(gap)) {
                break;
            }
            repeatRemovals.push({
                start: prevTk.end,
                end: nextTk.end,
                text: ''
            });
            collapsedRepeatCount++;
            prevTk = nextTk;
            j++;
        }
        i = j;
    }

    if (repeatRemovals.length > 0) {
        newWikitext = _applyTextReplacements(newWikitext, repeatRemovals);
    }

    const hasRemainingDuplicates = _hasUnresolvedDuplicateRefs(newWikitext, useRpTemplate);

    let templateRemoved = false;
    let removedTemplates = [];
    const allowTemplateRemoval = (
        removeTemplateFlag === 'always' ||
        (Boolean(removeTemplateFlag) && !hasRemainingDuplicates)
    );

    if (allowTemplateRemoval) {
        const tplRes = removeDuplicateCitationsTemplate(newWikitext);
        newWikitext = tplRes.wikitext;
        templateRemoved = tplRes.templateRemoved;
        removedTemplates = tplRes.removedTemplates || [];
    }

    return {
        changed: newWikitext !== wikitext,
        mergedCount: mergedCount,
        groupsCount: activeGroupsCount,
        collapsedRepeatCount: collapsedRepeatCount,
        cleanedCiteEchoCount: cleanedCiteEchoCount,
        skippedWikipediaRefs: skippedWikipediaRefs,
        hasRemainingDuplicates: hasRemainingDuplicates,
        templateRemoved: templateRemoved,
        removedTemplates: removedTemplates,
        newWikitext: newWikitext,
        details: detailsList
    };
}

function buildFixEditSummary(res) {
    const parts = [];
    const merged = res.mergedCount || 0;
    const groups = res.groupsCount || 0;
    const collapsed = res.collapsedRepeatCount || 0;
    const citeCleaned = res.cleanedCiteEchoCount || 0;

    if (merged > 0) {
        if (merged === 1) {
            parts.push('1 द्विरुक्त सन्दर्भ को नामित सन्दर्भ में एकीकृत किया');
        } else if (groups <= 1) {
            parts.push(merged + ' द्विरुक्त सन्दर्भों को 1 नामित सन्दर्भ में एकीकृत किया');
        } else {
            parts.push(merged + ' द्विरुक्त सन्दर्भों को ' + groups + ' नामित सन्दर्भों में एकीकृत किया');
        }
    }

    if (collapsed > 0) {
        if (collapsed === 1) {
            parts.push('1 लगातार दोहराया गया नामित सन्दर्भ टैग हटाया');
        } else {
            parts.push(collapsed + ' लगातार दोहराए गए नामित सन्दर्भ टैग हटाए');
        }
    }

    if (citeCleaned > 0) {
        parts.push(citeCleaned + ' सन्दर्भों से दोहराया गया <cite> HTML साँचा साफ़ किया');
    }

    if (res.templateRemoved) {
        const tplLabel = (res.removedTemplates && res.removedTemplates.length > 0)
            ? res.removedTemplates.map(function (t) { return OPEN_TPL + t + CLOSE_TPL; }).join(', ')
            : 'द्विरुक्त सन्दर्भ साँचा';

        if (merged === 0 && collapsed === 0 && citeCleaned === 0) {
            parts.push('द्विरुक्त सन्दर्भ शेष न होने पर ' + tplLabel + ' हटाया');
        } else {
            parts.push(tplLabel + ' हटाया');
        }
    }

    if (parts.length === 0) {
        parts.push('नामित सन्दर्भ टैग सुधारे');
    }

    return parts.join('; ') + TOOL_SUMMARY_TAG;
}

function buildFixShortNote(res) {
    const noteParts = [];
    if (res.mergedCount > 0) {
        noteParts.push('एकीकृत सन्दर्भ: ' + res.mergedCount);
    }
    if (res.collapsedRepeatCount > 0) {
        noteParts.push('दोहराए टैग हटाए: ' + res.collapsedRepeatCount);
    }
    if (res.cleanedCiteEchoCount > 0) {
        noteParts.push('<cite> प्रतिलिपि साफ़: ' + res.cleanedCiteEchoCount);
    }
    if (res.templateRemoved) {
        noteParts.push('साँचा हटाया');
    }
    return noteParts.length > 0 ? noteParts.join(', ') : 'सन्दर्भ सुधारे गए';
}

// === Module: src/mw/apiClient.js ===
function _extractMwErrorObjInfo(obj) {
    if (!obj || typeof obj !== 'object') return '';
    if (obj.error && typeof obj.error === 'object') {
        if (obj.error.info) return String(obj.error.info);
        if (obj.error.code) return String(obj.error.code);
    }
    if (obj.edit && typeof obj.edit === 'object' && obj.edit.result && obj.edit.result !== 'Success') {
        if (obj.edit.info) return String(obj.edit.info);
        return 'संपादन परिणाम: ' + String(obj.edit.result);
    }
    if (typeof obj.info === 'string' && obj.info) return obj.info;
    if (typeof obj.message === 'string' && obj.message) return obj.message;
    if (typeof obj.textStatus === 'string' && obj.textStatus) {
        return obj.exception ? (obj.textStatus + ': ' + obj.exception) : obj.textStatus;
    }
    if (typeof obj.code === 'string' && obj.code) return obj.code;
    return '';
}

function formatMwApiError(err, details) {
    const detailInfo = _extractMwErrorObjInfo(details);

    if (err instanceof Error) {
        const baseMsg = err.message || 'अज्ञात त्रुटि';
        if (detailInfo && baseMsg.indexOf(detailInfo) === -1) {
            return baseMsg + ' (' + detailInfo + ')';
        }
        return baseMsg;
    }

    if (typeof err === 'string') {
        const trimmed = err.trim();
        if (detailInfo) {
            return trimmed && detailInfo.indexOf(trimmed) === -1
                ? trimmed + ': ' + detailInfo
                : detailInfo;
        }
        if (typeof details === 'string' && details.trim()) {
            return trimmed ? (trimmed + ': ' + details.trim()) : details.trim();
        }
        return trimmed || 'अज्ञात त्रुटि';
    }

    if (err && typeof err === 'object') {
        const errInfo = _extractMwErrorObjInfo(err);
        if (errInfo) {
            if (detailInfo && errInfo.indexOf(detailInfo) === -1) {
                return errInfo + ' (' + detailInfo + ')';
            }
            return errInfo;
        }
        if (detailInfo) return detailInfo;
        try {
            const json = JSON.stringify(err);
            if (json && json !== '{}') return json;
        } catch (e) {
            // ignore serialization failure
        }
        return 'अज्ञात API त्रुटि';
    }

    if (detailInfo) return detailInfo;
    if (err !== undefined && err !== null) {
        const s = String(err);
        if (s && s !== '[object Object]') return s;
    }
    return 'अज्ञात त्रुटि';
}

function _wrapMwDeferred(invokeFn) {
    return new Promise(function (resolve, reject) {
        let maybePromise;
        try {
            maybePromise = invokeFn();
        } catch (syncErr) {
            const formattedSync = formatMwApiError(syncErr);
            const wrappedSync = new Error(formattedSync);
            wrappedSync.rawError = syncErr;
            reject(wrappedSync);
            return;
        }

        if (!maybePromise || typeof maybePromise.then !== 'function') {
            resolve(maybePromise);
            return;
        }

        maybePromise.then(
            function (res) {
                resolve(res);
            },
            function (err, details) {
                const msg = formatMwApiError(err, details);
                const wrapped = new Error(msg);
                wrapped.code = typeof err === 'string'
                    ? err
                    : (err && err.error && err.error.code ? String(err.error.code) : '');
                wrapped.details = details !== undefined ? details : err;
                reject(wrapped);
            }
        );
    });
}

function createMwApiClient(mwEnv, userAgent) {
    const env = mwEnv || (typeof mw !== 'undefined' ? mw : null);
    const ua = (typeof userAgent === 'string' && userAgent.trim()) ? userAgent.trim() : DRM_USER_AGENT;
    let cachedApi = null;

    function getRawApi() {
        if (cachedApi) return cachedApi;
        if (!env || typeof env.Api !== 'function') {
            throw new Error('MediaWiki API (mw.Api) उपलब्ध नहीं है।');
        }
        cachedApi = new env.Api({
            ajax: {
                headers: {
                    'Api-User-Agent': ua
                }
            }
        });
        return cachedApi;
    }

    function get(params) {
        return _wrapMwDeferred(function () {
            return getRawApi().get(params);
        });
    }

    function post(params) {
        return _wrapMwDeferred(function () {
            return getRawApi().post(params);
        });
    }

    function postWithToken(tokenType, params) {
        return _wrapMwDeferred(function () {
            return getRawApi().postWithToken(tokenType, params);
        });
    }

    async function fetchSourceBatch(sourceType, options) {
        const opts = options || {};
        const nsVal = opts.ns !== undefined && opts.ns !== null ? String(opts.ns) : '0';
        const inputVal = String(opts.inputVal || '').split(OPEN_LINK).join('').split(CLOSE_LINK).join('').trim();
        const limitVal = parseInt(opts.limit, 10) || 50;
        const cont = opts.continueData || null;

        let params;
        let listKey;

        if (sourceType === 'dupcat1' || sourceType === 'dupcat2' || sourceType === 'cat') {
            let catTitle;
            if (sourceType === 'dupcat1') {
                catTitle = 'श्रेणी:डुप्लिकेट सन्दर्भों वाले सभी लेख';
            } else if (sourceType === 'dupcat2') {
                catTitle = 'श्रेणी:डुप्लीकेट सन्दर्भों वाले सभी लेख';
            } else {
                catTitle = (/^(?:श्रेणी|category):/i.test(inputVal)) ? inputVal : ('श्रेणी:' + inputVal);
            }
            params = {
                action: 'query',
                list: 'categorymembers',
                cmtitle: catTitle,
                cmnamespace: nsVal,
                cmlimit: limitVal
            };
            listKey = 'categorymembers';
        } else if (sourceType === 'dup_tpl' || sourceType === 'transclude') {
            const tplTitle = sourceType === 'dup_tpl'
                ? 'साँचा:Duplicated citations'
                : (inputVal.indexOf(':') === -1 ? ('साँचा:' + inputVal) : inputVal);
            params = {
                action: 'query',
                list: 'embeddedin',
                eititle: tplTitle,
                einamespace: nsVal,
                eilimit: limitVal
            };
            listKey = 'embeddedin';
        } else if (sourceType === 'allpages') {
            params = {
                action: 'query',
                list: 'allpages',
                apnamespace: nsVal,
                apfilterredir: 'nonredirects',
                aplimit: limitVal
            };
            // Always preserve apprefix across paginated batches
            if (inputVal) {
                params.apprefix = inputVal;
            }
            listKey = 'allpages';
        } else if (sourceType === 'random') {
            params = {
                action: 'query',
                list: 'random',
                rnnamespace: nsVal,
                rnfilterredir: 'nonredirects',
                rnlimit: limitVal
            };
            listKey = 'random';
        } else if (sourceType === 'backlinks') {
            params = {
                action: 'query',
                list: 'backlinks',
                bltitle: inputVal,
                blnamespace: nsVal,
                bllimit: limitVal
            };
            listKey = 'backlinks';
        } else if (sourceType === 'user') {
            params = {
                action: 'query',
                list: 'usercontribs',
                ucuser: inputVal,
                ucnamespace: nsVal,
                ucshow: 'new',
                uclimit: limitVal
            };
            listKey = 'usercontribs';
        } else {
            throw new Error('अमान्य पृष्ठ स्रोत प्रकार: ' + String(sourceType));
        }

        if (cont && sourceType !== 'random') {
            Object.assign(params, cont);
        }

        const resData = await get(params);
        const rows = (resData && resData.query && Array.isArray(resData.query[listKey]))
            ? resData.query[listKey]
            : [];
        const titles = rows.map(function (r) { return r.title; }).filter(Boolean);
        const nextContinue = (sourceType !== 'random' && resData && resData.continue) ? resData.continue : null;

        return {
            titles: titles,
            continueData: nextContinue,
            hasMore: Boolean(nextContinue),
            raw: resData
        };
    }

    async function fetchPagesWikitextAndCats(titles, options) {
        const opts = options || {};
        const includeCats = opts.includeCategories !== false;
        const params = {
            action: 'query',
            titles: titles,
            prop: includeCats ? ['revisions', 'categories'] : 'revisions',
            rvprop: opts.rvprop || 'content',
            rvslots: 'main',
            redirects: 1,
            formatversion: 2
        };
        if (includeCats) {
            params.clcategories = TARGET_CHECK_CATEGORIES;
            params.cllimit = 'max';
        }
        return Array.isArray(titles) ? post(params) : get(params);
    }

    async function parsePageHtmlAndCats(title) {
        return get({
            action: 'parse',
            page: title,
            prop: ['text', 'categories'],
            redirects: 1,
            formatversion: 2
        });
    }

    async function compareWikitext(title, newWikitext, revid) {
        const cmpParams = {
            action: 'compare',
            toslots: 'main',
            'totext-main': newWikitext,
            prop: 'diff',
            formatversion: 2
        };
        if (revid) {
            cmpParams.fromrev = revid;
        } else {
            cmpParams.fromtitle = title;
        }
        const cmpRes = await post(cmpParams);
        if (cmpRes && cmpRes.compare) {
            if (cmpRes.compare.body !== undefined) return cmpRes.compare.body;
            if (cmpRes.compare['*'] !== undefined) return cmpRes.compare['*'];
        }
        return '';
    }

    async function parseWikitextToHtml(title, wikitext, options) {
        const opts = options || {};
        let res;
        if (opts.oldid) {
            res = await get({
                action: 'parse',
                oldid: opts.oldid,
                prop: 'text',
                disablelimitreport: 1,
                disableeditsection: 1,
                formatversion: 2
            });
        } else {
            res = await post({
                action: 'parse',
                title: title || 'सैंडबॉक्स_परीक्षण',
                text: String(wikitext || ''),
                contentmodel: 'wikitext',
                prop: 'text',
                pst: 1,
                preview: 1,
                disablelimitreport: 1,
                disableeditsection: 1,
                formatversion: 2
            });
        }
        const parsed = res && res.parse && res.parse.text;
        if (typeof parsed === 'string') return parsed;
        if (parsed && typeof parsed['*'] === 'string') return parsed['*'];
        return '';
    }

    async function parseVisualComparison(title, origWikitext, newWikitext, revid) {
        const oldPromise = origWikitext
            ? parseWikitextToHtml(title, origWikitext)
            : (revid ? parseWikitextToHtml(title, '', { oldid: revid }) : Promise.resolve(''));
        const newPromise = parseWikitextToHtml(title, newWikitext);
        const pair = await Promise.all([oldPromise, newPromise]);
        return {
            oldHtml: pair[0],
            newHtml: pair[1]
        };
    }

    async function tagPageWithDuplicateTemplate(pageTitle, duplicateInfo) {
        const data = await get({
            action: 'query',
            prop: 'revisions',
            titles: pageTitle,
            rvprop: 'content|ids|timestamp',
            rvslots: 'main',
            redirects: 1,
            formatversion: 2
        });

        const page = (data && data.query && data.query.pages) ? data.query.pages[0] : null;
        if (!page || page.missing || !page.revisions || !page.revisions[0]) {
            throw new Error('पृष्ठ उपलब्ध नहीं है।');
        }

        const rev = page.revisions[0];
        const content = (rev.slots && rev.slots.main) ? rev.slots.main.content : '';
        const tplRes = applyDuplicateTemplateToWikitext(content, duplicateInfo);

        if (!tplRes.changed) {
            if (tplRes.reason === 'already_tagged') {
                throw new Error('इस पृष्ठ पर पहले से ही द्विरुक्त सन्दर्भ साँचा उपस्थित है।');
            }
            if (tplRes.reason === 'no_references_heading') {
                throw new Error('विकिटेक्स्ट में "== सन्दर्भ ==" अनुभाग शीर्षक प्राप्त नहीं हुआ।');
            }
            throw new Error('साँचा जोड़ने में असमर्थ।');
        }

        const editParams = {
            action: 'edit',
            title: page.title || pageTitle,
            text: tplRes.newWikitext,
            summary: buildTagEditSummary(duplicateInfo)
        };
        if (rev.revid) editParams.baserevid = rev.revid;
        if (rev.timestamp) editParams.basetimestamp = rev.timestamp;

        const editRes = await postWithToken('csrf', editParams);
        if (!editRes || !editRes.edit || editRes.edit.result !== 'Success') {
            throw new Error(formatMwApiError(editRes, editRes) || 'साँचा जोड़ने का संपादन विफल रहा।');
        }
        return editRes;
    }

    async function saveFixedWikitextToPage(pageTitle, analysisRes) {
        const editParams = {
            action: 'edit',
            title: pageTitle,
            text: analysisRes.newWikitext,
            summary: buildFixEditSummary(analysisRes),
            minor: false
        };
        if (analysisRes.revid) editParams.baserevid = analysisRes.revid;
        if (analysisRes.timestamp) editParams.basetimestamp = analysisRes.timestamp;

        const editRes = await postWithToken('csrf', editParams);
        if (!editRes || !editRes.edit || editRes.edit.result !== 'Success') {
            throw new Error(formatMwApiError(editRes, editRes) || 'संशोधन सहेजने का संपादन विफल रहा।');
        }
        return editRes;
    }

    return {
        get: get,
        post: post,
        postWithToken: postWithToken,
        fetchSourceBatch: fetchSourceBatch,
        fetchPagesWikitextAndCats: fetchPagesWikitextAndCats,
        parsePageHtmlAndCats: parsePageHtmlAndCats,
        compareWikitext: compareWikitext,
        parseWikitextToHtml: parseWikitextToHtml,
        parseVisualComparison: parseVisualComparison,
        tagPageWithDuplicateTemplate: tagPageWithDuplicateTemplate,
        saveFixedWikitextToPage: saveFixedWikitextToPage
    };
}

// === Module: src/dom/visualPreview.js ===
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

function _vpFindHeadingForRefList(olEl, rootEl) {
    let cur = olEl;
    if (cur && cur.closest) {
        const reflistWrap = cur.closest('.reflist, .mw-references-wrap');
        if (reflistWrap && rootEl && rootEl.contains(reflistWrap)) {
            cur = reflistWrap;
        }
    }
    while (cur && cur !== rootEl && cur.parentElement) {
        let sib = cur.previousElementSibling;
        while (sib) {
            if (sib.classList && sib.classList.contains('mw-heading')) {
                const h = sib.querySelector('h1, h2, h3, h4, h5, h6') || sib;
                return _vpGetNormalizedTextWithRefs(h);
            }
            if (/^H[1-6]$/i.test(sib.tagName || '')) {
                return _vpGetNormalizedTextWithRefs(sib);
            }
            if (
                (sib.classList && (sib.classList.contains('reflist') || sib.classList.contains('mw-references-wrap'))) ||
                (sib.tagName && sib.tagName.toLowerCase() === 'ol' && sib.classList && sib.classList.contains('references')) ||
                (sib.querySelector && sib.querySelector('ol.references, .reflist, .mw-references-wrap'))
            ) {
                return '';
            }
            if (sib.querySelector) {
                const nestedH = sib.querySelector('h1, h2, h3, h4, h5, h6');
                if (nestedH) return _vpGetNormalizedTextWithRefs(nestedH);
            }
            sib = sib.previousElementSibling;
        }
        cur = cur.parentElement;
    }
    return '';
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
    const rawGroup = numMatch ? stripped.slice(0, Math.max(0, stripped.length - numMatch[0].length)).trim() : '';
    const anchor = supEl.querySelector ? supEl.querySelector('a[href^="#"]') : null;
    const href = anchor ? (anchor.getAttribute('href') || '') : '';
    const noteId = href.charAt(0) === '#' ? href.slice(1) : '';
    return {
        rawText: rawText,
        label: stripped || rawText,
        group: rawGroup,
        num: num,
        noteId: noteId
    };
}

function _vpCollectNoteGroupById(rootEl) {
    const map = new Map();
    if (!rootEl || !rootEl.querySelectorAll) return map;
    const sups = rootEl.querySelectorAll('sup.reference');
    for (let i = 0; i < sups.length; i++) {
        const meta = _vpParseSupReferenceMeta(sups[i]);
        if (meta.noteId && !map.has(meta.noteId)) {
            map.set(meta.noteId, meta.group || '');
        }
    }
    return map;
}

function _vpExtractRefListsData(rootEl) {
    const candidates = Array.from(rootEl.querySelectorAll('ol.references, .reflist > ol, .mw-references-wrap > ol'));
    const items = [];
    const listsMeta = [];
    const seenOls = new Set();
    const seenLis = new Set();
    const noteGroupById = _vpCollectNoteGroupById(rootEl);
    let globalCounter = 0;

    for (let c = 0; c < candidates.length; c++) {
        const ol = candidates[c];
        if (seenOls.has(ol)) continue;
        if (ol.closest && (ol.closest('li') || ol.closest('.navbox, .toc, .duplicate-references-table'))) continue;
        if (ol.parentElement && ol.parentElement.closest && ol.parentElement.closest('ol.references')) continue;
        seenOls.add(ol);

        const listIdx = listsMeta.length;
        const rawStart = ol.getAttribute ? ol.getAttribute('start') : null;
        const parsedStart = rawStart ? parseInt(rawStart, 10) : 1;
        const listStart = Number.isFinite(parsedStart) && parsedStart > 0 ? parsedStart : 1;
        const sectionTitle = _vpFindHeadingForRefList(ol, rootEl);

        const lis = Array.from(ol.children || []);
        let localCounter = 0;
        let visibleCounter = listStart - 1;
        let inferredGroup = null;
        const listStartItemIdx = items.length;

        for (let i = 0; i < lis.length; i++) {
            const li = lis[i];
            if (!li.tagName || li.tagName.toLowerCase() !== 'li' || seenLis.has(li)) continue;
            seenLis.add(li);
            globalCounter++;
            localCounter++;

            const rawValAttr = li.getAttribute ? li.getAttribute('value') : null;
            const parsedVal = rawValAttr ? parseInt(rawValAttr, 10) : NaN;
            const hasExplicitValue = Number.isFinite(parsedVal) && parsedVal > 0;
            if (hasExplicitValue) {
                visibleCounter = parsedVal;
            } else {
                visibleCounter++;
            }

            if (li.id && noteGroupById.has(li.id) && inferredGroup === null) {
                inferredGroup = noteGroupById.get(li.id);
            }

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
                displayNum: visibleCounter,
                hasExplicitValue: hasExplicitValue,
                listIndex: listIdx,
                listStart: listStart,
                inferredGroup: inferredGroup || '',
                id: li.id || ('ref-' + listIdx + '-' + visibleCounter),
                html: li.innerHTML,
                cleanCiteText: cleanCiteText,
                normCiteText: normCiteText,
                primaryKeys: keyInfo.primaryKeys,
                secondaryKeys: keyInfo.secondaryKeys,
                targetKeys: keyInfo.primaryKeys.size > 0 ? keyInfo.primaryKeys : keyInfo.allKeys,
                backlinkCount: backlinkCount
            });
        }

        const resolvedGroup = inferredGroup || '';
        for (let k = listStartItemIdx; k < items.length; k++) {
            items[k].inferredGroup = resolvedGroup;
        }
        listsMeta.push({
            listIndex: listIdx,
            listStart: listStart,
            sectionTitle: sectionTitle,
            inferredGroup: resolvedGroup,
            count: items.length - listStartItemIdx
        });
    }

    return { items: items, listsMeta: listsMeta };
}

function _vpExtractRefListItems(rootEl) {
    return _vpExtractRefListsData(rootEl).items;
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

function _vpExtractBlockRefClusters(blockEl) {
    if (!blockEl) return [];
    const clone = blockEl.cloneNode(true);
    const rpNodes = clone.querySelectorAll ? clone.querySelectorAll('span.reference') : [];
    for (let r = 0; r < rpNodes.length; r++) {
        if (rpNodes[r].parentNode) rpNodes[r].parentNode.removeChild(rpNodes[r]);
    }

    const clusters = [];
    let curText = '';
    let activeSups = null;

    function walk(node) {
        if (!node) return;
        if (node.nodeType === 3) {
            const val = node.nodeValue || '';
            if (activeSups !== null && /\S/.test(val)) {
                clusters.push({ leftRaw: curText, sups: activeSups, rightStartIdx: curText.length });
                curText = '';
                activeSups = null;
            }
            curText += val;
            return;
        }
        if (node.nodeType !== 1) return;
        const tag = node.tagName ? node.tagName.toLowerCase() : '';
        if (tag === 'sup' && node.classList && node.classList.contains('reference')) {
            if (activeSups === null) activeSups = [];
            activeSups.push(node);
            return;
        }
        const kids = node.childNodes || [];
        for (let k = 0; k < kids.length; k++) walk(kids[k]);
    }
    walk(clone);

    if (activeSups !== null) {
        clusters.push({ leftRaw: curText, sups: activeSups, rightRaw: '' });
        curText = '';
    }
    for (let i = 0; i < clusters.length; i++) {
        const rightText = (i + 1 < clusters.length) ? clusters[i + 1].leftRaw : curText;
        const leftNorm = clusters[i].leftRaw.replace(/\s+/g, ' ').trim();
        const rightNorm = rightText.replace(/\s+/g, ' ').trim();
        clusters[i].slotKey = leftNorm.slice(-24) + '||' + rightNorm.slice(0, 24);
        clusters[i].metas = clusters[i].sups.map(_vpParseSupReferenceMeta);
    }
    return clusters;
}

function _vpCollectInlineEvidence(matchedBlockPairs, oldRefs, newRefs) {
    const oldIdxById = new Map();
    const oldIdxByGroupNum = new Map();
    const oldIdxByNum = new Map();
    const newIdxById = new Map();
    const newIdxByGroupNum = new Map();
    const newIdxByNum = new Map();
    for (let i = 0; i < oldRefs.length; i++) {
        if (oldRefs[i].id) oldIdxById.set(oldRefs[i].id, i);
        const gk = (oldRefs[i].inferredGroup || '') + '::' + oldRefs[i].displayNum;
        if (!oldIdxByGroupNum.has(gk)) oldIdxByGroupNum.set(gk, i);
        if (!oldIdxByNum.has(oldRefs[i].displayNum)) oldIdxByNum.set(oldRefs[i].displayNum, i);
    }
    for (let j = 0; j < newRefs.length; j++) {
        if (newRefs[j].id) newIdxById.set(newRefs[j].id, j);
        const gk = (newRefs[j].inferredGroup || '') + '::' + newRefs[j].displayNum;
        if (!newIdxByGroupNum.has(gk)) newIdxByGroupNum.set(gk, j);
        if (!newIdxByNum.has(newRefs[j].displayNum)) newIdxByNum.set(newRefs[j].displayNum, j);
    }
    function resolveIdx(meta, byId, byGroupNum, byNum) {
        if (meta.noteId && byId.has(meta.noteId)) return byId.get(meta.noteId);
        if (meta.num !== null) {
            const gk = (meta.group || '') + '::' + meta.num;
            if (byGroupNum.has(gk)) return byGroupNum.get(gk);
            if (byNum.has(meta.num)) return byNum.get(meta.num);
        }
        return -1;
    }

    const pairVotes = Array.from({ length: oldRefs.length }, function () { return new Map(); });
    const earliestOrigForNew = new Array(newRefs.length).fill(-1);

    function recordVote(oi, nj) {
        if (oi !== -1 && nj !== -1 && oldRefs[oi].listIndex === newRefs[nj].listIndex) {
            pairVotes[oi].set(nj, (pairVotes[oi].get(nj) || 0) + 1);
            if (earliestOrigForNew[nj] === -1 || oi < earliestOrigForNew[nj]) {
                earliestOrigForNew[nj] = oi;
            }
        }
    }

    for (let p = 0; p < matchedBlockPairs.length; p++) {
        const pair = matchedBlockPairs[p];
        const oldSups = Array.from(pair.ob.el.querySelectorAll('sup.reference'));
        const newSups = Array.from(pair.nb.el.querySelectorAll('sup.reference'));
        if (oldSups.length === 0) continue;

        if (oldSups.length === newSups.length) {
            for (let k = 0; k < oldSups.length; k++) {
                const oi = resolveIdx(_vpParseSupReferenceMeta(oldSups[k]), oldIdxById, oldIdxByGroupNum, oldIdxByNum);
                const nj = resolveIdx(_vpParseSupReferenceMeta(newSups[k]), newIdxById, newIdxByGroupNum, newIdxByNum);
                recordVote(oi, nj);
            }
        } else if (newSups.length > 0) {
            const oldClusters = _vpExtractBlockRefClusters(pair.ob.el);
            const newClusters = _vpExtractBlockRefClusters(pair.nb.el);
            const newBySlot = new Map();
            for (let c = 0; c < newClusters.length; c++) {
                const sk = newClusters[c].slotKey;
                if (!sk || sk === '||') continue;
                if (!newBySlot.has(sk)) newBySlot.set(sk, []);
                newBySlot.get(sk).push(newClusters[c]);
            }
            for (let c = 0; c < oldClusters.length; c++) {
                const oc = oldClusters[c];
                const q = newBySlot.get(oc.slotKey);
                if (!q || q.length === 0) continue;
                const nc = q.shift();
                for (let oiIdx = 0; oiIdx < oc.metas.length; oiIdx++) {
                    const oi = resolveIdx(oc.metas[oiIdx], oldIdxById, oldIdxByGroupNum, oldIdxByNum);
                    if (oi === -1) continue;
                    for (let njIdx = 0; njIdx < nc.metas.length; njIdx++) {
                        const nj = resolveIdx(nc.metas[njIdx], newIdxById, newIdxByGroupNum, newIdxByNum);
                        if (nj !== -1 && !_vpAnalyzeTargetKeyMatch(oldRefs[oi], newRefs[nj]).primaryConflict) {
                            recordVote(oi, nj);
                        }
                    }
                }
            }
        }
    }
    return {
        pairVotes: pairVotes,
        earliestOrigForNew: earliestOrigForNew
    };
}

function _vpBuildWikitextDefSequencesByGroup(wikitext) {
    const wt = String(wikitext || '');
    if (!wt) return null;
    const ignored = getIgnoredRanges(wt);
    const ldr = getLdrRanges(wt, ignored);
    const tokens = parseRefTokensSafely(wt, ignored, ldr);
    const byGroup = new Map();

    function getGroupEntry(g) {
        let entry = byGroup.get(g);
        if (!entry) {
            entry = { defs: [], namedMap: new Map(), inlineOccs: [] };
            byGroup.set(g, entry);
        }
        return entry;
    }

    for (let i = 0; i < tokens.length; i++) {
        const tk = tokens[i];
        if (tk.isInsideLDR || tk.follow || tk.extends) continue;
        const g = tk.group || '';
        const n = tk.name || '';
        const entry = getGroupEntry(g);
        let defIdx = -1;
        if (n && entry.namedMap.has(n)) {
            defIdx = entry.namedMap.get(n);
        } else {
            defIdx = entry.defs.length;
            entry.defs.push({ defIdx: defIdx, group: g, name: n });
            if (n) entry.namedMap.set(n, defIdx);
        }
        const leftRaw = wt.slice(Math.max(0, tk.start - 160), tk.start)
            .replace(/<ref\b[^>]*>[\s\S]*?<\/ref\s*>|<ref\b[^>]*\/\s*>/gi, ' ')
            .replace(/\{\{\s*(?:rp|rps|r\/p)\s*\|[^}]*\}\}/gi, ' ')
            .replace(/\s+/g, ' ').trim();
        const rightRaw = wt.slice(tk.end, Math.min(wt.length, tk.end + 160))
            .replace(/<ref\b[^>]*>[\s\S]*?<\/ref\s*>|<ref\b[^>]*\/\s*>/gi, ' ')
            .replace(/\{\{\s*(?:rp|rps|r\/p)\s*\|[^}]*\}\}/gi, ' ')
            .replace(/\s+/g, ' ').trim();
        entry.inlineOccs.push({
            defIdx: defIdx,
            ctxKey: leftRaw.slice(-24) + '||' + rightRaw.slice(0, 24)
        });
    }
    return byGroup;
}

function _vpCollectWikitextMergeEvidence(oldWikitext, newWikitext, oldRefs, newRefs, oldListsMeta, newListsMeta) {
    if (!oldWikitext || !newWikitext) return null;
    const oldWtByGroup = _vpBuildWikitextDefSequencesByGroup(oldWikitext);
    const newWtByGroup = _vpBuildWikitextDefSequencesByGroup(newWikitext);
    if (!oldWtByGroup || !newWtByGroup) return null;

    const oldGlobalIdxByList = new Map();
    const newGlobalIdxByList = new Map();
    for (let i = 0; i < oldRefs.length; i++) {
        const l = oldRefs[i].listIndex;
        if (!oldGlobalIdxByList.has(l)) oldGlobalIdxByList.set(l, []);
        oldGlobalIdxByList.get(l).push(i);
    }
    for (let j = 0; j < newRefs.length; j++) {
        const l = newRefs[j].listIndex;
        if (!newGlobalIdxByList.has(l)) newGlobalIdxByList.set(l, []);
        newGlobalIdxByList.get(l).push(j);
    }

    const wtMergeVotes = Array.from({ length: oldRefs.length }, function () { return new Map(); });
    const usedGroups = new Set();

    function scoreGroupIntoList(groupName, listIdx) {
        const oldWt = oldWtByGroup.get(groupName);
        const newWt = newWtByGroup.get(groupName);
        const oldListIds = oldGlobalIdxByList.get(listIdx) || [];
        const newListIds = newGlobalIdxByList.get(listIdx) || [];
        if (!oldWt || !newWt) return false;
        if (oldWt.defs.length !== oldListIds.length || newWt.defs.length !== newListIds.length) return false;

        usedGroups.add(groupName);
        const newByCtx = new Map();
        for (let j = 0; j < newWt.inlineOccs.length; j++) {
            const nOcc = newWt.inlineOccs[j];
            if (!nOcc.ctxKey || nOcc.ctxKey === '||') continue;
            if (!newByCtx.has(nOcc.ctxKey)) newByCtx.set(nOcc.ctxKey, []);
            newByCtx.get(nOcc.ctxKey).push(nOcc);
        }
        for (let i = 0; i < oldWt.inlineOccs.length; i++) {
            const oOcc = oldWt.inlineOccs[i];
            const queue = newByCtx.get(oOcc.ctxKey);
            if (!queue || queue.length === 0) continue;
            const matchedNew = queue.shift();
            const oi = oldListIds[oOcc.defIdx];
            const nj = newListIds[matchedNew.defIdx];
            if (typeof oi === 'number' && typeof nj === 'number') {
                wtMergeVotes[oi].set(nj, (wtMergeVotes[oi].get(nj) || 0) + 1);
            }
        }
        return true;
    }

    const unmatchedLists = [];
    oldGlobalIdxByList.forEach(function (_, listIdx) {
        if (!newGlobalIdxByList.has(listIdx)) return;
        const metaOld = Array.isArray(oldListsMeta) ? oldListsMeta[listIdx] : null;
        const metaNew = Array.isArray(newListsMeta) ? newListsMeta[listIdx] : null;
        const grp = (metaNew && metaNew.inferredGroup) || (metaOld && metaOld.inferredGroup) || '';
        if (grp && oldWtByGroup.has(grp) && newWtByGroup.has(grp) && !usedGroups.has(grp)) {
            if (!scoreGroupIntoList(grp, listIdx)) unmatchedLists.push(listIdx);
        } else {
            unmatchedLists.push(listIdx);
        }
    });

    for (let u = 0; u < unmatchedLists.length; u++) {
        const listIdx = unmatchedLists[u];
        const oLen = (oldGlobalIdxByList.get(listIdx) || []).length;
        const nLen = (newGlobalIdxByList.get(listIdx) || []).length;
        const exactCandidates = [];
        oldWtByGroup.forEach(function (oWt, grp) {
            if (usedGroups.has(grp)) return;
            const nWt = newWtByGroup.get(grp);
            if (nWt && oWt.defs.length === oLen && nWt.defs.length === nLen) {
                exactCandidates.push(grp);
            }
        });
        if (exactCandidates.length === 1) {
            scoreGroupIntoList(exactCandidates[0], listIdx);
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
    const sameDispNum = oRef.displayNum === nRef.displayNum;
    if (tMatch.primaryOverlap) {
        const inlineBoost = isInlinePrimaryOwner ? 800 : 0;
        return 500 + tokSim + (sameDispNum ? 560 : 0) + inlineBoost;
    }
    if (tMatch.secondaryOverlap) {
        return 420 + tokSim + (sameDispNum ? 450 : 0) + (isInlinePrimaryOwner ? 600 : 0);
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
                const tieBias = (n - i) * 0.001 + (oldRefs[i].displayNum === newRefs[j].displayNum ? 0.0001 : 0);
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
            const tieBias = (n - i) * 0.001 + (oldRefs[i].displayNum === newRefs[j].displayNum ? 0.0001 : 0);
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
    const oldByGroupNum = new Map();
    const oldById = new Map();
    const newByNum = new Map();
    const newByGroupNum = new Map();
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
            const oldCmpNum = origOld.displayNum;
            const newCmpNum = item.displayNum;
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
                displayNewNum: item.displayNum,
                tooltip: 'अद्यतन/नया सन्दर्भ: [' + item.displayNum + ']',
                wasAlsoMerged: item.backlinkCount > 1,
                contentUpdated: true,
                isFrontierShift: false,
                isDirectEditedShift: false,
                isCascadeShift: false
            });
        }
        const nGk = (item.inferredGroup || '') + '::' + item.displayNum;
        if (!newByGroupNum.has(nGk)) newByGroupNum.set(nGk, entry);
        if (!newByNum.has(item.displayNum)) newByNum.set(item.displayNum, entry);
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
                displayOldNum: item.displayNum,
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
                displayOldNum: item.displayNum,
                displayNewNum: null,
                mergedIntoNewNum: targetNew.displayNewNum,
                contentUpdated: false
            });
        } else {
            entry = Object.assign({}, item, {
                status: 'removed',
                isMergedOld: false,
                oldNum: item.num,
                newNum: null,
                displayOldNum: item.displayNum,
                displayNewNum: null,
                mergedIntoNewNum: null,
                contentUpdated: false
            });
        }
        const oGk = (item.inferredGroup || '') + '::' + item.displayNum;
        if (!oldByGroupNum.has(oGk)) oldByGroupNum.set(oGk, entry);
        if (!oldByNum.has(item.displayNum)) oldByNum.set(item.displayNum, entry);
        if (item.id) oldById.set(item.id, entry);
        return entry;
    });

    return {
        annotatedOldRefs: annotatedOldRefs,
        annotatedNewRefs: annotatedNewRefs,
        oldByNum: oldByNum,
        oldByGroupNum: oldByGroupNum,
        oldById: oldById,
        newByNum: newByNum,
        newByGroupNum: newByGroupNum,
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

function _vpResolveSupInfo(meta, byId, byGroupNum, byNum) {
    if (meta.noteId && byId && byId.has(meta.noteId)) return byId.get(meta.noteId);
    if (meta.num !== null) {
        const gk = (meta.group || '') + '::' + meta.num;
        if (byGroupNum && byGroupNum.has(gk)) return byGroupNum.get(gk);
        if (byNum && byNum.has(meta.num)) return byNum.get(meta.num);
    }
    return null;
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
        const oInfo = _vpResolveSupInfo(om, alignment.oldById, alignment.oldByGroupNum, alignment.oldByNum);
        if (oInfo) {
            const targetDisp = oInfo.displayNewNum !== undefined && oInfo.displayNewNum !== null ? oInfo.displayNewNum : oInfo.newNum;
            const sameGroup = !nm.group || nm.group === (oInfo.inferredGroup || '');
            if (sameGroup && targetDisp !== null && nm.num !== null && (targetDisp === nm.num || oInfo.newNum === nm.num)) return 20;
            if (sameGroup && oInfo.mergedIntoNewNum !== null && nm.num !== null && oInfo.mergedIntoNewNum === nm.num) return 12;
        }
        if (om.num !== null && nm.num !== null && om.num === nm.num && (om.group || '') === (nm.group || '')) return 8;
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

        const oInfo = _vpResolveSupInfo(om, alignment.oldById, alignment.oldByGroupNum, alignment.oldByNum);
        const nInfo = _vpResolveSupInfo(nm, alignment.newById, alignment.newByGroupNum, alignment.newByNum);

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
        const nInfo = _vpResolveSupInfo(nm, alignment.newById, alignment.newByGroupNum, alignment.newByNum);
        const dispOld = (nInfo && nInfo.displayOldNum !== undefined && nInfo.displayOldNum !== null) ? nInfo.displayOldNum : (nInfo ? nInfo.oldNum : '');
        if (nInfo && nInfo.status === 'shifted_up') {
            const tip = nInfo.tooltip || ('नीचे से ऊपर खिसका: [' + dispOld + '] → [' + nm.label + ']');
            const badge = doc.createElement('span');
            badge.className = 'drm-vdiff-ref-shifted drm-vdiff-inline-shifted';
            badge.setAttribute('title', tip);
            badge.setAttribute('data-old-num', String(dispOld));
            badge.setAttribute('data-new-num', String(nm.num));
            badge.textContent = '^[' + nm.label + ']';
            if (newSups[nj].parentNode) {
                newSups[nj].parentNode.replaceChild(badge, newSups[nj]);
            }
            hasShiftUp = true;
            shiftUpCount++;
        } else if (nInfo && nInfo.status === 'cascade_shifted') {
            const cascadeTip = nInfo.tooltip || ('नीचे से ऊपर खिसका (समान क्रम-समायोजन): [' + dispOld + '] → [' + nm.label + ']');
            _vpWrapNodeWithEl(doc, newSups[nj], 'span', 'drm-vdiff-inline-cascade', cascadeTip, {
                'data-old-num': dispOld,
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

    const oldListData = _vpExtractRefListsData(oldRoot);
    const newListData = _vpExtractRefListsData(newRoot);
    const oldRefs = oldListData.items;
    const newRefs = newListData.items;

    const matchedBlockPairs = _vpMatchBodyBlocks(oldBlocks, newBlocks);
    const inlineEv = _vpCollectInlineEvidence(matchedBlockPairs, oldRefs, newRefs);
    const wtMergeVotes = _vpCollectWikitextMergeEvidence(
        options.oldWikitext,
        options.newWikitext,
        oldRefs,
        newRefs,
        oldListData.listsMeta,
        newListData.listsMeta
    );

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

    function renderOldRefLi(it) {
        let cls = '';
        let badge = '';
        let extraAttrs = '';
        const oldAttr = it.displayOldNum !== undefined && it.displayOldNum !== null ? it.displayOldNum : it.oldNum;
        const dispNum = it.displayNewNum !== undefined && it.displayNewNum !== null ? it.displayNewNum : it.newNum;
        if (it.hasExplicitValue) {
            extraAttrs += ' value="' + _vpEscapeHtml(oldAttr) + '"';
        }
        if (it.status === 'removed') {
            cls = 'drm-vdiff-ref-removed';
            badge = it.mergedIntoNewNum
                ? ' <span class="drm-vdiff-badge-del">[विलय → ' + _vpEscapeHtml(it.mergedIntoNewNum) + ']</span>'
                : ' <span class="drm-vdiff-badge-del">[हटाया/एकीकृत]</span>';
        } else if (it.status === 'shifted_up') {
            // In original list, keep the whole reference row uncolored and highlight ONLY the `(खिसका: [old] → [new])` tag in purple.
            cls = 'drm-vdiff-ref-orig-shifted';
            const escTip = _vpEscapeHtml(it.tooltip || ('नीचे से ऊपर खिसका: [' + oldAttr + '] → [' + dispNum + ']'));
            extraAttrs += ' title="' + escTip + '" data-old-num="' + _vpEscapeHtml(oldAttr) + '" data-new-num="' + _vpEscapeHtml(dispNum) + '"';
            badge = ' <span class="drm-vdiff-badge-orig-shift" title="' + escTip + '" data-old-num="' + _vpEscapeHtml(oldAttr) + '" data-new-num="' + _vpEscapeHtml(dispNum) + '">(खिसका: [' + _vpEscapeHtml(oldAttr) + '] → [' + _vpEscapeHtml(dispNum) + '])</span>';
        } else if (it.status === 'cascade_shifted') {
            cls = 'drm-vdiff-ref-cascade-item';
            const escTip = _vpEscapeHtml(it.tooltip || '');
            extraAttrs += ' title="' + escTip + '" data-old-num="' + _vpEscapeHtml(oldAttr) + '" data-new-num="' + _vpEscapeHtml(dispNum) + '"';
        }
        return '<li class="' + cls + '"' + extraAttrs + '>' + it.html + badge + '</li>';
    }

    function renderNewRefLi(it) {
        let cls = '';
        let badge = '';
        let extraAttrs = '';
        const dispNum = it.displayNewNum !== undefined && it.displayNewNum !== null ? it.displayNewNum : it.newNum;
        const oldAttr = it.displayOldNum !== undefined && it.displayOldNum !== null ? it.displayOldNum : it.oldNum;
        if (it.hasExplicitValue) {
            extraAttrs += ' value="' + _vpEscapeHtml(dispNum) + '"';
        }
        if (it.status === 'shifted_up') {
            cls = 'drm-vdiff-ref-shifted-item';
            const escTip = _vpEscapeHtml(it.tooltip);
            const shiftMsg = 'नीचे से ऊपर खिसका: [' + _vpEscapeHtml(oldAttr) + '] → [' + _vpEscapeHtml(dispNum) + ']';
            extraAttrs += ' title="' + escTip + '" data-old-num="' + _vpEscapeHtml(oldAttr) + '" data-new-num="' + _vpEscapeHtml(dispNum) + '"';
            badge = ' <span class="drm-vdiff-badge-shifted drm-vdiff-ref-shifted" title="' + escTip + '" data-old-num="' + _vpEscapeHtml(oldAttr) + '" data-new-num="' + _vpEscapeHtml(dispNum) + '">^[' + _vpEscapeHtml(dispNum) + ']</span>' +
                ' <small class="drm-vdiff-shift-note">(' + shiftMsg + ')</small>' +
                (it.contentUpdated ? ' <span class="drm-vdiff-badge-ins">[अद्यतन]</span>' : '') +
                (it.wasAlsoMerged ? ' <span class="drm-vdiff-badge-ins">[एकीकृत]</span>' : '');
        } else if (it.status === 'cascade_shifted') {
            cls = 'drm-vdiff-ref-cascade-item';
            const escTip = _vpEscapeHtml(it.tooltip);
            extraAttrs += ' title="' + escTip + '" data-old-num="' + _vpEscapeHtml(oldAttr) + '" data-new-num="' + _vpEscapeHtml(dispNum) + '"';
        } else if (it.status === 'updated' || it.status === 'merged') {
            cls = 'drm-vdiff-ref-merged';
            badge = it.status === 'updated'
                ? ' <span class="drm-vdiff-badge-ins">[अद्यतन]</span>'
                : ' <span class="drm-vdiff-badge-ins">[एकीकृत]</span>';
        }
        return '<li class="' + cls + '"' + extraAttrs + '>' + it.html + badge + '</li>';
    }

    let refsDiffHtml = '';
    if (oldRefs.length > 0 || newRefs.length > 0) {
        const listIndexSet = new Set();
        for (let i = 0; i < annotatedOldRefs.length; i++) listIndexSet.add(annotatedOldRefs[i].listIndex);
        for (let j = 0; j < annotatedNewRefs.length; j++) listIndexSet.add(annotatedNewRefs[j].listIndex);
        const allListIndices = Array.from(listIndexSet).sort(function (a, b) { return a - b; });

        refsDiffHtml = '<div class="drm-vdiff-section">' +
            '<div class="drm-vdiff-sec-title">२. सन्दर्भ सूची अंतर (पहले: ' + oldRefs.length + ' बनाम अब: ' + newRefs.length + ')</div>' +
            '<table class="drm-vdiff-table"><thead><tr><th style="width:50%;">मूल सन्दर्भ सूची</th><th style="width:50%;">नई एकीकृत सन्दर्भ सूची</th></tr></thead><tbody>';

        for (let liIdx = 0; liIdx < allListIndices.length; liIdx++) {
            const listId = allListIndices[liIdx];
            const oldListEntries = annotatedOldRefs.filter(function (it) { return it.listIndex === listId; });
            const newListEntries = annotatedNewRefs.filter(function (it) { return it.listIndex === listId; });
            const oldMeta = oldListData.listsMeta[listId] || { listStart: 1, sectionTitle: '', inferredGroup: '' };
            const newMeta = newListData.listsMeta[listId] || { listStart: 1, sectionTitle: '', inferredGroup: '' };
            const secTitle = newMeta.sectionTitle || oldMeta.sectionTitle || newMeta.inferredGroup || oldMeta.inferredGroup || '';

            if (allListIndices.length > 1) {
                const labelSuffix = secTitle ? (' (' + _vpEscapeHtml(secTitle) + ')') : '';
                refsDiffHtml += '<tr><th colspan="2" class="drm-vdiff-list-subhdr">सूची ' + (liIdx + 1) + labelSuffix +
                    ' — पहले: ' + oldListEntries.length + ' बनाम अब: ' + newListEntries.length + '</th></tr>';
            }

            const oldStartAttr = oldMeta.listStart > 1 ? (' start="' + _vpEscapeHtml(oldMeta.listStart) + '"') : '';
            const newStartAttr = newMeta.listStart > 1 ? (' start="' + _vpEscapeHtml(newMeta.listStart) + '"') : '';

            refsDiffHtml += '<tr><td class="drm-vdiff-refcol"><ol class="drm-vdiff-reflist"' + oldStartAttr + '>';
            if (oldListEntries.length > 0) {
                for (let k = 0; k < oldListEntries.length; k++) {
                    refsDiffHtml += renderOldRefLi(oldListEntries[k]);
                }
            } else {
                refsDiffHtml += '<li style="list-style:none; color:#72777d;"><em>(कोई रेंडर सन्दर्भ नहीं)</em></li>';
            }
            refsDiffHtml += '</ol></td><td class="drm-vdiff-refcol"><ol class="drm-vdiff-reflist"' + newStartAttr + '>';
            if (newListEntries.length > 0) {
                for (let k = 0; k < newListEntries.length; k++) {
                    refsDiffHtml += renderNewRefLi(newListEntries[k]);
                }
            } else {
                refsDiffHtml += '<li style="list-style:none; color:#72777d;"><em>(कोई रेंडर सन्दर्भ नहीं)</em></li>';
            }
            refsDiffHtml += '</ol></td></tr>';
        }
        refsDiffHtml += '</tbody></table></div>';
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
    '.drm-vdiff-list-subhdr { background:#eef2f6 !important; color:#202122; font-size:11.5px !important; text-align:left !important; border-top:2px solid #c8ccd1 !important; }' +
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

// === Module: src/dom/domScanner.js ===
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

// === Module: src/dom/onPageChecker.js ===
function _resolveReflistContainer(olEl) {
    if (!olEl) return null;
    if (olEl.closest) {
        const reflist = olEl.closest('.reflist');
        if (reflist && reflist.tagName !== 'BODY' && !reflist.classList.contains('mw-parser-output')) {
            return reflist;
        }
        const wrap = olEl.closest('.mw-references-wrap');
        if (wrap && wrap.tagName !== 'BODY' && !wrap.classList.contains('mw-parser-output')) {
            return wrap;
        }
    }
    return olEl;
}

function _findHeadingBeforeReflist(reflistEl) {
    let cur = reflistEl;
    while (cur && cur.parentElement) {
        let sib = cur.previousElementSibling;
        while (sib) {
            if (sib.classList && sib.classList.contains('mw-heading')) {
                const innerH = sib.querySelector('h1, h2, h3, h4, h5, h6') || sib;
                return { headingEl: innerH, containerEl: sib };
            }
            if (/^H[1-6]$/i.test(sib.tagName)) {
                return { headingEl: sib, containerEl: sib };
            }
            if (
                (sib.classList && (sib.classList.contains('reflist') || sib.classList.contains('mw-references-wrap'))) ||
                (sib.tagName.toLowerCase() === 'ol' && sib.classList && sib.classList.contains('references')) ||
                (sib.querySelector && sib.querySelector('ol.references, .reflist, .mw-references-wrap'))
            ) {
                return { headingEl: null, containerEl: null };
            }
            if (sib.querySelector) {
                const nestedH = sib.querySelector('h1, h2, h3, h4, h5, h6');
                if (nestedH) {
                    return { headingEl: nestedH, containerEl: sib };
                }
            }
            sib = sib.previousElementSibling;
        }

        const parent = cur.parentElement;
        if (
            !parent ||
            parent.tagName === 'BODY' ||
            parent.tagName === 'HTML' ||
            parent.id === 'mw-content-text' ||
            (parent.classList && parent.classList.contains('mw-parser-output'))
        ) {
            break;
        }
        cur = parent;
    }
    return { headingEl: null, containerEl: null };
}

function findReferenceSections(doc) {
    if (!doc || !doc.querySelectorAll) return [];
    const lists = extractRefListsFromDoc(doc);
    const sections = [];

    for (let i = 0; i < lists.length; i++) {
        const entry = lists[i];
        const reflistEl = _resolveReflistContainer(entry.olElement);
        const headingInfo = _findHeadingBeforeReflist(reflistEl);
        sections.push({
            headingEl: headingInfo.headingEl,
            containerEl: headingInfo.containerEl,
            reflistEl: reflistEl,
            olEl: entry.olElement,
            sectionIndex: i,
            listIndex: entry.listIndex
        });
    }

    return sections;
}

function _openInPlaceQuickFixModal(targetDoc, env, client, pageName, pageTitleClean) {
    const existing = targetDoc.querySelector('.drm-quickfix-overlay');
    if (existing) existing.remove();

    const overlay = targetDoc.createElement('div');
    overlay.className = 'drm-quickfix-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');

    const box = targetDoc.createElement('div');
    box.className = 'drm-quickfix-modal';

    const header = targetDoc.createElement('div');
    header.className = 'drm-quickfix-header';
    const hTitle = targetDoc.createElement('strong');
    hTitle.textContent = 'द्विरुक्त सन्दर्भ त्वरित पूर्वावलोकन एवं निस्तारण: ' + pageTitleClean;
    const closeBtn = targetDoc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'mw-ui-button drm-quickfix-close-btn';
    closeBtn.textContent = 'बंद करें';
    closeBtn.addEventListener('click', function () {
        overlay.remove();
    });
    header.appendChild(hTitle);
    header.appendChild(closeBtn);

    const body = targetDoc.createElement('div');
    body.className = 'drm-quickfix-body';
    body.textContent = 'पृष्ठ का विकिटेक्स्ट एवं अंतर लोड हो रहा है...';

    const footer = targetDoc.createElement('div');
    footer.className = 'drm-quickfix-footer';
    footer.style.justifyContent = 'space-between';
    footer.style.alignItems = 'center';

    const rpLabel = targetDoc.createElement('label');
    rpLabel.style.fontSize = '12px';
    rpLabel.style.cursor = 'pointer';
    const rpChk = targetDoc.createElement('input');
    rpChk.type = 'checkbox';
    rpChk.className = 'drm-quickfix-rp-chk';
    rpChk.style.marginRight = '5px';
    rpChk.disabled = true;
    rpLabel.appendChild(rpChk);
    rpLabel.appendChild(targetDoc.createTextNode('भिन्न पृष्ठों वाले समान स्रोत को '));
    const rpCode = targetDoc.createElement('code');
    rpCode.textContent = '{{rp}}';
    rpLabel.appendChild(rpCode);
    rpLabel.appendChild(targetDoc.createTextNode(' से जोड़ें'));

    const saveBtn = targetDoc.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'mw-ui-button mw-ui-progressive drm-quickfix-save-btn';
    saveBtn.textContent = 'संशोधन सहेजें';
    saveBtn.disabled = true;
    footer.appendChild(rpLabel);
    footer.appendChild(saveBtn);

    box.appendChild(header);
    box.appendChild(body);
    box.appendChild(footer);
    overlay.appendChild(box);
    (targetDoc.body || targetDoc.documentElement).appendChild(overlay);

    const targetTitle = pageTitleClean || pageName;
    let currentAnalysis = null;
    let currentRealTitle = targetTitle;
    let loadedWikitext = '';
    let loadedRev = null;
    let activeViewMode = 'wikitext';
    let cachedWikitextDiff = undefined;
    let cachedVisualHtml = undefined;

    async function _loadAndRenderActiveView(diffWrap, wtBtn, visBtn) {
        if (!currentAnalysis || !currentAnalysis.changed) return;
        wtBtn.classList.toggle('drm-diff-tab-active', activeViewMode === 'wikitext');
        visBtn.classList.toggle('drm-diff-tab-active', activeViewMode === 'visual');

        if (activeViewMode === 'wikitext') {
            if (cachedWikitextDiff === undefined) {
                diffWrap.textContent = 'विकिटेक्स्ट अंतर लोड हो रहा है...';
                try {
                    cachedWikitextDiff = await client.compareWikitext(currentRealTitle, currentAnalysis.newWikitext, currentAnalysis.revid);
                } catch (cmpErr) {
                    cachedWikitextDiff = '';
                }
            }
            if (cachedWikitextDiff) {
                diffWrap.innerHTML = '<table class="diff diff-contentalign-left"><colgroup><col class="diff-marker" /><col class="diff-content" /><col class="diff-marker" /><col class="diff-content" /></colgroup><tbody>' + cachedWikitextDiff + '</tbody></table>';
            } else {
                const pre = targetDoc.createElement('pre');
                pre.style.whiteSpace = 'pre-wrap';
                pre.style.fontSize = '12px';
                pre.textContent = 'एकीकृत सन्दर्भ: ' + currentAnalysis.mergedCount + (currentAnalysis.templateRemoved ? ' | रखरखाव साँचा हटाया गया' : '');
                diffWrap.innerHTML = '';
                diffWrap.appendChild(pre);
            }
            return;
        }

        if (cachedVisualHtml === undefined) {
            diffWrap.textContent = 'यथादृश्य (Visual) अंतर व पूर्वावलोकन रेंडर हो रहा है...';
            try {
                const pair = await client.parseVisualComparison(
                    currentRealTitle,
                    loadedWikitext,
                    currentAnalysis.newWikitext,
                    currentAnalysis.revid
                );
                cachedVisualHtml = buildVisualDiffAndPreviewHtml(targetDoc, pair.oldHtml, pair.newHtml, {
                    templateRemoved: currentAnalysis.templateRemoved,
                    oldWikitext: loadedWikitext,
                    newWikitext: currentAnalysis.newWikitext
                });
            } catch (visErr) {
                diffWrap.textContent = 'यथादृश्य पूर्वावलोकन लोड करने में त्रुटि: ' + formatMwApiError(visErr);
                return;
            }
        }
        diffWrap.innerHTML = cachedVisualHtml;
        wireVisualSubtabs(diffWrap);
    }

    async function renderModalAnalysis(useRpFlag) {
        if (!loadedRev) return;
        saveBtn.disabled = true;
        cachedWikitextDiff = undefined;
        cachedVisualHtml = undefined;
        body.textContent = 'विकिटेक्स्ट विश्लेषण एवं अंतर लोड हो रहा है...';

        const analysis = consolidateDuplicateRefsInWikitext(loadedWikitext, 'url_and_sim', 0, 'if_clean', {
            useRpTemplate: Boolean(useRpFlag)
        });
        analysis.revid = loadedRev.revid;
        analysis.timestamp = loadedRev.timestamp;
        currentAnalysis = analysis;

        if (!analysis.changed) {
            body.textContent = useRpFlag
                ? 'विकिटेक्स्ट में {{rp}} मोड के बाद भी कोई एकीकरण योग्य द्विरुक्त सन्दर्भ परिवर्तन नहीं मिला।'
                : 'विकिटेक्स्ट में कोई एकीकरण योग्य द्विरुक्त सन्दर्भ परिवर्तन नहीं मिला (यदि सन्दर्भ भिन्न पृष्ठों पर हैं तो नीचे {{rp}} विकल्प चुनकर पुनः देखें)।';
            return;
        }

        body.innerHTML = '';
        const topBar = targetDoc.createElement('div');
        topBar.style.display = 'flex';
        topBar.style.justifyContent = 'space-between';
        topBar.style.alignItems = 'center';
        topBar.style.flexWrap = 'wrap';
        topBar.style.gap = '6px';
        topBar.style.marginBottom = '8px';

        const sumDiv = targetDoc.createElement('div');
        sumDiv.style.fontSize = '12px';
        const sumStrong = targetDoc.createElement('strong');
        sumStrong.textContent = 'संपादन सारांश: ';
        const sumCode = targetDoc.createElement('code');
        sumCode.textContent = buildFixEditSummary(analysis);
        sumDiv.appendChild(sumStrong);
        sumDiv.appendChild(sumCode);

        const modeTabs = targetDoc.createElement('div');
        modeTabs.className = 'drm-diff-mode-tabs';
        const wtBtn = targetDoc.createElement('button');
        wtBtn.type = 'button';
        wtBtn.className = 'mw-ui-button drm-diff-tab-btn drm-quickfix-tab-wikitext';
        wtBtn.textContent = 'विकिटेक्स्ट अंतर';
        const visBtn = targetDoc.createElement('button');
        visBtn.type = 'button';
        visBtn.className = 'mw-ui-button drm-diff-tab-btn drm-quickfix-tab-visual';
        visBtn.textContent = 'यथादृश्य अंतर एवं पूर्वावलोकन';
        modeTabs.appendChild(wtBtn);
        modeTabs.appendChild(visBtn);

        topBar.appendChild(sumDiv);
        topBar.appendChild(modeTabs);
        body.appendChild(topBar);

        if (Array.isArray(analysis.details) && analysis.details.length > 0) {
            const canonUpgrades = analysis.details.filter(function (d) { return d.canonicalUpgraded; }).length;
            const enrichedAll = [];
            for (let di = 0; di < analysis.details.length; di++) {
                const ef = analysis.details[di].enrichedFields || [];
                for (let ei = 0; ei < ef.length; ei++) {
                    if (enrichedAll.indexOf(ef[ei]) === -1) enrichedAll.push(ef[ei]);
                }
            }
            if (canonUpgrades > 0 || enrichedAll.length > 0) {
                const metaInfo = targetDoc.createElement('div');
                metaInfo.className = 'drm-quickfix-canonical-info';
                metaInfo.style.fontSize = '11.5px';
                metaInfo.style.color = '#5b21b6';
                metaInfo.style.background = '#f3e8ff';
                metaInfo.style.border = '1px solid #d8b4fe';
                metaInfo.style.borderRadius = '3px';
                metaInfo.style.padding = '4px 8px';
                metaInfo.style.marginBottom = '8px';
                const msgParts = [];
                if (canonUpgrades > 0) msgParts.push('प्रामाणिक सन्दर्भ चयन: ' + canonUpgrades + ' समूह');
                if (enrichedAll.length > 0) msgParts.push('समाहित मेटाडेटा: ' + enrichedAll.join(', '));
                metaInfo.textContent = msgParts.join(' • ');
                body.appendChild(metaInfo);
            }
        }

        const diffWrap = targetDoc.createElement('div');
        diffWrap.className = 'drm-quickfix-diff';
        body.appendChild(diffWrap);

        wtBtn.addEventListener('click', function () {
            activeViewMode = 'wikitext';
            _loadAndRenderActiveView(diffWrap, wtBtn, visBtn);
        });
        visBtn.addEventListener('click', function () {
            activeViewMode = 'visual';
            _loadAndRenderActiveView(diffWrap, wtBtn, visBtn);
        });

        await _loadAndRenderActiveView(diffWrap, wtBtn, visBtn);
        saveBtn.disabled = false;
    }

    rpChk.addEventListener('change', function () {
        renderModalAnalysis(rpChk.checked);
    });

    saveBtn.addEventListener('click', async function () {
        if (!currentAnalysis || !currentAnalysis.changed) return;
        saveBtn.disabled = true;
        saveBtn.textContent = 'सहेजा जा रहा है...';
        try {
            await client.saveFixedWikitextToPage(currentRealTitle, currentAnalysis);
            saveBtn.textContent = 'सहेजा गया';
            if (env && typeof env.notify === 'function') {
                env.notify('संशोधन सफलतापूर्वक सहेजा गया।', { type: 'success' });
            }
            setTimeout(function () {
                try {
                    overlay.remove();
                    if (typeof location !== 'undefined' && typeof location.reload === 'function') {
                        location.reload();
                    }
                } catch (e) {
                    // ignore in headless tests
                }
            }, 300);
        } catch (saveErr) {
            saveBtn.disabled = false;
            saveBtn.textContent = 'संशोधन सहेजें';
            if (env && typeof env.notify === 'function') {
                env.notify('सहेजने में त्रुटि: ' + formatMwApiError(saveErr), { type: 'error' });
            }
        }
    });

    (async function () {
        try {
            const qData = await client.fetchPagesWikitextAndCats(targetTitle, {
                includeCategories: false,
                rvprop: 'content|ids|timestamp'
            });
            const page = (qData && qData.query && qData.query.pages) ? qData.query.pages[0] : null;
            if (!page || page.missing || !page.revisions || !page.revisions[0]) {
                body.textContent = 'पृष्ठ का विकिटेक्स्ट उपलब्ध नहीं है।';
                return;
            }
            currentRealTitle = page.title || targetTitle;
            loadedRev = page.revisions[0];
            loadedWikitext = (loadedRev.slots && loadedRev.slots.main) ? loadedRev.slots.main.content : '';
            rpChk.disabled = false;
            await renderModalAnalysis(false);
        } catch (err) {
            body.textContent = 'लोड करने में त्रुटि: ' + formatMwApiError(err);
        }
    })();
}

function _buildOnPageDuplicateTable(targetDoc, env, client, secDups, allDuplicates, pageName, pageTitleClean, templateAlreadyPresent, isGAFA) {
    const table = targetDoc.createElement('table');
    table.className = 'wikitable duplicate-references-table';
    const tbody = targetDoc.createElement('tbody');
    table.appendChild(tbody);

    const headerRow = targetDoc.createElement('tr');
    const headerCell = targetDoc.createElement('td');

    const titleStrong = targetDoc.createElement('strong');
    titleStrong.textContent = 'द्विरुक्त सन्दर्भ (' + secDups.length + ')';
    headerCell.appendChild(titleStrong);
    headerCell.appendChild(targetDoc.createTextNode(' '));

    const toggleSpan = targetDoc.createElement('span');
    toggleSpan.className = 'drm-onpage-toggle';
    const toggleLink = targetDoc.createElement('a');
    toggleLink.href = '#';
    toggleLink.textContent = 'छुपाएँ';
    toggleSpan.appendChild(targetDoc.createTextNode('['));
    toggleSpan.appendChild(toggleLink);
    toggleSpan.appendChild(targetDoc.createTextNode(']'));
    headerCell.appendChild(toggleSpan);

    const fixDirectLink = targetDoc.createElement('a');
    fixDirectLink.textContent = ' [सन्दर्भ एकीकृत करें] ';
    fixDirectLink.href = (env && env.util && typeof env.util.getUrl === 'function')
        ? env.util.getUrl('Special:BlankPage/DupRef', { targetpage: pageTitleClean, mode: 'fix' })
        : ('#Special:BlankPage/DupRef?targetpage=' + encodeURIComponent(pageTitleClean) + '&mode=fix');
    fixDirectLink.style.fontWeight = 'bold';
    headerCell.appendChild(fixDirectLink);

    const quickModalLink = targetDoc.createElement('a');
    quickModalLink.className = 'drm-onpage-quickfix-btn';
    quickModalLink.textContent = ' [यहीं प्रीव्यू एवं ठीक करें] ';
    quickModalLink.href = '#';
    quickModalLink.style.fontWeight = 'bold';
    quickModalLink.addEventListener('click', function (e) {
        e.preventDefault();
        _openInPlaceQuickFixModal(targetDoc, env, client, pageName, pageTitleClean);
    });
    headerCell.appendChild(quickModalLink);

    if (!templateAlreadyPresent && !isGAFA) {
        const addTemplateLink = targetDoc.createElement('a');
        addTemplateLink.textContent = ' [रखरखाव साँचा जोड़ें] ';
        addTemplateLink.href = '#';
        addTemplateLink.addEventListener('click', async function (e) {
            e.preventDefault();
            addTemplateLink.innerHTML = '<sup><small>[ प्रक्रिया जारी... ]</small></sup>';
            try {
                await client.tagPageWithDuplicateTemplate(pageName, allDuplicates);
                addTemplateLink.innerHTML = '<sup><small>[ पूर्ण ]</small></sup>';
                setTimeout(function () {
                    try {
                        if (typeof location !== 'undefined' && typeof location.reload === 'function') {
                            location.reload();
                        }
                    } catch (reloadErr) {
                        // ignore in headless test environments
                    }
                }, 500);
            } catch (err) {
                addTemplateLink.innerHTML = '<sup><small>[ त्रुटि ]</small></sup>';
                const errMsg = formatMwApiError(err);
                if (env && typeof env.notify === 'function') {
                    env.notify('साँचा जोड़ने में विफल: ' + errMsg, { type: 'error' });
                }
            }
        });
        headerCell.appendChild(addTemplateLink);
    }

    headerRow.appendChild(headerCell);
    tbody.appendChild(headerRow);

    const detailRows = [];

    secDups.forEach(function (item) {
        const row = targetDoc.createElement('tr');
        const cell = targetDoc.createElement('td');

        const reportLink = targetDoc.createElement('a');
        reportLink.href = 'https://hi.wikipedia.org/wiki/User_talk:विक्रम_प्रताप?action=edit&section=new&preloadtitle=' +
            encodeURIComponent('द्विरुक्त सन्दर्भ प्रबन्धक त्रुटि सूचना: ' + OPEN_LINK + pageTitleClean + CLOSE_LINK);
        reportLink.textContent = '[त्रुटि सूचित करें]';
        reportLink.style.marginRight = '8px';
        reportLink.style.fontSize = '11px';
        cell.appendChild(reportLink);

        if (item.url && /^https?:\/\//i.test(item.url)) {
            const urlLink = targetDoc.createElement('a');
            urlLink.className = 'drm-onpage-url';
            urlLink.href = item.url;
            urlLink.textContent = item.url;
            urlLink.target = '_blank';
            urlLink.rel = 'noopener noreferrer';
            urlLink.style.overflowWrap = 'anywhere';
            urlLink.style.wordBreak = 'break-all';
            cell.appendChild(urlLink);
        } else {
            const idCode = targetDoc.createElement('code');
            idCode.className = 'drm-onpage-url';
            idCode.textContent = item.key || item.url || '';
            idCode.style.overflowWrap = 'anywhere';
            idCode.style.wordBreak = 'break-all';
            cell.appendChild(idCode);
        }

        cell.appendChild(targetDoc.createTextNode(' — सन्दर्भ क्रमांक: '));

        item.refs.forEach(function (ref, index) {
            const link = targetDoc.createElement('a');
            link.href = '#' + ref.id;
            link.textContent = ref.num !== undefined ? String(ref.num) : String(ref.number);
            cell.appendChild(link);

            if (index > 0 && ref.simStr) {
                const simSpan = targetDoc.createElement('span');
                simSpan.textContent = ' (' + ref.simStr + ')';
                cell.appendChild(simSpan);
            }

            link.addEventListener('mouseover', function () {
                item.refs.forEach(function (r) {
                    const el = targetDoc.getElementById(r.id);
                    if (el) el.classList.add(r.id === ref.id ? 'duplicate-citation-hover' : 'duplicate-citation-highlight');
                });
            });

            link.addEventListener('mouseout', function () {
                item.refs.forEach(function (r) {
                    const el = targetDoc.getElementById(r.id);
                    if (el) el.classList.remove('duplicate-citation-hover', 'duplicate-citation-highlight');
                });
            });

            if (index < item.refs.length - 1) {
                cell.appendChild(targetDoc.createTextNode(', '));
            }
        });

        row.appendChild(cell);
        tbody.appendChild(row);
        detailRows.push(row);
    });

    let isCollapsed = false;
    toggleLink.addEventListener('click', function (e) {
        e.preventDefault();
        isCollapsed = !isCollapsed;
        detailRows.forEach(function (r) {
            r.style.display = isCollapsed ? 'none' : '';
        });
        toggleLink.textContent = isCollapsed ? 'दिखाएँ' : 'छुपाएँ';
    });

    return table;
}

async function initOnPageDuplicateChecker(doc, mwEnv, apiClient) {
    const targetDoc = doc || (typeof document !== 'undefined' ? document : null);
    const env = mwEnv || (typeof mw !== 'undefined' ? mw : null);
    if (!targetDoc) return;

    const sections = findReferenceSections(targetDoc);
    if (sections.length === 0) return;

    const allDuplicates = extractDuplicatesFromDOM(targetDoc, 0);
    if (allDuplicates.length === 0) return;

    const client = apiClient || createMwApiClient(env, DRM_USER_AGENT);

    if (env && env.loader && typeof env.loader.load === 'function') {
        env.loader.load('mediawiki.diff.styles');
    }
    if (env && env.util && typeof env.util.addCSS === 'function') {
        env.util.addCSS(
            'li:target { border: 1px dotted red; padding: 2px; background-color: #ffcccc !important; }' +
            '.duplicate-citation-highlight { background-color: #e1eeff; }' +
            '.duplicate-citation-hover { background-color: #cce0ff; border: 1px dotted blue; }' +
            '.duplicate-references-table { width: 100%; max-width: 100%; table-layout: fixed; box-sizing: border-box; margin-top: 1em; margin-bottom: 1em; }' +
            '.duplicate-references-table td, .duplicate-references-table th { overflow-wrap: anywhere; word-wrap: break-word; min-width: 0; }' +
            '.duplicate-references-table .drm-onpage-url { overflow-wrap: anywhere; word-break: break-all; }' +
            '.drm-onpage-toggle { font-weight: normal; float: right; }' +
            '.drm-quickfix-overlay { position:fixed; inset:0; background:rgba(0,0,0,0.45); z-index:9999; display:flex; align-items:center; justify-content:center; padding:16px; }' +
            '.drm-quickfix-modal { background:#fff; border:1px solid #a2a9b1; border-radius:4px; max-width:900px; width:100%; max-height:85vh; display:flex; flex-direction:column; box-shadow:0 4px 16px rgba(0,0,0,0.2); }' +
            '.drm-quickfix-header { padding:10px 14px; background:#f8f9fa; border-bottom:1px solid #c8ccd1; display:flex; justify-content:space-between; align-items:center; gap:8px; }' +
            '.drm-quickfix-body { padding:12px 14px; overflow:auto; flex:1; }' +
            '.drm-quickfix-diff { max-height:55vh; overflow:auto; border:1px solid #c8ccd1; padding:6px; background:#fff; }' +
            '.drm-quickfix-diff table.diff { width:100%; font-size:12px; table-layout:fixed; word-wrap:break-word; overflow-wrap:anywhere; }' +
            '.drm-quickfix-diff table.diff td { overflow-wrap:anywhere; word-break:break-word; }' +
            '.drm-quickfix-footer { padding:10px 14px; background:#f8f9fa; border-top:1px solid #c8ccd1; display:flex; justify-content:flex-end; gap:8px; }' +
            VISUAL_PREVIEW_CSS
        );
    }

    const pageName = (env && env.config && typeof env.config.get === 'function')
        ? (env.config.get('wgPageName') || '')
        : '';
    const pageTitleClean = pageName.replace(/_/g, ' ');
    const pageCategories = (env && env.config && typeof env.config.get === 'function' && env.config.get('wgCategories')) || [];
    const templateAlreadyPresent = pageCategories.indexOf('डुप्लिकेट सन्दर्भों वाले सभी लेख') !== -1 ||
        pageCategories.indexOf('डुप्लीकेट सन्दर्भों वाले सभी लेख') !== -1 ||
        Boolean(targetDoc.querySelector('.box-Duplicated_citations, .ambox-Duplicated_citations, table.box-डुप्लिकेट_सन्दर्भ, table.box-द्विरुक्त_सन्दर्भ'));
    const isGAFA = pageCategories.indexOf('निर्वाचित लेख') !== -1 || pageCategories.indexOf('अच्छे लेख') !== -1;

    const dupsByList = new Map();
    for (let i = 0; i < allDuplicates.length; i++) {
        const dup = allDuplicates[i];
        const lIdx = typeof dup.listIndex === 'number' ? dup.listIndex : 0;
        if (!dupsByList.has(lIdx)) {
            dupsByList.set(lIdx, []);
        }
        dupsByList.get(lIdx).push(dup);
    }

    const reflistSectionCounts = new Map();
    for (let s = 0; s < sections.length; s++) {
        const reflistEl = sections[s].reflistEl;
        if (reflistEl) {
            reflistSectionCounts.set(reflistEl, (reflistSectionCounts.get(reflistEl) || 0) + 1);
        }
    }

    for (let s = 0; s < sections.length; s++) {
        const sec = sections[s];
        const secDups = dupsByList.get(sec.listIndex);
        if (!secDups || secDups.length === 0 || !sec.reflistEl) continue;

        const isSharedReflist = (reflistSectionCounts.get(sec.reflistEl) || 0) > 1;
        const insertTarget = (isSharedReflist && sec.olEl && sec.olEl.parentNode) ? sec.olEl : sec.reflistEl;
        if (!insertTarget || !insertTarget.parentNode) continue;

        const prevSib = insertTarget.previousElementSibling;
        if (prevSib && prevSib.classList && prevSib.classList.contains('duplicate-references-table')) {
            prevSib.remove();
        }

        const table = _buildOnPageDuplicateTable(
            targetDoc,
            env,
            client,
            secDups,
            allDuplicates,
            pageName,
            pageTitleClean,
            templateAlreadyPresent,
            isGAFA
        );
        insertTarget.parentNode.insertBefore(table, insertTarget);
    }
}

// === Module: src/ui/worklist.js ===
const _WORKLIST_LIST_MARKER_RE = /^\s*(?:[#*•]+|[0-9]+[.)]\s+|-\s+)\s*/;

function _unwrapWikiTarget(rawLine) {
    let s = String(rawLine || '').trim();
    if (!s) return '';

    const linkMatch = s.match(/\[\[([^\]]+)\]\]/);
    if (linkMatch) {
        s = linkMatch[1].trim();
    } else {
        s = s.split(OPEN_LINK).join('').split(CLOSE_LINK).join('').trim();
    }

    const pipeIdx = s.indexOf('|');
    if (pipeIdx !== -1) {
        s = s.slice(0, pipeIdx).trim();
    }

    const hashIdx = s.indexOf('#');
    if (hashIdx !== -1) {
        s = s.slice(0, hashIdx).trim();
    }

    if (s.charAt(0) === ':') {
        s = s.slice(1).trim();
    }

    if (/^hi:/i.test(s)) {
        s = s.slice(3).trim();
    }

    return s.trim();
}

function cleanWorklistLines(rawText) {
    if (!rawText || typeof rawText !== 'string') return [];
    const lines = rawText.split(/\r?\n/);
    const cleaned = [];
    const seen = new Set();

    for (let i = 0; i < lines.length; i++) {
        let line = lines[i].trim();
        if (!line) continue;

        // Strip true list markers (#, *, •, 1. , 2) , - ) while preserving numeric-starting titles like "1857 का..."
        line = line.replace(_WORKLIST_LIST_MARKER_RE, '').trim();
        if (!line) continue;

        if (/^:hi:/i.test(line)) {
            line = line.slice(4).trim();
        } else if (/^hi:/i.test(line)) {
            line = line.slice(3).trim();
        }

        // Legacy tool-log cleanup only when log metadata pattern ("... (param=val) 123") exists
        const parenIdx = line.indexOf(' (');
        if (parenIdx !== -1 && line.indexOf('=') !== -1 && line.indexOf('[[') === -1) {
            line = line.slice(0, parenIdx).trim().replace(/ [0-9]+$/, '');
        }

        line = _unwrapWikiTarget(line);
        if (line && !seen.has(line)) {
            seen.add(line);
            cleaned.push(line);
        }
    }

    return cleaned;
}

function parseBoxALines(rawText) {
    if (!rawText || typeof rawText !== 'string') return [];
    return rawText
        .split(/\r?\n/)
        .map(function (line) {
            return _unwrapWikiTarget(line);
        })
        .filter(Boolean);
}

// === Module: src/ui/specialPageState.js ===
function _normalizeStoreTitleKey(title) {
    return String(title || '').replace(/_/g, ' ').trim();
}

function _dedupeTitleArray(list) {
    const out = [];
    const seen = new Set();
    for (let i = 0; i < list.length; i++) {
        const t = String(list[i] || '').trim();
        if (t && !seen.has(t)) {
            seen.add(t);
            out.push(t);
        }
    }
    return out;
}

function createSpecialPageState() {
    const state = {
        activeMode: 'scan',
        isBusy: false,
        isStopRequested: false,
        currentMinSimPct: 0,
        globalSeenPages: new Set(),
        scanResultsStore: {},
        fixResultsStore: {},
        loaderPagination: {
            queryKey: '',
            continueData: null,
            hasMore: false,
            batchCount: 0,
            totalLoaded: 0
        },
        myContribsPagination: {
            ns: '',
            continueData: null,
            hasMore: true,
            batchCount: 0
        },

        normalizeTitleKey: _normalizeStoreTitleKey,

        setActiveMode: function (mode) {
            if (mode === 'fix') {
                state.activeMode = 'fix';
            } else if (mode === 'sandbox') {
                state.activeMode = 'sandbox';
            } else {
                state.activeMode = 'scan';
            }
            return state.activeMode;
        },

        setMinSimPct: function (newMinSimPct) {
            const parsed = parseInt(newMinSimPct, 10);
            const normalized = isNaN(parsed) ? 0 : parsed;
            if (normalized !== state.currentMinSimPct) {
                state.currentMinSimPct = normalized;
                state.scanResultsStore = {};
                state.fixResultsStore = {};
                return true;
            }
            return false;
        },

        setScanResult: function (title, data, minSimPct) {
            const key = _normalizeStoreTitleKey(title);
            if (!key) return;
            const sim = (typeof minSimPct === 'number' && !isNaN(minSimPct)) ? minSimPct : state.currentMinSimPct;
            state.scanResultsStore[key] = {
                duplicateInfo: data.duplicateInfo || [],
                alreadyTagged: Boolean(data.alreadyTagged),
                isGAFA: Boolean(data.isGAFA),
                minSimPct: sim
            };
        },

        markScanResultTagged: function (title) {
            const key = _normalizeStoreTitleKey(title);
            if (key && state.scanResultsStore[key]) {
                state.scanResultsStore[key].alreadyTagged = true;
            }
        },

        getCachedScanResult: function (title, minSimPct, skipTagged) {
            const key = _normalizeStoreTitleKey(title);
            const entry = key ? state.scanResultsStore[key] : null;
            if (!entry) return null;
            const sim = (typeof minSimPct === 'number' && !isNaN(minSimPct)) ? minSimPct : state.currentMinSimPct;
            if (entry.minSimPct !== sim) {
                return null;
            }
            if (skipTagged && (entry.alreadyTagged || entry.isGAFA)) {
                return {
                    shouldSkip: true,
                    entry: entry
                };
            }
            return {
                shouldSkip: false,
                entry: entry
            };
        },

        setFixResult: function (title, analysis) {
            const key = _normalizeStoreTitleKey(title);
            if (!key) return;
            state.fixResultsStore[key] = analysis;
        },

        getFixResult: function (title) {
            const key = _normalizeStoreTitleKey(title);
            if (!key) return undefined;
            return state.fixResultsStore[key] || state.fixResultsStore[title];
        },

        removeFixResultEntry: function (title) {
            const key = _normalizeStoreTitleKey(title);
            if (key) delete state.fixResultsStore[key];
            if (title) delete state.fixResultsStore[title];
        },

        removeResultEntry: function (title) {
            const key = _normalizeStoreTitleKey(title);
            if (key) {
                delete state.scanResultsStore[key];
                delete state.fixResultsStore[key];
            }
            if (title && title !== key) {
                delete state.scanResultsStore[title];
                delete state.fixResultsStore[title];
            }
        },

        removeDoneResultEntries: function (titles) {
            if (!Array.isArray(titles)) return;
            for (let i = 0; i < titles.length; i++) {
                state.removeResultEntry(titles[i]);
            }
        },

        clearAllResults: function () {
            state.scanResultsStore = {};
            state.fixResultsStore = {};
        },

        resetLoaderPagination: function () {
            state.loaderPagination.queryKey = '';
            state.loaderPagination.continueData = null;
            state.loaderPagination.hasMore = false;
            state.loaderPagination.batchCount = 0;
            state.loaderPagination.totalLoaded = 0;
        },

        resetMyContribsPagination: function () {
            state.myContribsPagination.ns = '';
            state.myContribsPagination.continueData = null;
            state.myContribsPagination.hasMore = true;
            state.myContribsPagination.batchCount = 0;
        },

        resetAllPagination: function () {
            state.resetLoaderPagination();
            state.resetMyContribsPagination();
            state.globalSeenPages.clear();
        },

        buildPrefilterRemainingBoxA: function (confirmedTitles, untestedStage2Candidates, untestedStage1Titles) {
            const combined = []
                .concat(Array.isArray(confirmedTitles) ? confirmedTitles : [])
                .concat(Array.isArray(untestedStage2Candidates) ? untestedStage2Candidates : [])
                .concat(Array.isArray(untestedStage1Titles) ? untestedStage1Titles : []);
            return _dedupeTitleArray(combined);
        }
    };

    return state;
}

// === Module: src/ui/specialPageUI.js ===
function _fallbackHtmlEscape(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function initUnifiedDupRefUI(initialMode, env) {
    const win = (env && env.window) || (typeof window !== 'undefined' ? window : {});
    const doc = (env && env.document) || win.document || (typeof document !== 'undefined' ? document : null);
    const mwObj = (env && env.mw) || win.mw || (typeof mw !== 'undefined' ? mw : {});
    const $j = (env && env.jQuery) || win.jQuery || (typeof jQuery !== 'undefined' ? jQuery : null);

    if (!doc || !$j) return;

    const client = (env && env.apiClient) || createMwApiClient(mwObj, DRM_USER_AGENT);
    const state = createSpecialPageState();
    state.setActiveMode(initialMode);

    let isInitializing = true;
    let isProgrammaticSourceSwitch = false;
    let sourceTypeUserTouched = false;

    function esc(str) {
        if (mwObj && mwObj.html && typeof mwObj.html.escape === 'function') {
            return mwObj.html.escape(String(str === undefined || str === null ? '' : str));
        }
        return _fallbackHtmlEscape(str);
    }

    function notify(msg, opts) {
        if (mwObj && typeof mwObj.notify === 'function') {
            mwObj.notify(msg, opts);
        }
    }

    function getPageUrl(title, params) {
        if (mwObj && mwObj.util && typeof mwObj.util.getUrl === 'function') {
            return mwObj.util.getUrl(title, params);
        }
        return '/wiki/' + encodeURIComponent(String(title || ''));
    }

    function getParamVal(name) {
        if (mwObj && mwObj.util && typeof mwObj.util.getParamValue === 'function') {
            return mwObj.util.getParamValue(name);
        }
        return null;
    }

    function getCfg(key) {
        if (mwObj && mwObj.config && typeof mwObj.config.get === 'function') {
            return mwObj.config.get(key);
        }
        return null;
    }

    function createDomParser() {
        const ParserCtor = (env && env.DOMParser) || win.DOMParser || (typeof DOMParser !== 'undefined' ? DOMParser : null);
        if (!ParserCtor) {
            throw new Error('DOMParser उपलब्ध नहीं है।');
        }
        return new ParserCtor();
    }

    if (mwObj && mwObj.loader && typeof mwObj.loader.load === 'function') {
        mwObj.loader.load('mediawiki.diff.styles');
    }
    if (mwObj && mwObj.util && typeof mwObj.util.addCSS === 'function') {
        mwObj.util.addCSS(
            '.drm-wrap { background:#fff; border:1px solid #a2a9b1; padding:18px; border-radius:4px; max-width:1040px; width:100%; box-sizing:border-box; font-family:sans-serif; color:#202122; }' +
            '.drm-tabs { display:flex; gap:6px; border-bottom:2px solid #c8ccd1; margin-bottom:14px; flex-wrap:wrap; }' +
            '.drm-tab-btn { padding:8px 16px; border:1px solid #c8ccd1; border-bottom:none; border-radius:4px 4px 0 0; background:#f8f9fa; color:#54595d; font-weight:bold; font-size:13px; cursor:pointer; margin-bottom:-2px; }' +
            '.drm-tab-btn.drm-tab-active { background:#fff; color:#3366cc; border-color:#3366cc; border-bottom:2px solid #fff; }' +
            '.drm-card { background:#f8f9fa; border:1px solid #c8ccd1; padding:12px 14px; border-radius:4px; margin-bottom:14px; }' +
            '.drm-card-title { font-weight:bold; font-size:13px; color:#202122; border-bottom:1px solid #eaecf0; padding-bottom:6px; margin-bottom:10px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; }' +
            '.drm-row { display:flex; gap:10px; flex-wrap:wrap; align-items:flex-end; }' +
            '.drm-label { display:block; font-size:12px; font-weight:bold; color:#54595d; margin-bottom:4px; }' +
            '.drm-input, .drm-select { width:100%; padding:5px 7px; border:1px solid #a2a9b1; border-radius:3px; background:#fff; box-sizing:border-box; font-size:13px; }' +
            '.drm-results-table-wrap { width:100%; max-width:100%; overflow-x:auto; box-sizing:border-box; }' +
            '.drm-results-table { width:100% !important; max-width:100%; table-layout:fixed; border-collapse:collapse; margin:0; font-size:13px; box-sizing:border-box; }' +
            '.drm-results-table th, .drm-results-table td { overflow-wrap:anywhere; word-wrap:break-word; vertical-align:top; min-width:0; box-sizing:border-box; }' +
            '.drm-results-title-cell a { overflow-wrap:anywhere; word-wrap:break-word; }' +
            '.drm-results-details-cell ul { margin:0; padding-left:18px; min-width:0; max-width:100%; }' +
            '.drm-results-details-cell li, .drm-results-details-cell label { overflow-wrap:anywhere; word-wrap:break-word; max-width:100%; line-height:1.45; }' +
            '.drm-detail-url, .drm-results-details-cell a, .drm-results-details-cell code { overflow-wrap:anywhere; word-break:break-all; }' +
            '.drm-diff-cell { background:#f8f9fa !important; padding:10px !important; max-width:100%; min-width:0; }' +
            '.drm-diff-header { display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:8px; padding-bottom:6px; border-bottom:1px solid #c8ccd1; font-size:12px; }' +
            '.drm-diff-header code { overflow-wrap:anywhere; word-break:break-word; }' +
            '.drm-diff-scroll { max-height:400px; overflow:auto; width:100%; max-width:100%; box-sizing:border-box; background:#fff; border:1px solid #c8ccd1; padding:6px; border-radius:3px; }' +
            '.drm-diff-scroll table.diff { width:100%; margin:0; font-size:12px; table-layout:fixed; word-wrap:break-word; overflow-wrap:anywhere; }' +
            '.drm-diff-scroll table.diff td { overflow-wrap:anywhere; word-break:break-word; }' +
            VISUAL_PREVIEW_CSS
        );
    }

    doc.title = 'द्विरुक्त सन्दर्भ प्रबन्धक - विकिपीडिया';
    $j('#firstHeading').text('द्विरुक्त सन्दर्भ प्रबन्धक (परीक्षण, टैगिंग एवं एकीकरण)');

    const html = '<div class="drm-wrap">' +

        '<p style="margin-top:0; margin-bottom:12px; font-size:13px; line-height:1.5;">यह एकीकृत उपकरण लेखों में द्विरुक्त सन्दर्भों की <strong>जाँच एवं साँचा टैगिंग</strong> तथा मानक नामित सन्दर्भों (<code>&lt;ref name="..." /&gt;</code>) में <strong>एकीकरण एवं निस्तारण</strong> दोनों कार्य एक ही स्थान पर करता है। <code>wikipedia.org</code> की प्राथमिक कड़ियों वाले सन्दर्भों को दोनों मोड में स्वतः बाहर रखा जाता है।</p>' +

        '<div id="drm-tabs" class="drm-tabs">' +
        '<button type="button" id="drm-tab-scan" class="drm-tab-btn" data-mode="scan">१. परीक्षण एवं साँचा टैगिंग (Scanner)</button>' +
        '<button type="button" id="drm-tab-fix" class="drm-tab-btn" data-mode="fix">२. सन्दर्भ एकीकरण एवं निस्तारण (Fixer)</button>' +
        '<button type="button" id="drm-tab-sandbox" class="drm-tab-btn" data-mode="sandbox">३. कस्टम विकिटेक्स्ट सैंडबॉक्स (Sandbox)</button>' +
        '</div>' +

        '<div class="drm-card">' +
        '<div class="drm-card-title">' +
        '<span>प्रथम चरण: पृष्ठ स्रोत एवं क्रमिक चयन</span>' +
        '<button id="drm-reset-pagination" type="button" class="mw-ui-button" style="padding:2px 8px; font-size:11px; cursor:pointer; display:none;">लोड क्रम रीसेट करें</button>' +
        '</div>' +

        '<div class="drm-row">' +
        '<div style="width:150px;">' +
        '<label class="drm-label">नामस्थान:</label>' +
        '<select id="drm-ns" class="drm-select">' +
        '<option value="0" selected>मुख्य (लेख - 0)</option>' +
        '<option value="2">सदस्य (User - 2)</option>' +
        '<option value="4">विकिपीडिया (Project - 4)</option>' +
        '<option value="100">प्रवेशद्वार (Portal - 100)</option>' +
        '</select>' +
        '</div>' +

        '<div style="flex:1.4; min-width:220px;">' +
        '<label class="drm-label">पृष्ठ स्रोत:</label>' +
        '<select id="drm-source-type" class="drm-select">' +
        '<option value="dupcat1">श्रेणी:डुप्लिकेट सन्दर्भों वाले सभी लेख (मुख्य)</option>' +
        '<option value="dupcat2">श्रेणी:डुप्लीकेट सन्दर्भों वाले सभी लेख (वैकल्पिक)</option>' +
        '<option value="dup_tpl">साँचा:Duplicated citations से जुड़े पृष्ठ</option>' +
        '<option value="allpages">नामस्थान के पृष्ठ (वर्णक्रमानुसार)</option>' +
        '<option value="random">नामस्थान के यादृच्छिक पृष्ठ</option>' +
        '<option value="cat">अन्य निर्दिष्ट श्रेणी से</option>' +
        '<option value="transclude">अन्य निर्दिष्ट साँचे से जुड़े पृष्ठ</option>' +
        '<option value="backlinks">निर्दिष्ट पृष्ठ से संबद्ध कड़ियाँ</option>' +
        '<option value="user">सदस्य द्वारा निर्मित पृष्ठ</option>' +
        '</select>' +
        '</div>' +

        '<div id="drm-source-input-wrap" style="flex:1.1; min-width:180px; display:none;">' +
        '<label id="drm-source-input-label" class="drm-label">नाम दर्ज करें:</label>' +
        '<input type="text" id="drm-source-input" class="drm-input" placeholder="नाम दर्ज करें..." />' +
        '</div>' +

        '<div style="width:95px;">' +
        '<label class="drm-label">बैच संख्या:</label>' +
        '<select id="drm-limit" class="drm-select">' +
        '<option value="25">25 पृष्ठ</option>' +
        '<option value="50" selected>50 पृष्ठ</option>' +
        '<option value="100">100 पृष्ठ</option>' +
        '<option value="250">250 पृष्ठ</option>' +
        '<option value="500">500 पृष्ठ</option>' +
        '</select>' +
        '</div>' +

        '<div>' +
        '<button id="drm-fetch-btn" type="button" class="mw-ui-button mw-ui-progressive" style="padding:6px 14px; cursor:pointer; font-weight:bold;">सूची (2A) में जोड़ें</button>' +
        '</div>' +
        '</div>' +

        '<div id="drm-pagination-status" style="font-size:12px; color:#14866d; font-weight:bold; margin-top:8px; display:none;"></div>' +
        '</div>' +

        '<div class="drm-card" style="background:#fcfcfc;">' +
        '<div class="drm-card-title">' +
        '<span>द्वितीय चरण: साझा कार्य-सूची (बॉक्स 2A एवं 2B)</span>' +
        '<div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">' +
        '<button id="drm-quick-random" type="button" class="mw-ui-button" style="padding:3px 9px; font-size:12px; cursor:pointer;">50 यादृच्छिक लेख जोड़ें</button>' +
        '<button id="drm-load-my-next" type="button" class="mw-ui-button" style="padding:3px 9px; font-size:12px; cursor:pointer;">मेरे निर्मित लेख जोड़ें</button>' +
        '<button id="drm-clean-btn" type="button" class="mw-ui-button" style="padding:3px 9px; font-size:12px; cursor:pointer;">सूची स्वच्छ करें</button>' +
        '<button id="drm-clear-both-btn" type="button" class="mw-ui-button" style="padding:3px 9px; font-size:12px; cursor:pointer;">दोनों बॉक्स रिक्त करें</button>' +
        '</div>' +
        '</div>' +

        '<div style="display:flex; gap:14px; flex-wrap:wrap;">' +
        '<div style="flex:1.2; min-width:300px;">' +
        '<div style="display:flex; justify-content:space-between; font-size:12px; font-weight:bold; margin-bottom:4px; color:#14866d;">' +
        '<span>बॉक्स 2A: सक्रिय कार्य-सूची</span>' +
        '<span>पृष्ठ: <b id="drm-count-a">0</b> (सत्र में पठित: <b id="drm-seen-count">0</b>)</span>' +
        '</div>' +
        '<textarea id="drm-input-a" rows="8" style="width:100%; font-family:monospace; font-size:13px; padding:8px; box-sizing:border-box; border:1px solid #a2a9b1; border-radius:3px;" placeholder="यहाँ पृष्ठों के नाम दर्ज करें अथवा प्रथम चरण से लोड करें..."></textarea>' +
        '</div>' +

        '<div style="flex:1; min-width:280px;">' +
        '<div style="display:flex; justify-content:space-between; font-size:12px; font-weight:bold; margin-bottom:4px; color:#54595d;">' +
        '<span>बॉक्स 2B: पूर्ण, स्वच्छ अथवा छोड़े गए पृष्ठ</span>' +
        '<span>पृष्ठ: <b id="drm-count-b">0</b></span>' +
        '</div>' +
        '<textarea id="drm-input-b" rows="7" readonly style="width:100%; font-family:monospace; font-size:12px; padding:8px; box-sizing:border-box; border:1px solid #c8ccd1; background:#f8f9fa; color:#54595d; border-radius:3px;" placeholder="निस्तारित अथवा स्वच्छ पृष्ठ कारण सहित यहाँ स्थानांतरित होंगे..."></textarea>' +
        '<div style="margin-top:5px; display:flex; gap:6px;">' +
        '<button id="drm-restore-b" type="button" class="mw-ui-button" style="padding:2px 8px; font-size:11px; cursor:pointer;">पुनः 2A में भेजें</button>' +
        '<button id="drm-clear-b" type="button" class="mw-ui-button" style="padding:2px 8px; font-size:11px; cursor:pointer; margin-left:auto;">केवल 2B रिक्त करें</button>' +
        '</div>' +
        '</div>' +
        '</div>' +
        '</div>' +

        '<div class="drm-card" style="background:#eaecf0;">' +
        '<div class="drm-card-title" style="border-bottom-color:#c8ccd1;">' +
        '<span id="drm-step3-title">तृतीय चरण: संचालन मापदंड एवं नियंत्रण</span>' +
        '</div>' +

        '<div style="display:flex; align-items:center; gap:16px; flex-wrap:wrap; font-size:13px; margin-bottom:10px; padding-bottom:8px; border-bottom:1px solid #d5d8dc;">' +
        '<label style="font-weight:bold;">न्यूनतम पाठ समानता: ' +
        '<select id="drm-min-sim" style="padding:3px 6px; border:1px solid #a2a9b1; border-radius:3px; background:#fff; margin-left:4px;">' +
        '<option value="0" selected>0 प्रतिशत (समान विशिष्ट URL एवं तार्किक सुरक्षा)</option>' +
        '<option value="50">50 प्रतिशत</option>' +
        '<option value="75">75 प्रतिशत</option>' +
        '<option value="90">90 प्रतिशत</option>' +
        '</select>' +
        '</label>' +

        '<label style="font-weight:bold;">समयांतराल (Delay): ' +
        '<input type="number" id="drm-delay" value="4" min="1" max="120" style="width:52px; padding:3px; margin:0 4px; text-align:center; border:1px solid #a2a9b1; border-radius:3px;" /> सेकंड' +
        '</label>' +

        '<label style="cursor:pointer;">' +
        '<input type="checkbox" id="drm-auto-clear-done" /> संपादन पूर्ण होने पर पृष्ठ को तालिका से स्वतः हटाएँ' +
        '</label>' +
        '</div>' +

        '<div id="drm-panel-scan">' +
        '<div style="display:flex; align-items:center; gap:14px; flex-wrap:wrap; font-size:13px; margin-bottom:8px;">' +
        '<label style="font-weight:bold;">निस्यंदन विधि: ' +
        '<select id="drm-filter-type" style="padding:4px 8px; border:1px solid #a2a9b1; border-radius:3px; background:#fff; margin-left:4px;">' +
        '<option value="exact_parallel" selected>पूर्ण सटीक निस्यंदन (बैच + 6x समानांतर परीक्षण)</option>' +
        '<option value="wikitext_fast">त्वरित विकिटेक्स्ट निस्यंदन</option>' +
        '</select>' +
        '</label>' +

        '<button id="drm-prefilter-btn" type="button" class="mw-ui-button" style="background:#eaf3ff; border-color:#3366cc; color:#3366cc; font-weight:bold; padding:4px 12px; cursor:pointer;">द्विरुक्त सन्दर्भ छन्नी चलाएँ</button>' +

        '<label style="font-weight:bold;">टैगिंग मोड: ' +
        '<select id="drm-scan-op-mode" style="padding:4px 8px; border:1px solid #a2a9b1; border-radius:3px; background:#fff; margin-left:4px;">' +
        '<option value="scan" selected>केवल परीक्षण एवं प्रतिवेदन (समीक्षा उपरांत टैग करें)</option>' +
        '<option value="autotag">स्वचालित टैगिंग (Duplicated citations स्वतः जोड़ें)</option>' +
        '</select>' +
        '</label>' +
        '</div>' +

        '<div style="display:flex; align-items:center; gap:18px; flex-wrap:wrap; font-size:13px; margin-bottom:10px;">' +
        '<label style="cursor:pointer;"><input type="checkbox" id="drm-skip-tagged" checked /> पूर्व से टैग किए गए तथा निर्वाचित/अच्छे लेखों को छोड़ दें</label>' +
        '<label style="cursor:pointer;"><input type="checkbox" id="drm-keep-only-dups" checked /> बॉक्स 2A में केवल द्विरुक्त सन्दर्भ युक्त लेख रखें</label>' +
        '</div>' +

        '<div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">' +
        '<button id="drm-scan-start-btn" type="button" class="mw-ui-button mw-ui-progressive" style="padding:7px 18px; cursor:pointer; font-weight:bold;">परीक्षण / टैगिंग प्रारंभ करें</button>' +
        '<button id="drm-tag-all-btn" type="button" class="mw-ui-button" style="padding:7px 14px; cursor:pointer; font-weight:bold; background:#fef6e7; border-color:#ac6600; color:#ac6600; display:none;">सभी चिह्नित पृष्ठों में क्रमशः साँचा जोड़ें</button>' +
        '<button id="drm-switch-to-fix-btn" type="button" class="mw-ui-button" style="padding:7px 12px; cursor:pointer; font-size:12px;">बॉक्स 2A के पृष्ठ एकीकरण मोड में खोलें</button>' +
        '<button id="drm-copy-report-btn" type="button" class="mw-ui-button" style="padding:7px 12px; cursor:pointer; font-size:12px; margin-left:auto; display:none;">विकिटेक्स्ट प्रतिवेदन कॉपी करें</button>' +
        '</div>' +
        '</div>' +

        '<div id="drm-panel-fix" style="display:none;">' +
        '<div style="display:flex; align-items:center; gap:14px; flex-wrap:wrap; font-size:13px; margin-bottom:8px;">' +
        '<label style="font-weight:bold;">संचालन मोड: ' +
        '<select id="drm-fix-op-mode" style="padding:4px 8px; border:1px solid #a2a9b1; border-radius:3px; background:#fff; margin-left:4px;">' +
        '<option value="review" selected>समीक्षा मोड (तालिका में अंतर देखकर सहेजें)</option>' +
        '<option value="autosave">स्वचालित संपादन मोड (सन्दर्भ एकीकृत कर स्वतः सहेजें)</option>' +
        '</select>' +
        '</label>' +

        '<label style="font-weight:bold;">एकीकरण नियम: ' +
        '<select id="drm-match-rule" style="padding:4px 8px; border:1px solid #a2a9b1; border-radius:3px; background:#fff; margin-left:4px;">' +
        '<option value="url_and_sim" selected>समान विशिष्ट URL एवं तार्किक पैरामीटर मिलान (मानक)</option>' +
        '<option value="exact_only">केवल शत-प्रतिशत समान विकिटेक्स्ट सामग्री (कठोर)</option>' +
        '</select>' +
        '</label>' +
        '</div>' +

        '<div style="display:flex; align-items:center; gap:18px; flex-wrap:wrap; font-size:13px; margin-bottom:10px;">' +
        '<label style="cursor:pointer;"><input type="checkbox" id="drm-remove-tpl" checked /> एकीकरण होने पर रखरखाव साँचा स्वतः हटाएँ</label>' +
        '<label style="cursor:pointer;"><input type="checkbox" id="drm-remove-tpl-if-clean" /> यदि कोई द्विरुक्त शेष न हो तो भी साँचा हटाएँ</label>' +
        '<label style="cursor:pointer;"><input type="checkbox" id="drm-use-rp" /> भिन्न पृष्ठों वाले समान स्रोत को <code>{{rp}}</code> साँचे से जोड़ें (वैकल्पिक)</label>' +
        '</div>' +

        '<div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">' +
        '<button id="drm-fix-start-btn" type="button" class="mw-ui-button mw-ui-progressive" style="padding:7px 18px; cursor:pointer; font-weight:bold;">एकीकरण प्रक्रिया प्रारंभ करें</button>' +
        '<button id="drm-save-all-btn" type="button" class="mw-ui-button" style="padding:7px 14px; cursor:pointer; font-weight:bold; background:#e8f2f8; border-color:#3366cc; color:#3366cc; display:none;">सभी परीक्षित संशोधनों को क्रमशः सहेजें</button>' +
        '</div>' +
        '</div>' +

        '<div id="drm-panel-sandbox" style="display:none;">' +
        '<p style="margin:0 0 8px 0; font-size:12px; color:#54595d;">किसी भी लेख का कच्चा विकिटेक्स्ट यहाँ पेस्ट करें और बिना किसी विकिपिडिया संपादन के ऑफ़लाइन परीक्षण करें:</p>' +
        '<div style="display:flex; gap:12px; flex-wrap:wrap; margin-bottom:8px;">' +
        '<div style="flex:1; min-width:280px;">' +
        '<label class="drm-label">इनपुट विकिटेक्स्ट:</label>' +
        '<textarea id="drm-sandbox-input" rows="7" style="width:100%; font-family:monospace; font-size:12px; padding:8px; box-sizing:border-box; border:1px solid #a2a9b1; border-radius:3px;" placeholder="यहाँ <ref>...</ref> युक्त विकिटेक्स्ट पेस्ट करें..."></textarea>' +
        '</div>' +
        '<div style="flex:1; min-width:280px;">' +
        '<label class="drm-label">परिणाम (एकीकृत विकिटेक्स्ट):</label>' +
        '<textarea id="drm-sandbox-output" rows="7" readonly style="width:100%; font-family:monospace; font-size:12px; padding:8px; box-sizing:border-box; border:1px solid #c8ccd1; background:#f8f9fa; border-radius:3px;" placeholder="परीक्षण के बाद नया विकिटेक्स्ट यहाँ दिखेगा..."></textarea>' +
        '</div>' +
        '</div>' +
        '<div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap;">' +
        '<button id="drm-sandbox-run-btn" type="button" class="mw-ui-button mw-ui-progressive" style="padding:6px 16px; cursor:pointer; font-weight:bold;">सैंडबॉक्स परीक्षण चलाएँ</button>' +
        '<button id="drm-sandbox-copy-btn" type="button" class="mw-ui-button" style="padding:6px 12px; cursor:pointer;" disabled>परिणाम कॉपी करें</button>' +
        '<button id="drm-sandbox-visual-btn" type="button" class="mw-ui-button" style="padding:6px 12px; cursor:pointer; background:#eaf3ff; border-color:#3366cc; color:#3366cc;">विकिटेक्स्ट + यथादृश्य पूर्वावलोकन देखें</button>' +
        '<label style="cursor:pointer; font-size:12px;"><input type="checkbox" id="drm-sandbox-use-rp" /> <code>{{rp}}</code> साँचा मोड</label>' +
        '<span id="drm-sandbox-stats" style="font-size:12px; color:#54595d;"></span>' +
        '</div>' +
        '<div id="drm-sandbox-visual-wrap" style="display:none; margin-top:10px; border:1px solid #a2a9b1; border-radius:4px; background:#fff; padding:10px;">' +
        '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; padding-bottom:6px; border-bottom:1px solid #c8ccd1;">' +
        '<strong>सैंडबॉक्स यथादृश्य अंतर एवं पूर्वावलोकन (Visual Diff &amp; Preview)</strong>' +
        '<button type="button" id="drm-sandbox-visual-close-btn" class="mw-ui-button" style="padding:2px 8px; font-size:11px; cursor:pointer;">बंद करें</button>' +
        '</div>' +
        '<div id="drm-sandbox-visual-content" style="max-height:460px; overflow:auto;"></div>' +
        '</div>' +
        '</div>' +

        '<div style="margin-top:8px;">' +
        '<button id="drm-stop-btn" type="button" class="mw-ui-button mw-ui-destructive" style="padding:7px 18px; cursor:pointer; font-weight:bold; display:none;">प्रक्रिया रोकें</button>' +
        '</div>' +
        '</div>' +

        '<div id="drm-stats" style="margin-bottom:14px; display:none; padding:10px 14px; background:#f8f9fa; border:1px solid #c8ccd1; border-radius:4px; font-size:13px;">' +
        '<div style="display:flex; justify-content:space-between; margin-bottom:6px; flex-wrap:wrap; gap:6px;">' +
        '<span><strong>प्रगति:</strong> कुल: <b id="drm-stat-total">0</b> | परीक्षित: <b id="drm-stat-done">0</b> | <span style="color:#3366cc;">कार्यवाही योग्य: <b id="drm-stat-found">0</b></span> | <span style="color:#14866d;">पूर्ण/सहेजे गए: <b id="drm-stat-saved">0</b></span> | <span style="color:#54595d;">स्वच्छ/अपरिवर्तित: <b id="drm-stat-clean">0</b></span></span>' +
        '<strong id="drm-stat-percent" style="color:#3366cc;">0%</strong>' +
        '</div>' +
        '<div style="width:100%; background:#eaecf0; height:8px; border-radius:4px; overflow:hidden;">' +
        '<div id="drm-stat-bar" style="width:0%; background:#3366cc; height:100%; transition:width 0.2s;"></div>' +
        '</div>' +
        '</div>' +

        '<div id="drm-results-wrap" style="margin-bottom:14px; display:none;">' +
        '<div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px;">' +
        '<div style="font-weight:bold; font-size:14px;">सन्दर्भ परीक्षण, एकीकरण एवं निस्तारण विवरण तालिका:</div>' +
        '<div style="display:flex; gap:6px; flex-wrap:wrap;">' +
        '<button id="drm-clear-done-rows-btn" type="button" class="mw-ui-button" style="padding:4px 10px; font-size:12px; cursor:pointer;" disabled>पूर्ण प्रविष्टियाँ हटाएँ</button>' +
        '<button id="drm-clear-table-btn" type="button" class="mw-ui-button" style="padding:4px 10px; font-size:12px; cursor:pointer;" disabled>पूरी तालिका साफ़ करें</button>' +
        '</div>' +
        '</div>' +
        '<div class="drm-results-table-wrap">' +
        '<table class="wikitable drm-results-table" style="width:100%; table-layout:fixed; margin:0; font-size:13px;">' +
        '<thead>' +
        '<tr style="background:#eaecf0;">' +
        '<th style="width:17%;">पृष्ठ शीर्षक</th>' +
        '<th style="width:48%;">विवरण (द्विरुक्त URL अथवा एकीकृत सन्दर्भ)</th>' +
        '<th style="width:13%; text-align:center;">साँचा / स्थिति</th>' +
        '<th style="width:22%; text-align:center;">कार्यवाही</th>' +
        '</tr>' +
        '</thead>' +
        '<tbody id="drm-results-tbody"></tbody>' +
        '</table>' +
        '</div>' +
        '</div>' +

        '<div>' +
        '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">' +
        '<div style="font-weight:bold; font-size:12px; color:#54595d;">प्रणाली लॉग:</div>' +
        '<button id="drm-clear-log-btn" type="button" class="mw-ui-button" style="padding:2px 8px; font-size:11px; cursor:pointer;">प्रणाली लॉग साफ़ करें</button>' +
        '</div>' +
        '<div id="drm-log" style="background:#fff; border:1px solid #c8ccd1; padding:10px; max-height:240px; overflow-y:auto; font-family:monospace; font-size:12px; line-height:1.5; border-radius:3px;">' +
        '<em style="color:#72777d;">कार्यवाही का विवरण यहाँ प्रदर्शित होगा...</em>' +
        '</div>' +
        '</div>' +

        '</div>';

    $j('#mw-content-text').html(html);

    function logMsg(msg, color) {
        const $log = $j('#drm-log');
        $log.find('em').remove();
        $log.append($j('<div>').css({ color: color || '#202122', marginBottom: '4px' }).html(msg));
        if ($log.length && $log[0]) {
            $log.scrollTop($log[0].scrollHeight);
        }
    }

    const DRAFT_STORAGE_KEY = 'drm_hiwiki_draft_v1';

    function saveDraftToSession() {
        try {
            const store = (env && env.sessionStorage) || win.sessionStorage;
            if (!store || typeof store.setItem !== 'function') return;
            store.setItem(DRAFT_STORAGE_KEY, JSON.stringify({
                boxA: $j('#drm-input-a').val() || '',
                boxB: $j('#drm-input-b').val() || '',
                mode: state.activeMode,
                useRp: $j('#drm-use-rp').is(':checked') || $j('#drm-sandbox-use-rp').is(':checked')
            }));
        } catch (e) {
            // ignore storage quota/security errors
        }
    }

    function clearDraftFromSession() {
        try {
            const store = (env && env.sessionStorage) || win.sessionStorage;
            if (store && typeof store.removeItem === 'function') {
                store.removeItem(DRAFT_STORAGE_KEY);
            }
        } catch (e) {
            // ignore
        }
    }

    function loadDraftFromSession() {
        try {
            const store = (env && env.sessionStorage) || win.sessionStorage;
            if (!store || typeof store.getItem !== 'function') return null;
            const raw = store.getItem(DRAFT_STORAGE_KEY);
            if (!raw) return null;
            return JSON.parse(raw);
        } catch (e) {
            return null;
        }
    }

    function updateCounts() {
        const countA = ($j('#drm-input-a').val() || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean).length;
        const countB = ($j('#drm-input-b').val() || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean).length;
        $j('#drm-count-a').text(countA);
        $j('#drm-count-b').text(countB);
        $j('#drm-seen-count').text(state.globalSeenPages.size);
        if (!isInitializing) {
            saveDraftToSession();
        }
    }

    function removeDiffRowFor($row) {
        const $next = $row.next('tr.drm-diff-row');
        if ($next.length) $next.remove();
    }

    function removeResultRowAndDiff($row) {
        removeDiffRowFor($row);
        $row.remove();
    }

    function updateControlsState() {
        const $tbody = $j('#drm-results-tbody');
        const totalRows = $tbody.find('tr.drm-result-row').length;
        const doneRows = $tbody.find('tr.drm-result-row[data-done="1"]').length;
        const pendingFixRows = $tbody.find('tr.drm-result-row[data-row-type="fix"][data-done="0"] .drm-single-save-btn:not(:disabled)').length;
        const pendingScanRows = $tbody.find('tr.drm-result-row[data-row-type="scan"][data-done="0"] .drm-single-tag-btn').length;

        $j('#drm-clear-done-rows-btn').prop('disabled', state.isBusy || doneRows === 0);
        $j('#drm-clear-table-btn').prop('disabled', state.isBusy || totalRows === 0);
        $j('#drm-clear-log-btn').prop('disabled', state.isBusy);
        $j('#drm-prefilter-btn, #drm-scan-start-btn, #drm-fix-start-btn').prop('disabled', state.isBusy);

        $j('#drm-results-wrap').toggle(totalRows > 0);
        $j('#drm-save-all-btn').toggle(!state.isBusy && state.activeMode === 'fix' && pendingFixRows > 0);
        $j('#drm-tag-all-btn').toggle(!state.isBusy && state.activeMode === 'scan' && pendingScanRows > 0);
        $j('#drm-copy-report-btn').toggle(state.activeMode === 'scan' && Object.keys(state.scanResultsStore).length > 0);
    }

    function setBusyState(busyFlag) {
        state.isBusy = busyFlag;
        if (busyFlag) {
            $j('#drm-stop-btn').show().prop('disabled', false).text('प्रक्रिया रोकें');
        } else {
            $j('#drm-stop-btn').hide();
        }
        updateControlsState();
    }

    function switchMode(mode) {
        if (state.isBusy) {
            notify('कृपया चल रही प्रक्रिया समाप्त होने या रुकने की प्रतीक्षा करें।', { type: 'warn' });
            return;
        }
        state.setActiveMode(mode);
        $j('.drm-tab-btn').removeClass('drm-tab-active');
        $j('#drm-tab-' + state.activeMode).addClass('drm-tab-active');

        if (state.activeMode === 'scan') {
            $j('#drm-panel-scan').show();
            $j('#drm-panel-fix').hide();
            $j('#drm-panel-sandbox').hide();
            $j('#drm-step3-title').text('तृतीय चरण: परीक्षण एवं साँचा टैगिंग नियंत्रण');
            if (!sourceTypeUserTouched && $j('#drm-source-type').val() === 'dupcat1' && !state.loaderPagination.queryKey) {
                isProgrammaticSourceSwitch = true;
                $j('#drm-source-type').val('allpages').trigger('change');
                isProgrammaticSourceSwitch = false;
            }
        } else if (state.activeMode === 'sandbox') {
            $j('#drm-panel-scan').hide();
            $j('#drm-panel-fix').hide();
            $j('#drm-panel-sandbox').show();
            $j('#drm-step3-title').text('तृतीय चरण: कस्टम विकिटेक्स्ट सैंडबॉक्स (ड्राई-रन परीक्षण)');
        } else {
            $j('#drm-panel-scan').hide();
            $j('#drm-panel-sandbox').hide();
            $j('#drm-panel-fix').show();
            $j('#drm-step3-title').text('तृतीय चरण: सन्दर्भ एकीकरण एवं निस्तारण नियंत्रण');
            if (!sourceTypeUserTouched && $j('#drm-source-type').val() === 'allpages' && !state.loaderPagination.queryKey) {
                isProgrammaticSourceSwitch = true;
                $j('#drm-source-type').val('dupcat1').trigger('change');
                isProgrammaticSourceSwitch = false;
            }
        }
        if (!isInitializing) {
            saveDraftToSession();
        }
        updateControlsState();
    }

    $j('.drm-tab-btn').on('click', function () {
        switchMode($j(this).attr('data-mode'));
    });

    $j('#drm-switch-to-fix-btn').on('click', function () {
        switchMode('fix');
        notify('एकीकरण मोड सक्रिय किया गया। अब बॉक्स 2A के पृष्ठों पर एकीकरण प्रारंभ कर सकते हैं।', { type: 'success' });
    });

    $j('#drm-source-type').on('change', function () {
        if (!isInitializing && !isProgrammaticSourceSwitch) {
            sourceTypeUserTouched = true;
        }
        const type = $j(this).val();
        const $wrap = $j('#drm-source-input-wrap');
        const $lbl = $j('#drm-source-input-label');
        const $inp = $j('#drm-source-input');

        if (type === 'dupcat1' || type === 'dupcat2' || type === 'dup_tpl' || type === 'random') {
            $wrap.hide();
        } else {
            $wrap.show();
            if (type === 'allpages') {
                $lbl.text('प्रारंभिक अक्षर (वैकल्पिक):');
                $inp.val('').attr('placeholder', 'उदाहरण: अ, भा अथवा रिक्त छोड़ें...');
            } else if (type === 'cat') {
                $lbl.text('श्रेणी का नाम:');
                $inp.val('').attr('placeholder', 'उदाहरण: भारत के राज्य');
            } else if (type === 'transclude') {
                $lbl.text('साँचे का नाम:');
                $inp.val('').attr('placeholder', 'उदाहरण: Cite web');
            } else if (type === 'backlinks') {
                $lbl.text('पृष्ठ का नाम:');
                $inp.val('').attr('placeholder', 'उदाहरण: भारत');
            } else if (type === 'user') {
                $lbl.text('सदस्य नाम:');
                $inp.val(getCfg('wgUserName') || '').attr('placeholder', 'सदस्य का नाम');
            }
        }

        state.resetLoaderPagination();
        $j('#drm-fetch-btn').text('सूची (2A) में जोड़ें');
        $j('#drm-pagination-status').hide();
    });

    switchMode(state.activeMode);
    isProgrammaticSourceSwitch = true;
    $j('#drm-source-type').trigger('change');
    isProgrammaticSourceSwitch = false;
    isInitializing = false;

    const urlTarget = getParamVal('targetpage');
    const restoredDraft = loadDraftFromSession();
    if (urlTarget) {
        $j('#drm-input-a').val(urlTarget);
        updateCounts();
    } else if (restoredDraft) {
        if (restoredDraft.boxA) $j('#drm-input-a').val(restoredDraft.boxA);
        if (restoredDraft.boxB) $j('#drm-input-b').val(restoredDraft.boxB);
        if (typeof restoredDraft.useRp === 'boolean') {
            $j('#drm-use-rp, #drm-sandbox-use-rp').prop('checked', restoredDraft.useRp);
        }
        if (restoredDraft.mode && !getParamVal('mode')) {
            switchMode(restoredDraft.mode);
        }
        updateCounts();
    }

    $j('#drm-input-a').on('input', updateCounts);

    $j('#drm-min-sim').on('change', function () {
        const changed = state.setMinSimPct($j(this).val());
        if (changed) {
            updateControlsState();
        }
    });

    function appendTitlesToBoxA(titles, skipSeenCheck) {
        const existingList = ($j('#drm-input-a').val() || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
        const existingSet = new Set(existingList);
        let added = 0;

        for (let i = 0; i < titles.length; i++) {
            const t = String(titles[i] || '').trim();
            if (!t) continue;
            if (!skipSeenCheck && state.globalSeenPages.has(t)) continue;
            if (!existingSet.has(t)) {
                existingList.push(t);
                existingSet.add(t);
                state.globalSeenPages.add(t);
                added++;
            }
        }
        $j('#drm-input-a').val(existingList.join('\n'));
        updateCounts();
        return added;
    }

    function removeTitleFromBoxA(inputTitle, resolvedTitle) {
        const normInput = state.normalizeTitleKey(inputTitle);
        const normResolved = state.normalizeTitleKey(resolvedTitle);
        const filtered = ($j('#drm-input-a').val() || '').split('\n').filter(function (line) {
            const cl = line.split(OPEN_LINK).join('').split(CLOSE_LINK).join('').trim();
            if (!cl) return false;
            const normCl = state.normalizeTitleKey(cl);
            return (!normInput || normCl !== normInput) && (!normResolved || normCl !== normResolved);
        });
        $j('#drm-input-a').val(filtered.join('\n'));
        updateCounts();
    }

    function moveTitleToBoxB(title, note, removeFromA, originalInputTitle) {
        state.globalSeenPages.add(title);
        if (removeFromA) {
            removeTitleFromBoxA(originalInputTitle || title, title);
        }
        const currB = ($j('#drm-input-b').val() || '').split('\n').filter(Boolean);
        currB.push(title + ' [' + note + ']');
        $j('#drm-input-b').val(currB.join('\n'));
        updateCounts();
    }

    $j('#drm-reset-pagination').on('click', function () {
        state.resetAllPagination();
        $j('#drm-fetch-btn').text('सूची (2A) में जोड़ें');
        $j('#drm-load-my-next').text('मेरे निर्मित लेख जोड़ें');
        $j('#drm-pagination-status').hide();
        $j(this).hide();
        updateCounts();
        notify('लोड क्रम एवं सत्र इतिहास प्रारंभ से रीसेट कर दिया गया है।', { type: 'success' });
    });

    $j('#drm-fetch-btn').on('click', async function () {
        const sourceType = $j('#drm-source-type').val();
        const nsVal = $j('#drm-ns').val();
        const inputVal = ($j('#drm-source-input').val() || '').split(OPEN_LINK).join('').split(CLOSE_LINK).join('').trim();
        const limitVal = parseInt($j('#drm-limit').val(), 10) || 50;

        if ((sourceType === 'cat' || sourceType === 'transclude' || sourceType === 'backlinks' || sourceType === 'user') && !inputVal) {
            notify('कृपया आवश्यक नाम दर्ज करें।', { type: 'warn' });
            $j('#drm-source-input').focus();
            return;
        }

        const currentKey = sourceType + '::' + nsVal + '::' + inputVal.toLowerCase();
        if (sourceType !== 'random' && state.loaderPagination.queryKey !== currentKey) {
            state.resetLoaderPagination();
            state.loaderPagination.queryKey = currentKey;
        }

        const $btn = $j(this);
        $btn.prop('disabled', true).text('लोड हो रहा है...');

        try {
            const batchRes = await client.fetchSourceBatch(sourceType, {
                ns: nsVal,
                inputVal: inputVal,
                limit: limitVal,
                continueData: state.loaderPagination.continueData
            });

            state.loaderPagination.continueData = batchRes.continueData;
            state.loaderPagination.hasMore = batchRes.hasMore;

            if (batchRes.titles.length > 0) {
                state.loaderPagination.batchCount++;
                const added = appendTitlesToBoxA(batchRes.titles, false);
                state.loaderPagination.totalLoaded += added;
                $j('#drm-reset-pagination').show();
                const $st = $j('#drm-pagination-status').show();

                if (sourceType === 'random') {
                    $btn.prop('disabled', false).text('अगले यादृच्छिक पृष्ठ जोड़ें');
                    $st.text('बैच ' + state.loaderPagination.batchCount + ' पूर्ण: ' + added + ' नए पृष्ठ जोड़े गए।');
                } else if (state.loaderPagination.hasMore) {
                    $btn.prop('disabled', false).text('अगले पृष्ठ जोड़ें (बैच ' + (state.loaderPagination.batchCount + 1) + ')');
                    $st.text('बैच ' + state.loaderPagination.batchCount + ' पूर्ण (' + added + ' नए पृष्ठ, कुल: ' + state.loaderPagination.totalLoaded + ')। आगे के पृष्ठ उपलब्ध हैं।');
                } else {
                    $btn.prop('disabled', false).text('सभी पृष्ठ लोड हो चुके हैं');
                    $st.text('सभी उपलब्ध पृष्ठ लोड हो चुके हैं (कुल लोड: ' + state.loaderPagination.totalLoaded + ')।');
                }
                notify(added + ' नए पृष्ठ बॉक्स 2A में जोड़े गए।', { type: 'success' });
            } else {
                $btn.prop('disabled', false).text('सूची (2A) में जोड़ें');
                notify('इस स्रोत में आगे कोई पृष्ठ उपलब्ध नहीं है।', { type: 'warn' });
            }
        } catch (err) {
            $btn.prop('disabled', false).text('सूची (2A) में जोड़ें');
            notify('पृष्ठ लोड करने में त्रुटि: ' + formatMwApiError(err), { type: 'error' });
        }
    });

    $j('#drm-quick-random').on('click', async function () {
        const $btn = $j(this).prop('disabled', true).text('लोड हो रहा है...');
        try {
            const batchRes = await client.fetchSourceBatch('random', {
                ns: $j('#drm-ns').val(),
                limit: 50
            });
            const added = appendTitlesToBoxA(batchRes.titles, false);
            $j('#drm-reset-pagination').show();
            notify(added + ' नए यादृच्छिक पृष्ठ जोड़े गए।', { type: 'success' });
        } catch (err) {
            notify('यादृच्छिक पृष्ठ लोड करने में त्रुटि: ' + formatMwApiError(err), { type: 'error' });
        }
        $btn.prop('disabled', false).text('50 यादृच्छिक लेख जोड़ें');
    });

    $j('#drm-load-my-next').on('click', async function () {
        const userName = getCfg('wgUserName');
        if (!userName) {
            notify('कृपया अपने निर्मित लेख लोड करने के लिए लॉग-इन करें।', { type: 'warn' });
            return;
        }

        const $btn = $j(this);
        const nsVal = $j('#drm-ns').val();
        const limitVal = parseInt($j('#drm-limit').val(), 10) || 50;

        if (state.myContribsPagination.ns !== nsVal) {
            state.resetMyContribsPagination();
            state.myContribsPagination.ns = nsVal;
        }
        if (!state.myContribsPagination.hasMore && state.myContribsPagination.batchCount > 0) {
            notify('आपके द्वारा निर्मित सभी पृष्ठ लोड हो चुके हैं।', { type: 'warn' });
            return;
        }

        $btn.prop('disabled', true).text('लोड हो रहा है...');
        try {
            const batchRes = await client.fetchSourceBatch('user', {
                ns: nsVal,
                inputVal: userName,
                limit: limitVal,
                continueData: state.myContribsPagination.continueData
            });

            state.myContribsPagination.continueData = batchRes.continueData;
            state.myContribsPagination.hasMore = batchRes.hasMore;

            if (batchRes.titles.length > 0) {
                state.myContribsPagination.batchCount++;
                const added = appendTitlesToBoxA(batchRes.titles, false);
                $j('#drm-reset-pagination').show();
                $btn.prop('disabled', false).text(
                    state.myContribsPagination.hasMore
                        ? ('आगे के लेख जोड़ें (बैच ' + (state.myContribsPagination.batchCount + 1) + ')')
                        : 'सभी निर्मित लेख लोड हुए'
                );
                notify(added + ' नए लेख जोड़े गए।', { type: 'success' });
            } else {
                $btn.prop('disabled', false).text('मेरे निर्मित लेख जोड़ें');
                notify('कोई नया निर्मित पृष्ठ नहीं मिला।', { type: 'warn' });
            }
        } catch (err) {
            $btn.prop('disabled', false).text('मेरे निर्मित लेख जोड़ें');
            notify('लेख लोड करने में त्रुटि: ' + formatMwApiError(err), { type: 'error' });
        }
    });

    $j('#drm-clean-btn').on('click', function () {
        const cleaned = cleanWorklistLines($j('#drm-input-a').val() || '');
        $j('#drm-input-a').val(cleaned.join('\n'));
        updateCounts();
    });

    $j('#drm-clear-both-btn').on('click', function () {
        $j('#drm-input-a').val('');
        $j('#drm-input-b').val('');
        updateCounts();
        clearDraftFromSession();
    });

    $j('#drm-restore-b').on('click', function () {
        const lines = ($j('#drm-input-b').val() || '').split('\n').map(function (s) {
            return s.replace(/\s*\[[^\]]*\]$/, '').trim();
        }).filter(Boolean);
        if (!lines.length) {
            notify('बॉक्स 2B रिक्त है।', { type: 'warn' });
            return;
        }
        const count = appendTitlesToBoxA(lines, true);
        $j('#drm-input-b').val('');
        updateCounts();
        notify(count + ' पृष्ठ पुनः बॉक्स 2A में भेजे गए।', { type: 'success' });
    });

    $j('#drm-clear-b').on('click', function () {
        $j('#drm-input-b').val('');
        updateCounts();
    });

    $j('#drm-stop-btn').on('click', function () {
        state.isStopRequested = true;
        $j(this).prop('disabled', true).text('रोका जा रहा है...');
    });

    $j('#drm-clear-done-rows-btn').on('click', function () {
        const $doneRows = $j('#drm-results-tbody tr.drm-result-row[data-done="1"]');
        const count = $doneRows.length;
        const doneTitles = [];
        $doneRows.each(function () {
            const $r = $j(this);
            const t = $r.attr('data-title');
            if (t) doneTitles.push(t);
            removeResultRowAndDiff($r);
        });
        state.removeDoneResultEntries(doneTitles);
        updateControlsState();
        if (count > 0) notify(count + ' पूर्ण प्रविष्टियाँ तालिका से हटाई गईं।', { type: 'success' });
    });

    $j('#drm-clear-table-btn').on('click', function () {
        $j('#drm-results-tbody').empty();
        state.clearAllResults();
        updateControlsState();
        notify('विवरण तालिका पूरी तरह साफ़ कर दी गई है।', { type: 'success' });
    });

    $j('#drm-clear-log-btn').on('click', function () {
        $j('#drm-log').html('<em style="color:#72777d;">प्रणाली लॉग साफ़ कर दिया गया है...</em>');
    });

    function copyTextWithFallback(text, successMsg) {
        const nav = (env && env.navigator) || win.navigator || (typeof navigator !== 'undefined' ? navigator : null);
        const okMsg = successMsg || 'विकिटेक्स्ट प्रतिवेदन कॉपी कर लिया गया है।';

        function tryTextareaCopy() {
            try {
                const ta = doc.createElement('textarea');
                ta.value = text;
                ta.setAttribute('readonly', '');
                ta.style.position = 'fixed';
                ta.style.left = '-9999px';
                doc.body.appendChild(ta);
                ta.select();
                const ok = typeof doc.execCommand === 'function' ? doc.execCommand('copy') : false;
                ta.remove();
                return Boolean(ok);
            } catch (e) {
                return false;
            }
        }

        if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
            nav.clipboard.writeText(text).then(function () {
                notify(okMsg, { type: 'success' });
            }).catch(function () {
                if (tryTextareaCopy()) {
                    notify(okMsg, { type: 'success' });
                } else {
                    notify('क्लिपबोर्ड पर कॉपी करने में त्रुटि हुई।', { type: 'error' });
                }
            });
            return;
        }

        if (tryTextareaCopy()) {
            notify(okMsg, { type: 'success' });
        } else {
            notify('क्लिपबोर्ड पर कॉपी करने में त्रुटि हुई।', { type: 'error' });
        }
    }

    function _runSafeFixAnalysis(wikitext, matchRule, minSimPct, removeTpl, removeTplIfClean, useRp, selectedClusterIndices) {
        const opts = { useRpTemplate: Boolean(useRp) };
        if (selectedClusterIndices !== undefined) {
            opts.selectedClusterIndices = selectedClusterIndices;
        }
        // Safe template removal: never pass 'always'; remove on 0 merges only if removeTplIfClean is checked,
        // or when merges/collapses occurred and removeTpl is checked (both strictly gated by !hasRemainingDuplicates).
        let analysis = consolidateDuplicateRefsInWikitext(
            wikitext,
            matchRule,
            minSimPct,
            removeTplIfClean ? 'if_clean' : false,
            opts
        );
        if (!removeTplIfClean && removeTpl && (analysis.mergedCount > 0 || analysis.collapsedRepeatCount > 0 || analysis.cleanedCiteEchoCount > 0) && !analysis.hasRemainingDuplicates) {
            analysis = consolidateDuplicateRefsInWikitext(wikitext, matchRule, minSimPct, 'if_clean', opts);
        }
        return analysis;
    }

    $j('#drm-use-rp').on('change', function () {
        $j('#drm-sandbox-use-rp').prop('checked', $j(this).is(':checked'));
        if (!isInitializing) saveDraftToSession();
    });

    $j('#drm-sandbox-use-rp').on('change', function () {
        $j('#drm-use-rp').prop('checked', $j(this).is(':checked'));
        if (!isInitializing) saveDraftToSession();
    });

    function _executeSandboxRun() {
        const inputText = $j('#drm-sandbox-input').val() || '';
        if (!inputText.trim()) {
            notify('कृपया परीक्षण के लिए विकिटेक्स्ट दर्ज करें।', { type: 'warn' });
            $j('#drm-sandbox-input').focus();
            return null;
        }
        const matchRule = $j('#drm-match-rule').val() || 'url_and_sim';
        let minSimPct = parseInt($j('#drm-min-sim').val(), 10);
        if (isNaN(minSimPct)) minSimPct = 0;
        const removeTpl = $j('#drm-remove-tpl').is(':checked');
        const removeTplIfClean = $j('#drm-remove-tpl-if-clean').is(':checked');
        const useRp = $j('#drm-sandbox-use-rp').is(':checked');

        const res = _runSafeFixAnalysis(inputText, matchRule, minSimPct, removeTpl, removeTplIfClean, useRp);
        $j('#drm-sandbox-output').val(res.newWikitext);
        $j('#drm-sandbox-copy-btn').prop('disabled', !res.changed);
        if (res.changed) {
            const extraNotes = [];
            if (Array.isArray(res.details)) {
                let upgradedCount = 0;
                const enrichedList = [];
                for (let di = 0; di < res.details.length; di++) {
                    const dd = res.details[di];
                    if (dd.canonicalUpgraded) upgradedCount++;
                    if (Array.isArray(dd.enrichedFields)) {
                        for (let ei = 0; ei < dd.enrichedFields.length; ei++) {
                            if (enrichedList.indexOf(dd.enrichedFields[ei]) === -1) {
                                enrichedList.push(dd.enrichedFields[ei]);
                            }
                        }
                    }
                }
                if (upgradedCount > 0) {
                    extraNotes.push('प्रामाणिक चयन: ' + upgradedCount);
                }
                if (enrichedList.length > 0) {
                    extraNotes.push('समाहित मेटाडेटा: ' + enrichedList.join(', '));
                }
            }
            const extraHtml = extraNotes.length > 0
                ? ' | <span style="color:#5b21b6; font-size:12px;">' + esc(extraNotes.join(' • ')) + '</span>'
                : '';
            $j('#drm-sandbox-stats').html(
                '<span style="color:#14866d; font-weight:bold;">' + esc(buildFixShortNote(res)) + '</span>' +
                extraHtml +
                ' | <small>सारांश: <code>' + esc(buildFixEditSummary(res)) + '</code></small>'
            );
        } else {
            $j('#drm-sandbox-stats').html('<span style="color:#54595d;">कोई द्विरुक्त सन्दर्भ परिवर्तन नहीं मिला।</span>');
        }
        return { inputText: inputText, res: res };
    }

    $j('#drm-sandbox-run-btn').on('click', function () {
        $j('#drm-sandbox-visual-wrap').hide();
        _executeSandboxRun();
    });

    $j('#drm-sandbox-visual-btn').on('click', async function () {
        const runData = _executeSandboxRun();
        if (!runData) return;

        const $btn = $j(this);
        const $wrap = $j('#drm-sandbox-visual-wrap');
        const $content = $j('#drm-sandbox-visual-content');
        $btn.prop('disabled', true).text('पूर्वावलोकन लोड हो रहा है...');
        $wrap.show();
        $content.html('<div style="padding:10px; color:#54595d;">विकिपिडिया पार्सर से यथादृश्य पूर्वावलोकन तैयार किया जा रहा है...</div>');

        try {
            const oldPreviewWt = ensurePreviewRefList(runData.inputText);
            const newPreviewWt = ensurePreviewRefList(runData.res.newWikitext);
            const pair = await client.parseVisualComparison('सैंडबॉक्स_परीक्षण', oldPreviewWt, newPreviewWt);
            const visHtml = buildVisualDiffAndPreviewHtml(doc, pair.oldHtml, pair.newHtml, {
                templateRemoved: runData.res.templateRemoved,
                oldWikitext: runData.inputText,
                newWikitext: runData.res.newWikitext
            });
            $content.html(visHtml);
            wireVisualSubtabs(doc.getElementById('drm-sandbox-visual-content'));
        } catch (err) {
            $content.html('<div style="padding:10px; color:#d33;">यथादृश्य पूर्वावलोकन लोड करने में त्रुटि: ' + esc(formatMwApiError(err)) + '</div>');
        } finally {
            $btn.prop('disabled', false).text('विकिटेक्स्ट + यथादृश्य पूर्वावलोकन देखें');
        }
    });

    $j('#drm-sandbox-visual-close-btn').on('click', function () {
        $j('#drm-sandbox-visual-wrap').hide();
    });

    $j('#drm-sandbox-copy-btn').on('click', function () {
        const outText = $j('#drm-sandbox-output').val() || '';
        if (!outText) return;
        copyTextWithFallback(outText, 'सैंडबॉक्स परिणामी विकिटेक्स्ट कॉपी कर लिया गया है।');
    });

    $j('#drm-copy-report-btn').on('click', function () {
        const keys = Object.keys(state.scanResultsStore);
        if (!keys.length) return;
        const lines = keys.map(function (t) {
            return '* ' + OPEN_LINK + t + CLOSE_LINK + ' — (' + state.scanResultsStore[t].duplicateInfo.length + ' द्विरुक्त सन्दर्भ)';
        });
        const report = '== द्विरुक्त सन्दर्भों वाले लेख ==\n' + lines.join('\n');
        copyTextWithFallback(report);
    });

    function buildDoneCell(pageTitle, doneText) {
        const diffUrl = getPageUrl(pageTitle, { diff: 'cur', oldid: 'prev' });
        return '<span style="color:#14866d; font-weight:bold;">' + esc(doneText) + '</span><br/>' +
            '<small><a href="' + esc(diffUrl) + '" target="_blank">(अंतर देखें)</a></small><br/>' +
            '<button type="button" class="mw-ui-button drm-remove-row-btn" style="margin-top:4px; padding:2px 8px; font-size:11px; cursor:pointer;">हटाएँ</button>';
    }

    function upsertTableRow(pageTitle, rowType, detailsHtml, statusHtml, actionHtml, isDone) {
        if (isDone && $j('#drm-auto-clear-done').is(':checked')) {
            return;
        }
        const $tbody = $j('#drm-results-tbody');
        const targetKey = state.normalizeTitleKey(pageTitle);
        $tbody.find('tr.drm-result-row').filter(function () {
            return state.normalizeTitleKey($j(this).attr('data-title')) === targetKey;
        }).each(function () {
            removeResultRowAndDiff($j(this));
        });

        const $row = $j('<tr>')
            .addClass('drm-result-row')
            .attr('data-title', pageTitle)
            .attr('data-row-type', rowType)
            .attr('data-done', isDone ? '1' : '0')
            .append(
                $j('<td class="drm-results-title-cell">').html('<a href="' + esc(getPageUrl(pageTitle)) + '" target="_blank" style="font-weight:bold;">' + esc(pageTitle) + '</a>'),
                $j('<td class="drm-results-details-cell">').html(detailsHtml),
                $j('<td style="text-align:center;">').html(statusHtml),
                $j('<td style="text-align:center;">').html(actionHtml)
            );

        $tbody.append($row);
        updateControlsState();
    }

    function addScanResultRow(pageTitle, duplicateInfo, statusInfo) {
        let detailsHtml = '<ul style="margin:0; padding-left:18px;">';
        for (let i = 0; i < duplicateInfo.length; i++) {
            const d = duplicateInfo[i];
            const refBadges = d.refs.map(function (r, idx) {
                const refNum = r.num !== undefined ? r.num : r.number;
                const simText = idx > 0 && r.simStr ? (' <small style="color:#14866d;">(' + esc(r.simStr) + ')</small>') : '';
                return '<b>[' + esc(refNum) + ']</b>' + simText;
            }).join(', ');
            const labelHtml = (d.url && /^https?:\/\//i.test(d.url))
                ? '<a class="drm-detail-url" href="' + esc(d.url) + '" target="_blank" rel="noopener noreferrer" style="overflow-wrap:anywhere; word-break:break-all;">' + esc(d.url) + '</a>'
                : '<code class="drm-detail-url" style="overflow-wrap:anywhere; word-break:break-all;">' + esc(d.key || d.url || '') + '</code>';
            const lowSimWarn = (state.currentMinSimPct === 0 && typeof d.minSim === 'number' && d.minSim < 40)
                ? ' <span class="drm-lowsim-warn" style="color:#ac6600; background:#fef6e7; border:1px solid #fc3; border-radius:2px; padding:1px 5px; font-size:11px; font-weight:bold;">⚠ कम समानता (' + esc(d.minSim) + '%)</span>'
                : '';
            detailsHtml += '<li style="margin-bottom:4px; overflow-wrap:anywhere; word-wrap:break-word;">' + labelHtml + ' — क्रमांक: ' + refBadges + lowSimWarn + '</li>';
        }
        detailsHtml += '</ul>';

        const isDone = Boolean(statusInfo.taggedNow || statusInfo.alreadyTagged || statusInfo.isGAFA);
        const statusHtml = statusInfo.taggedNow
            ? '<span style="color:#14866d; font-weight:bold;">साँचा जोड़ा गया</span>'
            : (statusInfo.alreadyTagged
                ? '<span style="color:#72777d;">पूर्व से टैग</span>'
                : (statusInfo.isGAFA ? '<span style="color:#ac6600;">निर्वाचित/अच्छा</span>' : '<span style="color:#d33;">टैग लंबित</span>'));

        let actionHtml;
        if (statusInfo.taggedNow) {
            actionHtml = buildDoneCell(pageTitle, 'साँचा जोड़ा गया');
        } else if (statusInfo.alreadyTagged || statusInfo.isGAFA) {
            actionHtml = '<button type="button" class="mw-ui-button drm-remove-row-btn" style="padding:2px 8px; font-size:11px; cursor:pointer;">हटाएँ</button>';
        } else {
            actionHtml = '<div style="display:flex; flex-direction:column; gap:4px; align-items:center;">' +
                '<button type="button" class="mw-ui-button mw-ui-progressive drm-single-tag-btn" style="padding:4px 10px; font-size:12px; cursor:pointer; width:100%;">साँचा जोड़ें</button>' +
                '<button type="button" class="mw-ui-button drm-remove-row-btn" style="padding:2px 8px; font-size:11px; cursor:pointer;">हटाएँ</button>' +
                '</div>';
        }

        upsertTableRow(pageTitle, 'scan', detailsHtml, statusHtml, actionHtml, isDone);
    }

    function buildFixDetailsHtml(res, isSavedNow) {
        if (res.details && res.details.length > 0) {
            let detailsHtml = '<ul style="margin:0; padding-left:18px;">';
            for (let i = 0; i < res.details.length; i++) {
                const d = res.details[i];
                const cIdx = typeof d.clusterIndex === 'number' ? d.clusterIndex : i;
                const isChecked = d.selected !== false;
                const chkHtml = isSavedNow
                    ? ''
                    : '<input type="checkbox" class="drm-cluster-chk" data-cluster-index="' + esc(cIdx) + '"' + (isChecked ? ' checked' : '') + ' style="margin-right:5px; cursor:pointer;" />';
                const rpBadge = d.isRpCluster ? ' <span style="color:#3366cc; font-size:11px; font-weight:bold;">({{rp}})</span>' : '';
                const ldrBadge = d.isLdrMatch ? ' <span style="color:#14866d; font-size:11px; font-weight:bold;">(LDR)</span>' : '';
                const canonicalBadge = d.canonicalUpgraded
                    ? ' <span class="drm-canonical-badge" style="color:#5b21b6; background:#f3e8ff; border:1px solid #c4b5fd; border-radius:2px; padding:0 4px; font-size:11px; font-weight:bold;" title="सबसे उचित और मानक सन्दर्भ को मुख्य चुना गया">(प्रामाणिक चयन)</span>'
                    : '';
                const citeEchoBadge = d.cleanedCiteEcho
                    ? ' <span class="drm-cite-echo-badge" style="color:#14866d; font-size:11px; font-weight:bold;" title="सन्दर्भ के भीतर दोहराया गया HTML cite टैग हटाया गया">(दोहराया &lt;cite&gt; साफ़)</span>'
                    : '';
                const enrichedBadge = (Array.isArray(d.enrichedFields) && d.enrichedFields.length > 0)
                    ? ' <span class="drm-enriched-badge" style="color:#14866d; font-size:11px; font-weight:bold;" title="अन्य सन्दर्भ से सुरक्षित समाहित पैरामीटर">(+समाहित: ' + esc(d.enrichedFields.join(', ')) + ')</span>'
                    : '';
                const minSimVal = typeof d.minSimPct === 'number' ? d.minSimPct : null;
                const effectiveMinSim = typeof res.minSimPct === 'number' ? res.minSimPct : state.currentMinSimPct;
                const simWarnBadge = (effectiveMinSim === 0 && minSimVal !== null && minSimVal < 40)
                    ? ' <span class="drm-lowsim-warn" style="color:#ac6600; background:#fef6e7; border:1px solid #fc3; border-radius:2px; padding:1px 5px; font-size:11px; font-weight:bold;">⚠ कम समानता (' + esc(minSimVal) + '%)</span>'
                    : '';
                detailsHtml += '<li style="' + (isChecked ? '' : 'opacity:0.55; ') + 'margin-bottom:4px; overflow-wrap:anywhere; word-wrap:break-word;"><label style="cursor:pointer; overflow-wrap:anywhere; word-wrap:break-word;">' +
                    chkHtml + '<code style="overflow-wrap:anywhere; word-break:break-all;">name="' + esc(d.refName) + '"</code> — ' + d.count + ' सन्दर्भ एकीकृत (<span class="drm-detail-url" style="overflow-wrap:anywhere; word-break:break-all;">' + esc(d.url) + '</span>)' +
                    rpBadge + ldrBadge + canonicalBadge + citeEchoBadge + enrichedBadge + simWarnBadge + '</label></li>';
            }
            if (res.collapsedRepeatCount > 0) {
                detailsHtml += '<li>' + res.collapsedRepeatCount + ' लगातार दोहराए गए नामित सन्दर्भ टैग हटाए गए</li>';
            }
            if (res.cleanedCiteEchoCount > 0) {
                detailsHtml += '<li>' + res.cleanedCiteEchoCount + ' सन्दर्भों से दोहराया गया &lt;cite&gt; HTML साँचा साफ़ किया गया</li>';
            }
            detailsHtml += '</ul>';
            return detailsHtml;
        }
        const extraNotes = [];
        if (res.collapsedRepeatCount > 0) {
            extraNotes.push(res.collapsedRepeatCount + ' लगातार दोहराए गए नामित सन्दर्भ टैग हटाए गए');
        }
        if (res.cleanedCiteEchoCount > 0) {
            extraNotes.push(res.cleanedCiteEchoCount + ' सन्दर्भों से दोहराया गया &lt;cite&gt; HTML साँचा साफ़ किया गया');
        }
        if (extraNotes.length > 0) {
            return '<span>' + extraNotes.join('; ') + '</span>';
        }
        return '<span>कोई द्विरुक्त सन्दर्भ नहीं (केवल रखरखाव साँचा विलोपन)</span>';
    }

    function addFixResultRow(pageTitle, res, isSavedNow) {
        const detailsHtml = buildFixDetailsHtml(res, isSavedNow);

        const statusHtml = res.templateRemoved
            ? '<span style="color:#14866d; font-weight:bold;">साँचा हटाया गया</span>'
            : '<span style="color:#72777d;">लागू नहीं</span>';

        const canSave = Boolean(res.changed);
        const actionHtml = isSavedNow
            ? buildDoneCell(pageTitle, 'संशोधन सहेजा गया')
            : '<div style="display:flex; flex-direction:column; gap:4px; align-items:center;">' +
              '<button type="button" class="mw-ui-button mw-ui-progressive drm-single-save-btn"' + (canSave ? '' : ' disabled') + ' style="padding:4px 10px; font-size:12px; cursor:pointer; width:100%;">संशोधन सहेजें</button>' +
              '<div style="display:flex; gap:4px; width:100%; justify-content:center; flex-wrap:wrap;">' +
              '<button type="button" class="mw-ui-button drm-diff-preview-btn" style="padding:2px 7px; font-size:11px; cursor:pointer; flex:1;">अंतर देखें</button>' +
              '<button type="button" class="mw-ui-button drm-visual-preview-btn" style="padding:2px 7px; font-size:11px; cursor:pointer; background:#eaf3ff; border-color:#3366cc; color:#3366cc;">यथादृश्य</button>' +
              '<button type="button" class="mw-ui-button drm-remove-row-btn" style="padding:2px 7px; font-size:11px; cursor:pointer;">हटाएँ</button>' +
              '</div>' +
              '</div>';

        upsertTableRow(pageTitle, 'fix', detailsHtml, statusHtml, actionHtml, isSavedNow);
    }

    $j('#drm-results-tbody').on('change', '.drm-cluster-chk', function () {
        const $row = $j(this).closest('tr.drm-result-row');
        const title = $row.attr('data-title');
        const stored = state.getFixResult(title);
        if (!stored || !stored.origWikitext) return;

        const selectedIndices = [];
        $row.find('.drm-cluster-chk:checked').each(function () {
            const idxVal = parseInt($j(this).attr('data-cluster-index'), 10);
            if (!isNaN(idxVal)) selectedIndices.push(idxVal);
        });

        const updated = _runSafeFixAnalysis(
            stored.origWikitext,
            stored.matchRule,
            stored.minSimPct,
            stored.removeTpl,
            stored.removeTplIfClean,
            stored.useRp,
            selectedIndices
        );
        updated.revid = stored.revid;
        updated.timestamp = stored.timestamp;
        updated.origWikitext = stored.origWikitext;
        updated.matchRule = stored.matchRule;
        updated.minSimPct = stored.minSimPct;
        updated.removeTpl = stored.removeTpl;
        updated.removeTplIfClean = stored.removeTplIfClean;
        updated.useRp = stored.useRp;

        delete updated.cachedDiffHtml;
        delete updated.cachedVisualDiffHtml;
        removeDiffRowFor($row);
        $row.find('.drm-diff-preview-btn').text('अंतर देखें');

        state.setFixResult(title, updated);

        $row.find('td').eq(1).html(buildFixDetailsHtml(updated, false));
        $row.find('td').eq(2).html(
            updated.templateRemoved
                ? '<span style="color:#14866d; font-weight:bold;">साँचा हटाया गया</span>'
                : '<span style="color:#72777d;">लागू नहीं</span>'
        );
        $row.find('.drm-single-save-btn').prop('disabled', !updated.changed);
        updateControlsState();
    });

    $j('#drm-results-tbody').on('click', '.drm-remove-row-btn', function () {
        const $row = $j(this).closest('tr.drm-result-row');
        const title = $row.attr('data-title');
        if (title) {
            state.removeResultEntry(title);
        }
        removeResultRowAndDiff($row);
        updateControlsState();
    });

    async function _renderRowDiffContent($diffRow, title, stored, mode) {
        const $scroll = $diffRow.find('.drm-diff-scroll');
        $diffRow.attr('data-diff-mode', mode);
        $diffRow.find('.drm-diff-tab-wt').removeClass('drm-diff-tab-active');
        $diffRow.find('.drm-diff-tab-vis').removeClass('drm-diff-tab-active');
        if (mode === 'visual') {
            $diffRow.find('.drm-diff-tab-vis').addClass('drm-diff-tab-active');
        } else {
            $diffRow.find('.drm-diff-tab-wt').addClass('drm-diff-tab-active');
        }

        if (mode === 'wikitext') {
            let diffBodyHtml = stored.cachedDiffHtml;
            if (diffBodyHtml === undefined) {
                $scroll.html('<div style="padding:10px; color:#54595d;">विकिटेक्स्ट अंतर लोड हो रहा है...</div>');
                diffBodyHtml = await client.compareWikitext(title, stored.newWikitext, stored.revid);
                stored.cachedDiffHtml = diffBodyHtml;
            }
            const diffTable = diffBodyHtml
                ? '<table class="diff diff-contentalign-left" data-mw="interface"><colgroup><col class="diff-marker" /><col class="diff-content" /><col class="diff-marker" /><col class="diff-content" /></colgroup><tbody>' + diffBodyHtml + '</tbody></table>'
                : '<div style="padding:10px; color:#54595d; text-align:center;">वर्तमान पृष्ठ से कोई अंतर नहीं मिला।</div>';
            $scroll.html(diffTable);
            return;
        }

        let visDiffHtml = stored.cachedVisualDiffHtml;
        if (visDiffHtml === undefined) {
            $scroll.html('<div style="padding:10px; color:#54595d;">यथादृश्य (Visual) अंतर एवं पूर्वावलोकन लोड हो रहा है...</div>');
            const pair = await client.parseVisualComparison(title, stored.origWikitext, stored.newWikitext, stored.revid);
            visDiffHtml = buildVisualDiffAndPreviewHtml(doc, pair.oldHtml, pair.newHtml, {
                templateRemoved: stored.templateRemoved,
                oldWikitext: stored.origWikitext,
                newWikitext: stored.newWikitext
            });
            stored.cachedVisualDiffHtml = visDiffHtml;
        }
        $scroll.html(visDiffHtml);
        if ($scroll[0]) {
            wireVisualSubtabs($scroll[0]);
        }
    }

    async function _handleRowPreviewTrigger($row, targetMode, isVisualBtn) {
        const title = $row.attr('data-title');
        const stored = state.getFixResult(title);
        if (!stored) return;

        const $diffBtn = $row.find('.drm-diff-preview-btn');
        const $visBtn = $row.find('.drm-visual-preview-btn');
        const $existingDiff = $row.next('tr.drm-diff-row');

        if ($existingDiff.length) {
            const curMode = $existingDiff.attr('data-diff-mode') || 'wikitext';
            if ($existingDiff.is(':visible') && (!targetMode || curMode === targetMode)) {
                $existingDiff.hide();
                $diffBtn.text('अंतर देखें');
                return;
            }
            $existingDiff.show();
            $diffBtn.text('अंतर छिपाएँ');
            const nextMode = targetMode || curMode;
            if (nextMode !== curMode) {
                try {
                    await _renderRowDiffContent($existingDiff, title, stored, nextMode);
                } catch (err) {
                    notify('अंतर लोड करने में त्रुटि (' + title + '): ' + formatMwApiError(err), { type: 'error' });
                }
            }
            return;
        }

        const mode = targetMode || 'wikitext';
        $diffBtn.prop('disabled', true);
        $visBtn.prop('disabled', true);
        if (isVisualBtn) {
            $visBtn.text('लोड...');
        } else {
            $diffBtn.text('लोड हो रहा है...');
        }

        try {
            const summaryText = buildFixEditSummary(stored);
            const $diffRow = $j('<tr>')
                .addClass('drm-diff-row')
                .attr('data-diff-mode', mode)
                .append(
                    $j('<td colspan="4" class="drm-diff-cell">').html(
                        '<div class="drm-diff-header">' +
                        '<span><strong>पूर्वावलोकन:</strong> ' + esc(title) +
                        ' | <span style="color:#54595d;">सारांश: <code>' + esc(summaryText) + '</code></span>' +
                        '<span class="drm-diff-mode-tabs">' +
                        '<button type="button" class="mw-ui-button drm-diff-tab-btn drm-diff-tab-wt">विकिटेक्स्ट अंतर</button>' +
                        '<button type="button" class="mw-ui-button drm-diff-tab-btn drm-diff-tab-vis">यथादृश्य अंतर एवं पूर्वावलोकन</button>' +
                        '</span></span>' +
                        '<button type="button" class="mw-ui-button drm-close-diff-btn" style="padding:2px 8px; font-size:11px; cursor:pointer;">पूर्वावलोकन बंद करें</button>' +
                        '</div>' +
                        '<div class="drm-diff-scroll"></div>'
                    )
                );

            await _renderRowDiffContent($diffRow, title, stored, mode);
            $row.after($diffRow);
            $diffBtn.prop('disabled', false).text('अंतर छिपाएँ');
            $visBtn.prop('disabled', false).text('यथादृश्य');
        } catch (err) {
            removeDiffRowFor($row);
            $diffBtn.prop('disabled', false).text('अंतर देखें');
            $visBtn.prop('disabled', false).text('यथादृश्य');
            notify('अंतर लोड करने में त्रुटि (' + title + '): ' + formatMwApiError(err), { type: 'error' });
        }
    }

    $j('#drm-results-tbody').on('click', '.drm-diff-preview-btn', function () {
        _handleRowPreviewTrigger($j(this).closest('tr.drm-result-row'), null, false);
    });

    $j('#drm-results-tbody').on('click', '.drm-visual-preview-btn', function () {
        _handleRowPreviewTrigger($j(this).closest('tr.drm-result-row'), 'visual', true);
    });

    $j('#drm-results-tbody').on('click', '.drm-diff-tab-wt', async function () {
        const $diffRow = $j(this).closest('tr.drm-diff-row');
        const $row = $diffRow.prev('tr.drm-result-row');
        const title = $row.attr('data-title');
        const stored = state.getFixResult(title);
        if (!stored) return;
        try {
            await _renderRowDiffContent($diffRow, title, stored, 'wikitext');
        } catch (err) {
            notify('विकिटेक्स्ट अंतर लोड करने में त्रुटि: ' + formatMwApiError(err), { type: 'error' });
        }
    });

    $j('#drm-results-tbody').on('click', '.drm-diff-tab-vis', async function () {
        const $diffRow = $j(this).closest('tr.drm-diff-row');
        const $row = $diffRow.prev('tr.drm-result-row');
        const title = $row.attr('data-title');
        const stored = state.getFixResult(title);
        if (!stored) return;
        try {
            await _renderRowDiffContent($diffRow, title, stored, 'visual');
        } catch (err) {
            notify('यथादृश्य अंतर लोड करने में त्रुटि: ' + formatMwApiError(err), { type: 'error' });
        }
    });

    $j('#drm-results-tbody').on('click', '.drm-close-diff-btn', function () {
        const $diffRow = $j(this).closest('tr.drm-diff-row');
        const $parentRow = $diffRow.prev('tr.drm-result-row');
        $diffRow.hide();
        if ($parentRow.length) $parentRow.find('.drm-diff-preview-btn').text('अंतर देखें');
    });

    async function executeSingleFixSave($btn) {
        const $row = $btn.closest('tr.drm-result-row');
        const title = $row.attr('data-title');
        const stored = state.getFixResult(title);
        if (!stored) return false;

        $btn.prop('disabled', true).text('सहेजा जा रहा है...');
        try {
            await client.saveFixedWikitextToPage(title, stored);
            const diffUrl = getPageUrl(title, { diff: 'cur', oldid: 'prev' });
            $j('#drm-stat-saved').text((parseInt($j('#drm-stat-saved').text(), 10) || 0) + 1);
            moveTitleToBoxB(title, buildFixShortNote(stored), true, title);
            state.removeFixResultEntry(title);

            if ($j('#drm-auto-clear-done').is(':checked')) {
                removeResultRowAndDiff($row);
                logMsg('संशोधन सहेजा गया एवं तालिका से हटाया गया (' + esc(title) + ') — <a href="' + esc(diffUrl) + '" target="_blank">(अंतर देखें)</a>', '#14866d');
            } else {
                removeDiffRowFor($row);
                $row.attr('data-done', '1');
                $row.find('td').last().html(buildDoneCell(title, 'संशोधन सहेजा गया'));
                logMsg('संशोधन सहेजा गया (' + esc(title) + ') — <a href="' + esc(diffUrl) + '" target="_blank">(अंतर देखें)</a>', '#14866d');
            }
            updateControlsState();
            return true;
        } catch (err) {
            $btn.prop('disabled', false).text('संशोधन सहेजें');
            notify('सहेजने में त्रुटि (' + title + '): ' + formatMwApiError(err), { type: 'error' });
            return false;
        }
    }

    async function executeSingleScanTag($btn) {
        const $row = $btn.closest('tr.drm-result-row');
        const title = $row.attr('data-title');
        const cachedHit = state.getCachedScanResult(title, state.currentMinSimPct, false);
        const stored = (cachedHit && cachedHit.entry) || state.scanResultsStore[title];
        if (!stored) return false;

        $btn.prop('disabled', true).text('जोड़ा जा रहा है...');
        try {
            await client.tagPageWithDuplicateTemplate(title, stored.duplicateInfo);
            stored.alreadyTagged = true;
            const diffUrl = getPageUrl(title, { diff: 'cur', oldid: 'prev' });
            $j('#drm-stat-saved').text((parseInt($j('#drm-stat-saved').text(), 10) || 0) + 1);
            moveTitleToBoxB(title, 'रखरखाव साँचा जोड़ा गया', true, title);

            if ($j('#drm-auto-clear-done').is(':checked')) {
                removeResultRowAndDiff($row);
                logMsg('साँचा जोड़ा गया एवं तालिका से हटाया गया (' + esc(title) + ') — <a href="' + esc(diffUrl) + '" target="_blank">(अंतर देखें)</a>', '#14866d');
            } else {
                $row.attr('data-done', '1');
                $row.find('td').eq(2).html('<span style="color:#14866d; font-weight:bold;">साँचा जोड़ा गया</span>');
                $row.find('td').last().html(buildDoneCell(title, 'साँचा जोड़ा गया'));
                logMsg('साँचा जोड़ा गया (' + esc(title) + ') — <a href="' + esc(diffUrl) + '" target="_blank">(अंतर देखें)</a>', '#14866d');
            }
            updateControlsState();
            return true;
        } catch (err) {
            $btn.prop('disabled', false).text('साँचा जोड़ें');
            notify('साँचा जोड़ने में त्रुटि (' + title + '): ' + formatMwApiError(err), { type: 'error' });
            return false;
        }
    }

    $j('#drm-results-tbody').on('click', '.drm-single-save-btn', function () {
        executeSingleFixSave($j(this));
    });

    $j('#drm-results-tbody').on('click', '.drm-single-tag-btn', function () {
        executeSingleScanTag($j(this));
    });

    $j('#drm-save-all-btn').on('click', async function () {
        const $btns = $j('#drm-results-tbody .drm-single-save-btn:not(:disabled)');
        if (!$btns.length) return;
        const delaySec = parseInt($j('#drm-delay').val(), 10) || 4;
        state.isStopRequested = false;
        setBusyState(true);
        for (let i = 0; i < $btns.length; i++) {
            if (state.isStopRequested) break;
            const $cur = $j($btns[i]);
            if ($cur.closest('tr.drm-result-row').length) {
                await executeSingleFixSave($cur);
                if (i < $btns.length - 1 && !state.isStopRequested) {
                    await new Promise(function (r) { setTimeout(r, delaySec * 1000); });
                }
            }
        }
        setBusyState(false);
    });

    $j('#drm-tag-all-btn').on('click', async function () {
        const $btns = $j('#drm-results-tbody .drm-single-tag-btn:not(:disabled)');
        if (!$btns.length) return;
        const delaySec = parseInt($j('#drm-delay').val(), 10) || 4;
        state.isStopRequested = false;
        setBusyState(true);
        for (let i = 0; i < $btns.length; i++) {
            if (state.isStopRequested) break;
            const $cur = $j($btns[i]);
            if ($cur.closest('tr.drm-result-row').length) {
                await executeSingleScanTag($cur);
                if (i < $btns.length - 1 && !state.isStopRequested) {
                    await new Promise(function (r) { setTimeout(r, delaySec * 1000); });
                }
            }
        }
        setBusyState(false);
    });

    function updateProgressUI(total, done, found, saved, clean) {
        const pct = total > 0 ? Math.round((done / total) * 100) : 0;
        $j('#drm-stats').show();
        $j('#drm-stat-total').text(total);
        $j('#drm-stat-done').text(done);
        $j('#drm-stat-found').text(found);
        $j('#drm-stat-saved').text(saved);
        $j('#drm-stat-clean').text(clean);
        $j('#drm-stat-percent').text(pct + '%');
        $j('#drm-stat-bar').css('width', pct + '%');
    }

    function _extractCategoriesFromParse(parseObj) {
        const rawCats = (parseObj && parseObj.categories) || [];
        return rawCats.map(function (c) {
            const catName = typeof c === 'string' ? c : (c.category || c['*'] || '');
            return catName.replace(/_/g, ' ').trim();
        }).filter(Boolean);
    }

    function _extractHtmlFromParse(parseObj) {
        if (!parseObj) return '';
        if (typeof parseObj.text === 'string') return parseObj.text;
        if (parseObj.text && typeof parseObj.text['*'] === 'string') return parseObj.text['*'];
        return '';
    }

    // मोड 1A: द्वि-स्तरीय सटीक निस्यंदन (Batch + 6x Parallel DOM Filter)
    $j('#drm-prefilter-btn').on('click', async function () {
        const rawList = parseBoxALines($j('#drm-input-a').val() || '');
        if (!rawList.length) {
            notify('निस्यंदन हेतु बॉक्स 2A में पृष्ठ उपलब्ध नहीं हैं।', { type: 'warn' });
            return;
        }

        const filterType = $j('#drm-filter-type').val();
        const skipTagged = $j('#drm-skip-tagged').is(':checked');
        const parsedMinSim = parseInt($j('#drm-min-sim').val(), 10);
        const minSimPct = isNaN(parsedMinSim) ? 0 : parsedMinSim;
        state.setMinSimPct(minSimPct);

        state.isStopRequested = false;
        setBusyState(true);
        $j('#drm-log').empty();

        const total = rawList.length;
        let done = 0;
        let found = 0;
        let clean = 0;
        updateProgressUI(total, 0, 0, 0, 0);

        const domParser = createDomParser();
        const stage2Candidates = [];
        const confirmedTitles = [];
        const failedStage1Titles = [];
        let stage1ProcessedIdx = 0;

        logMsg('<strong>चरण 1/2 (बैच विकिटेक्स्ट परीक्षण): ' + total + ' पृष्ठों का प्रारंभिक निस्यंदन प्रारंभ...</strong>', '#3366cc');

        for (let b = 0; b < rawList.length; b += 25) {
            if (state.isStopRequested) break;
            const batch = rawList.slice(b, b + 25);

            try {
                const qData = await client.fetchPagesWikitextAndCats(batch, { includeCategories: true });
                if (state.isStopRequested) break;
                const pages = (qData && qData.query && qData.query.pages) ? qData.query.pages : [];

                for (let p = 0; p < pages.length; p++) {
                    const pg = pages[p];
                    const pTitle = pg.title;
                    state.globalSeenPages.add(pTitle);

                    if (pg.missing) {
                        done++;
                        clean++;
                        moveTitleToBoxB(pTitle, 'पृष्ठ अनुपस्थित', false);
                        continue;
                    }

                    const cats = (pg.categories || []).map(function (c) {
                        return (c.title || '').replace(/^श्रेणी:/, '').trim();
                    });
                    const content = (pg.revisions && pg.revisions[0] && pg.revisions[0].slots && pg.revisions[0].slots.main)
                        ? pg.revisions[0].slots.main.content
                        : null;

                    if (content === null) {
                        stage2Candidates.push(pTitle);
                        continue;
                    }

                    const isAlreadyTagged = cats.indexOf('डुप्लिकेट सन्दर्भों वाले सभी लेख') !== -1 ||
                        cats.indexOf('डुप्लीकेट सन्दर्भों वाले सभी लेख') !== -1 ||
                        hasDuplicateTemplate(content);
                    const isGAFA = cats.indexOf('निर्वाचित लेख') !== -1 || cats.indexOf('अच्छे लेख') !== -1;

                    if (skipTagged && isAlreadyTagged) {
                        done++;
                        clean++;
                        moveTitleToBoxB(pTitle, 'पूर्व से साँचा उपस्थित', false);
                        continue;
                    }
                    if (skipTagged && isGAFA) {
                        done++;
                        clean++;
                        moveTitleToBoxB(pTitle, 'निर्वाचित/अच्छा लेख', false);
                        continue;
                    }

                    const uniqueRefs = extractUniqueRefBlocksFromWikitext(content);
                    const hasRefTemplates = /\{\{\s*(?:refn|r|sfn|harv|cite Q)\b/i.test(content);

                    if (uniqueRefs.length < 2 && !hasRefTemplates) {
                        done++;
                        clean++;
                        moveTitleToBoxB(pTitle, 'केवल ' + uniqueRefs.length + ' सन्दर्भ', false);
                        continue;
                    }

                    const targetFreq = Object.create(null);
                    let hasRepeatedTarget = false;
                    for (let rIdx = 0; rIdx < uniqueRefs.length; rIdx++) {
                        const target = extractPrimaryTargetFromWikitext(uniqueRefs[rIdx]);
                        if (target && target.key) {
                            const freqKey = target.key + '::' + extractDifferentiatingParams(uniqueRefs[rIdx]);
                            targetFreq[freqKey] = (targetFreq[freqKey] || 0) + 1;
                            if (targetFreq[freqKey] >= 2) {
                                hasRepeatedTarget = true;
                                break;
                            }
                        }
                    }

                    const hasIdParams = /\|\s*(?:doi|pmid|pmc|jstor|bibcode|arxiv|isbn)\s*=\s*[^|}\s]+/i.test(content);

                    if (filterType === 'wikitext_fast') {
                        done++;
                        if (hasRepeatedTarget) {
                            found++;
                            confirmedTitles.push(pTitle);
                        } else {
                            clean++;
                            moveTitleToBoxB(pTitle, 'द्विरुक्त सन्दर्भ नहीं', false);
                        }
                    } else {
                        if (hasRepeatedTarget || hasIdParams || hasRefTemplates) {
                            stage2Candidates.push(pTitle);
                        } else {
                            done++;
                            clean++;
                            moveTitleToBoxB(pTitle, 'कोई द्विरुक्त सन्दर्भ नहीं', false);
                        }
                    }
                }
                stage1ProcessedIdx = Math.min(b + batch.length, rawList.length);
                updateProgressUI(total, done, found, 0, clean);
            } catch (batchErr) {
                if (state.isStopRequested) break;
                logMsg('बैच त्रुटि: ' + esc(formatMwApiError(batchErr)), '#ac6600');
                if (filterType === 'wikitext_fast') {
                    for (let fb = 0; fb < batch.length; fb++) {
                        failedStage1Titles.push(batch[fb]);
                    }
                } else {
                    for (let fb = 0; fb < batch.length; fb++) {
                        stage2Candidates.push(batch[fb]);
                    }
                }
                stage1ProcessedIdx = Math.min(b + batch.length, rawList.length);
            }
        }

        const completedStage2Set = new Set();

        if (filterType === 'exact_parallel' && stage2Candidates.length > 0 && !state.isStopRequested) {
            logMsg('<strong>चरण 2/2 (6x समानांतर परीक्षण): ' + stage2Candidates.length + ' संभावित पृष्ठों का विस्तृत मिलान...</strong>', '#3366cc');
            let cursor = 0;
            const CONCURRENCY = 6;

            async function runWorker() {
                while (cursor < stage2Candidates.length && !state.isStopRequested) {
                    const candTitle = stage2Candidates[cursor++];
                    try {
                        const parseData = await client.parsePageHtmlAndCats(candTitle);
                        if (state.isStopRequested) break;
                        completedStage2Set.add(candTitle);

                        if (!parseData || !parseData.parse) {
                            done++;
                            clean++;
                            moveTitleToBoxB(candTitle, 'पृष्ठ अनुपस्थित', false);
                            updateProgressUI(total, done, found, 0, clean);
                            continue;
                        }

                        const realTitle = parseData.parse.title || candTitle;
                        state.globalSeenPages.add(realTitle);
                        const cats = _extractCategoriesFromParse(parseData.parse);
                        const alreadyTagged = cats.indexOf('डुप्लिकेट सन्दर्भों वाले सभी लेख') !== -1 ||
                            cats.indexOf('डुप्लीकेट सन्दर्भों वाले सभी लेख') !== -1;
                        const isGAFA = cats.indexOf('निर्वाचित लेख') !== -1 || cats.indexOf('अच्छे लेख') !== -1;

                        if (skipTagged && (alreadyTagged || isGAFA)) {
                            done++;
                            clean++;
                            moveTitleToBoxB(realTitle, 'पूर्व से टैग / निर्वाचित', false);
                            updateProgressUI(total, done, found, 0, clean);
                            continue;
                        }

                        const parsedDoc = domParser.parseFromString(_extractHtmlFromParse(parseData.parse), 'text/html');
                        const dups = extractDuplicatesFromDOM(parsedDoc, minSimPct);

                        if (dups.length > 0) {
                            done++;
                            found++;
                            confirmedTitles.push(realTitle);
                            state.setScanResult(realTitle, {
                                duplicateInfo: dups,
                                alreadyTagged: alreadyTagged,
                                isGAFA: isGAFA
                            }, minSimPct);
                            addScanResultRow(realTitle, dups, { alreadyTagged: alreadyTagged, isGAFA: isGAFA });
                            logMsg('चिह्नित: <b>' + esc(realTitle) + '</b> (' + dups.length + ' द्विरुक्त सन्दर्भ)', '#d33');
                        } else {
                            done++;
                            clean++;
                            moveTitleToBoxB(realTitle, 'स्वच्छ पृष्ठ', false);
                        }
                        updateProgressUI(total, done, found, 0, clean);
                    } catch (pErr) {
                        if (state.isStopRequested) break;
                        completedStage2Set.add(candTitle);
                        done++;
                        confirmedTitles.push(candTitle);
                        logMsg('त्रुटि (' + esc(candTitle) + '): ' + esc(formatMwApiError(pErr)), '#ac6600');
                        updateProgressUI(total, done, found, 0, clean);
                    }
                }
            }

            const workers = [];
            for (let w = 0; w < CONCURRENCY; w++) {
                workers.push(runWorker());
            }
            await Promise.all(workers);
        }

        const untestedStage1Titles = rawList.slice(stage1ProcessedIdx);
        const untestedStage2Titles = stage2Candidates.filter(function (t) {
            return !completedStage2Set.has(t);
        });
        const remainingBoxA = state.buildPrefilterRemainingBoxA(
            confirmedTitles,
            untestedStage2Titles.concat(failedStage1Titles),
            untestedStage1Titles
        );

        $j('#drm-input-a').val(remainingBoxA.join('\n'));
        updateCounts();

        if (state.isStopRequested) {
            logMsg('<strong>निस्यंदन रोका गया: ' + remainingBoxA.length + ' पृष्ठ (अपरीक्षित पृष्ठों सहित) बॉक्स 2A में सुरक्षित रखे गए।</strong>', '#ac6600');
        } else {
            logMsg('<strong>निस्यंदन पूर्ण: ' + remainingBoxA.length + ' पृष्ठ बॉक्स 2A में सुरक्षित तथा ' + clean + ' स्वच्छ लेख बॉक्स 2B में पृथक किए गए।</strong>', '#14866d');
        }
        setBusyState(false);
    });

    // मोड 1B: परीक्षण एवं साँचा टैगिंग प्रक्रिया
    $j('#drm-scan-start-btn').on('click', async function () {
        const rawList = parseBoxALines($j('#drm-input-a').val() || '');
        if (!rawList.length) {
            notify('कृपया बॉक्स 2A में कम से कम एक पृष्ठ का नाम दर्ज करें।', { type: 'warn' });
            return;
        }

        const opMode = $j('#drm-scan-op-mode').val();
        const delaySec = parseInt($j('#drm-delay').val(), 10) || 4;
        const parsedMinSim = parseInt($j('#drm-min-sim').val(), 10);
        const minSimPct = isNaN(parsedMinSim) ? 0 : parsedMinSim;
        state.setMinSimPct(minSimPct);
        const skipTagged = $j('#drm-skip-tagged').is(':checked');
        const keepOnlyDups = $j('#drm-keep-only-dups').is(':checked');

        state.isStopRequested = false;
        setBusyState(true);
        $j('#drm-log').empty();

        const total = rawList.length;
        let done = 0;
        let found = 0;
        let tagged = 0;
        let clean = 0;
        updateProgressUI(total, 0, 0, 0, 0);

        const domParser = createDomParser();

        logMsg('<strong>' + total + ' पृष्ठों पर परीक्षण / टैगिंग प्रारंभ (न्यूनतम समानता: ' + minSimPct + '%)...</strong>', '#3366cc');

        for (let i = 0; i < rawList.length; i++) {
            if (state.isStopRequested) {
                logMsg('<strong>प्रक्रिया उपयोगकर्ता द्वारा रोक दी गई।</strong>', '#d33');
                break;
            }

            const title = rawList[i];
            state.globalSeenPages.add(title);

            const cachedHit = state.getCachedScanResult(title, minSimPct, skipTagged);
            if (cachedHit) {
                const canonicalTitle = state.normalizeTitleKey(title) || title;
                if (cachedHit.shouldSkip) {
                    done++;
                    clean++;
                    moveTitleToBoxB(canonicalTitle, 'पूर्व से टैग / निर्वाचित', keepOnlyDups, title);
                    updateProgressUI(total, done, found, tagged, clean);
                    continue;
                }
                const cached = cachedHit.entry;
                if (cached.duplicateInfo && cached.duplicateInfo.length > 0) {
                    found++;
                    if (opMode === 'autotag' && !cached.alreadyTagged && !cached.isGAFA) {
                        try {
                            await client.tagPageWithDuplicateTemplate(canonicalTitle, cached.duplicateInfo);
                            cached.alreadyTagged = true;
                            tagged++;
                            addScanResultRow(canonicalTitle, cached.duplicateInfo, { taggedNow: true });
                            moveTitleToBoxB(canonicalTitle, 'साँचा जोड़ा गया', true, title);
                            logMsg('साँचा जोड़ा गया: <b>' + esc(canonicalTitle) + '</b>', '#14866d');
                            if (i < rawList.length - 1 && !state.isStopRequested) {
                                await new Promise(function (r) { setTimeout(r, delaySec * 1000); });
                            }
                        } catch (tagErr) {
                            logMsg('त्रुटि (' + esc(canonicalTitle) + '): ' + esc(formatMwApiError(tagErr)), '#d33');
                            addScanResultRow(canonicalTitle, cached.duplicateInfo, { alreadyTagged: cached.alreadyTagged, isGAFA: cached.isGAFA });
                        }
                    } else {
                        addScanResultRow(canonicalTitle, cached.duplicateInfo, { alreadyTagged: cached.alreadyTagged, isGAFA: cached.isGAFA });
                    }
                    done++;
                    updateProgressUI(total, done, found, tagged, clean);
                    continue;
                }
            }

            logMsg('[' + (i + 1) + '/' + total + '] <b>' + esc(title) + '</b> का परीक्षण किया जा रहा है...');
            try {
                const parseData = await client.parsePageHtmlAndCats(title);

                if (!parseData || !parseData.parse) {
                    done++;
                    clean++;
                    moveTitleToBoxB(title, 'पृष्ठ अनुपस्थित', keepOnlyDups, title);
                    updateProgressUI(total, done, found, tagged, clean);
                    continue;
                }

                const realTitle = parseData.parse.title || title;
                const cats = _extractCategoriesFromParse(parseData.parse);
                const alreadyTagged = cats.indexOf('डुप्लिकेट सन्दर्भों वाले सभी लेख') !== -1 ||
                    cats.indexOf('डुप्लीकेट सन्दर्भों वाले सभी लेख') !== -1;
                const isGAFA = cats.indexOf('निर्वाचित लेख') !== -1 || cats.indexOf('अच्छे लेख') !== -1;

                if (skipTagged && (alreadyTagged || isGAFA)) {
                    done++;
                    clean++;
                    moveTitleToBoxB(realTitle, 'पूर्व से टैग / निर्वाचित', keepOnlyDups, title);
                    updateProgressUI(total, done, found, tagged, clean);
                    continue;
                }

                const parsedDoc = domParser.parseFromString(_extractHtmlFromParse(parseData.parse), 'text/html');
                const dups = extractDuplicatesFromDOM(parsedDoc, minSimPct);

                if (!dups.length) {
                    done++;
                    clean++;
                    moveTitleToBoxB(realTitle, 'स्वच्छ पृष्ठ', keepOnlyDups, title);
                    updateProgressUI(total, done, found, tagged, clean);
                    continue;
                }

                found++;
                state.setScanResult(realTitle, {
                    duplicateInfo: dups,
                    alreadyTagged: alreadyTagged,
                    isGAFA: isGAFA
                }, minSimPct);
                logMsg('चिह्नित: <b>' + esc(realTitle) + '</b> (' + dups.length + ' द्विरुक्त सन्दर्भ)', '#d33');

                if (opMode === 'autotag' && !alreadyTagged && !isGAFA) {
                    try {
                        await client.tagPageWithDuplicateTemplate(realTitle, dups);
                        state.markScanResultTagged(realTitle);
                        tagged++;
                        addScanResultRow(realTitle, dups, { taggedNow: true });
                        moveTitleToBoxB(realTitle, 'साँचा जोड़ा गया', true, title);
                        logMsg('साँचा जोड़ा गया: <b>' + esc(realTitle) + '</b>', '#14866d');
                        if (i < rawList.length - 1 && !state.isStopRequested) {
                            await new Promise(function (r) { setTimeout(r, delaySec * 1000); });
                        }
                    } catch (tErr) {
                        logMsg('त्रुटि (' + esc(realTitle) + '): ' + esc(formatMwApiError(tErr)), '#d33');
                        addScanResultRow(realTitle, dups, { alreadyTagged: alreadyTagged, isGAFA: isGAFA });
                    }
                } else {
                    addScanResultRow(realTitle, dups, { alreadyTagged: alreadyTagged, isGAFA: isGAFA });
                }
                done++;
                updateProgressUI(total, done, found, tagged, clean);
            } catch (err) {
                logMsg('त्रुटि (' + esc(title) + '): ' + esc(formatMwApiError(err)), '#ac6600');
                done++;
                updateProgressUI(total, done, found, tagged, clean);
            }
        }

        logMsg('<strong>परीक्षण प्रक्रिया पूर्ण हुई। कुल ' + found + ' पृष्ठों में द्विरुक्त सन्दर्भ मिले।</strong>', '#3366cc');
        setBusyState(false);
    });

    // मोड 2: सन्दर्भ एकीकरण एवं निस्तारण प्रक्रिया
    $j('#drm-fix-start-btn').on('click', async function () {
        const rawList = parseBoxALines($j('#drm-input-a').val() || '');
        if (!rawList.length) {
            notify('कृपया बॉक्स 2A में कम से कम एक पृष्ठ का नाम दर्ज करें।', { type: 'warn' });
            return;
        }

        const opMode = $j('#drm-fix-op-mode').val();
        const matchRule = $j('#drm-match-rule').val();
        let minSimPct = parseInt($j('#drm-min-sim').val(), 10);
        if (isNaN(minSimPct)) minSimPct = 0;
        const delaySec = parseInt($j('#drm-delay').val(), 10) || 4;
        const removeTpl = $j('#drm-remove-tpl').is(':checked');
        const removeTplIfClean = $j('#drm-remove-tpl-if-clean').is(':checked');
        const useRp = $j('#drm-use-rp').is(':checked');

        state.isStopRequested = false;
        setBusyState(true);
        $j('#drm-log').empty();

        const total = rawList.length;
        let done = 0;
        let fixable = 0;
        let saved = 0;
        let skipped = 0;
        updateProgressUI(total, 0, 0, 0, 0);

        logMsg('<strong>' + total + ' पृष्ठों पर सन्दर्भ एकीकरण प्रारंभ (न्यूनतम समानता: ' + minSimPct + '%)...</strong>', '#3366cc');

        for (let i = 0; i < rawList.length; i++) {
            if (state.isStopRequested) {
                logMsg('<strong>प्रक्रिया उपयोगकर्ता द्वारा रोक दी गई।</strong>', '#d33');
                break;
            }

            const title = rawList[i];
            logMsg('[' + (i + 1) + '/' + total + '] <b>' + esc(title) + '</b> का विश्लेषण किया जा रहा है...');

            try {
                const qData = await client.fetchPagesWikitextAndCats(title, {
                    includeCategories: false,
                    rvprop: 'content|ids|timestamp'
                });

                const page = (qData && qData.query && qData.query.pages) ? qData.query.pages[0] : null;
                if (!page || page.missing || !page.revisions || !page.revisions[0]) {
                    done++;
                    skipped++;
                    moveTitleToBoxB(title, 'पृष्ठ अनुपस्थित', true, title);
                    updateProgressUI(total, done, fixable, saved, skipped);
                    continue;
                }

                const realTitle = page.title || title;
                const rev = page.revisions[0];
                const wikitext = (rev.slots && rev.slots.main) ? rev.slots.main.content : '';

                const analysis = _runSafeFixAnalysis(wikitext, matchRule, minSimPct, removeTpl, removeTplIfClean, useRp);
                analysis.revid = rev.revid;
                analysis.timestamp = rev.timestamp;
                analysis.origWikitext = wikitext;
                analysis.matchRule = matchRule;
                analysis.minSimPct = minSimPct;
                analysis.removeTpl = removeTpl;
                analysis.removeTplIfClean = removeTplIfClean;
                analysis.useRp = useRp;

                const wpNote = analysis.skippedWikipediaRefs > 0
                    ? ' (wikipedia.org के ' + analysis.skippedWikipediaRefs + ' सन्दर्भ बाहर रखे गए)'
                    : '';

                if (!analysis.changed || (analysis.mergedCount === 0 && analysis.collapsedRepeatCount === 0 && analysis.cleanedCiteEchoCount === 0 && !analysis.templateRemoved)) {
                    logMsg('अपरिवर्तित (' + esc(realTitle) + '): कोई एकीकरण योग्य द्विरुक्त सन्दर्भ नहीं मिला।' + wpNote, '#54595d');
                    done++;
                    skipped++;
                    moveTitleToBoxB(realTitle, 'कोई बदलाव अपेक्षित नहीं', true, title);
                    updateProgressUI(total, done, fixable, saved, skipped);
                    continue;
                }

                fixable++;
                const shortNote = buildFixShortNote(analysis);

                if (opMode === 'autosave') {
                    await client.saveFixedWikitextToPage(realTitle, analysis);
                    saved++;
                    addFixResultRow(realTitle, analysis, true);
                    moveTitleToBoxB(realTitle, shortNote, true, title);
                    const diffUrl = getPageUrl(realTitle, { diff: 'cur', oldid: 'prev' });
                    logMsg('सफलतापूर्वक सहेजा गया (' + esc(realTitle) + '): ' + esc(shortNote) + '।' + wpNote + ' <a href="' + esc(diffUrl) + '" target="_blank">(अंतर देखें)</a>', '#14866d');

                    if (i < rawList.length - 1 && !state.isStopRequested) {
                        await new Promise(function (r) { setTimeout(r, delaySec * 1000); });
                    }
                } else {
                    state.setFixResult(realTitle, analysis);
                    addFixResultRow(realTitle, analysis, false);
                    logMsg('समीक्षा हेतु तैयार (' + esc(realTitle) + '): ' + esc(shortNote) + '।' + wpNote, '#3366cc');
                }

                done++;
                updateProgressUI(total, done, fixable, saved, skipped);
            } catch (err) {
                logMsg('त्रुटि (' + esc(title) + '): ' + esc(formatMwApiError(err)), '#d33');
                done++;
                skipped++;
                updateProgressUI(total, done, fixable, saved, skipped);
            }
        }

        logMsg('<strong>एकीकरण प्रक्रिया पूर्ण हुई। कुल ' + fixable + ' पृष्ठ संशोधन योग्य/सहेजे गए।</strong>', '#3366cc');
        setBusyState(false);
    });
}

// === Module: src/ui/bootstrap.js ===
function bootstrapDupRefFixer(windowObj, documentObj, mwObj, $) {
    const win = windowObj || (typeof window !== 'undefined' ? window : null);
    const doc = documentObj || (win && win.document) || (typeof document !== 'undefined' ? document : null);
    const mwEnv = mwObj || (win && win.mw) || (typeof mw !== 'undefined' ? mw : null);
    const jq = $ || (win && win.jQuery) || (typeof jQuery !== 'undefined' ? jQuery : null);

    if (!win || !doc || !mwEnv || !jq || !mwEnv.loader || typeof mwEnv.loader.using !== 'function') {
        return;
    }

    mwEnv.loader.using(['mediawiki.util', 'mediawiki.api'], function () {
        jq(function () {
            const specialPageUrl = mwEnv.util.getUrl('Special:BlankPage/DupRef');

            mwEnv.util.addPortletLink(
                'p-tb',
                specialPageUrl,
                'द्विरुक्त सन्दर्भ प्रबन्धक',
                't-dupref-manager',
                'द्विरुक्त सन्दर्भों का परीक्षण, टैगिंग एवं एकीकरण करें'
            );

            if (doc.getElementById('p-navigation')) {
                mwEnv.util.addPortletLink(
                    'p-navigation',
                    specialPageUrl,
                    'द्विरुक्त सन्दर्भ प्रबन्धक',
                    'n-dupref-manager',
                    'द्विरुक्त सन्दर्भ प्रबन्धक विशेष पृष्ठ खोलें'
                );
            }

            const nsNumber = mwEnv.config.get('wgNamespaceNumber');
            const actionName = mwEnv.config.get('wgAction');
            const wgPageName = mwEnv.config.get('wgPageName') || '';

            if (nsNumber === 0 && actionName === 'view') {
                const currentCleanTitle = wgPageName.replace(/_/g, ' ');
                const directFixUrl = mwEnv.util.getUrl('Special:BlankPage/DupRef', {
                    targetpage: currentCleanTitle,
                    mode: 'fix'
                });

                mwEnv.util.addPortletLink(
                    'p-tb',
                    directFixUrl,
                    'इस पृष्ठ के सन्दर्भ एकीकृत करें',
                    't-dupref-fix-current',
                    'वर्तमान लेख को द्विरुक्त सन्दर्भ प्रबन्धक (एकीकरण मोड) में खोलें'
                );

                if (doc.getElementById('p-cactions')) {
                    mwEnv.util.addPortletLink(
                        'p-cactions',
                        directFixUrl,
                        'सन्दर्भ एकीकृत करें',
                        'ca-dupref-fix-current',
                        'वर्तमान लेख के द्विरुक्त सन्दर्भ एकीकृत करें'
                    );
                }
            }

            const canonicalSpecial = mwEnv.config.get('wgCanonicalSpecialPageName') || '';
            const wgTitle = mwEnv.config.get('wgTitle') || '';
            const rawHref = (win.location && win.location.href) ? win.location.href : '';
            let decodedUrl = rawHref;
            try {
                decodedUrl = decodeURIComponent(rawHref);
            } catch (e) {
                decodedUrl = rawHref;
            }

            const isBlankPage = (
                canonicalSpecial === 'Blankpage' ||
                wgPageName.indexOf('BlankPage') !== -1 ||
                wgPageName.indexOf('खाली_पृष्ठ') !== -1
            );

            const hasDupRefSlug = (
                /\/DupRef(?:$|[?#&])/.test(decodedUrl) ||
                wgTitle === 'BlankPage/DupRef' ||
                wgTitle === 'खाली पृष्ठ/DupRef' ||
                /\/DupRef$/.test(wgPageName)
            );

            const hasResolverSlug = (
                decodedUrl.indexOf('RefResolver') !== -1 ||
                wgPageName.indexOf('RefResolver') !== -1 ||
                wgTitle.indexOf('RefResolver') !== -1
            );

            if (isBlankPage && (hasDupRefSlug || hasResolverSlug)) {
                const urlMode = mwEnv.util.getParamValue('mode');
                const targetPageParam = mwEnv.util.getParamValue('targetpage');
                const initialMode = (
                    urlMode === 'fix' ||
                    hasResolverSlug ||
                    (targetPageParam && urlMode !== 'scan')
                ) ? 'fix' : 'scan';
                initUnifiedDupRefUI(initialMode, {
                    window: win,
                    document: doc,
                    mw: mwEnv,
                    jQuery: jq
                });
                return;
            }

            if (
                actionName === 'view' &&
                !mwEnv.config.get('wgDiffNewId') &&
                !mwEnv.config.get('wgDiffOldId') &&
                (nsNumber === 0 || nsNumber === 2 || wgPageName.indexOf('सदस्य:') === 0)
            ) {
                initOnPageDuplicateChecker(doc, mwEnv);
            }
        });
    });
}

if (
    typeof window !== 'undefined' &&
    typeof document !== 'undefined' &&
    typeof mw !== 'undefined' &&
    typeof jQuery !== 'undefined' &&
    !window.__DRM_SKIP_AUTO_INIT__
) {
    bootstrapDupRefFixer(window, document, mw, jQuery);
}

})(window, document, mw, jQuery);
// </nowiki>
