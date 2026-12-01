'use strict';

// @bundle-ignore-start
const { SHORTHAND_BACKREFS, VIDEO_HOSTS } = require('./constants');
// @bundle-ignore-end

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

// @bundle-ignore-start
module.exports = {
    extractBalancedParamValue,
    extractPageMentionsUnicode,
    extractDiffBreakdown,
    extractDifferentiatingParams,
    stripPageLocatorsForRp,
    extractDomDifferentiatingKey,
    isShorthandBackRef,
    areIntentionallyDifferentCitations
};
// @bundle-ignore-end
