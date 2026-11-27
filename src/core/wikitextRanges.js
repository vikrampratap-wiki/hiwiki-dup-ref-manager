'use strict';

// @bundle-ignore-start
const { OPEN_TPL, CLOSE_TPL } = require('./constants');
// @bundle-ignore-end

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

// @bundle-ignore-start
module.exports = {
    getIgnoredRanges,
    getLdrRanges,
    getRangeContaining,
    isIndexInRanges
};
// @bundle-ignore-end
