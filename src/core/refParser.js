'use strict';

// @bundle-ignore-start
const { getIgnoredRanges, getLdrRanges, isIndexInRanges } = require('./wikitextRanges');
const { extractPrimaryTargetFromWikitext } = require('./urlAndIds');
// @bundle-ignore-end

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

// @bundle-ignore-start
module.exports = {
    parseRefTokensSafely,
    extractUniqueRefBlocksFromWikitext
};
// @bundle-ignore-end
