'use strict';

// @bundle-ignore-start
const {
    OPEN_TPL,
    CLOSE_TPL,
    HINDI_MONTHS,
    REF_HEADINGS_LIST,
    MAINTENANCE_TEMPLATE_ALIASES,
    TOOL_SUMMARY_TAG
} = require('./constants');
const { getIgnoredRanges, getRangeContaining, isIndexInRanges } = require('./wikitextRanges');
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

// @bundle-ignore-start
module.exports = {
    normalizeTemplateName,
    findMaintenanceTemplates,
    hasDuplicateTemplate,
    removeDuplicateCitationsTemplate,
    escapeTemplateParamValue,
    findReferencesHeadingInsertPos,
    applyDuplicateTemplateToWikitext,
    buildTagEditSummary
};
// @bundle-ignore-end
