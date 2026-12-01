'use strict';

// @bundle-ignore-start
const {
    OPEN_TPL,
    CLOSE_TPL,
    OPEN_LINK,
    CLOSE_LINK,
    HINDI_MONTHS,
    REF_HEADINGS_LIST,
    MAINTENANCE_TEMPLATE_ALIASES,
    TOOL_SUMMARY_TAG
} = require('./constants');
const { getIgnoredRanges, getRangeContaining, isIndexInRanges } = require('./wikitextRanges');
const {
    isbn10To13,
    extractIdentifiersFromText,
    canonicalClusterTargetKey,
    normalizeExternalUrl,
    normalizeUrlKey,
    isWikipediaUrl,
    isIgnoredUrl
} = require('./urlAndIds');
const { calculateTokenSimilarityPct } = require('./similarity');
// @bundle-ignore-end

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

// @bundle-ignore-start
module.exports = {
    normalizeTemplateName,
    findMaintenanceTemplates,
    hasDuplicateTemplate,
    removeDuplicateCitationsTemplate,
    escapeTemplateParamValue,
    findReferencesHeadingInsertPos,
    applyDuplicateTemplateToWikitext,
    buildTagEditSummary,
    isStandardCitationTemplateName,
    isMeaningfulUserRefName,
    canonicalizeCitationParamKey,
    parseCitationTemplateStructure,
    inspectRefOpeningTagHealth,
    scoreCitationReferenceQuality,
    enrichCanonicalCitationTemplate,
    hasRedundantCitationHtmlEcho,
    stripRedundantCitationHtmlEcho
};
// @bundle-ignore-end
