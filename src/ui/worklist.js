'use strict';

// @bundle-ignore-start
const { OPEN_LINK, CLOSE_LINK } = require('../core/constants');
// @bundle-ignore-end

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

// @bundle-ignore-start
module.exports = {
    cleanWorklistLines,
    parseBoxALines
};
// @bundle-ignore-end
