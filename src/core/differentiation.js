'use strict';

// @bundle-ignore-start
const { SHORTHAND_BACKREFS, VIDEO_HOSTS } = require('./constants');
// @bundle-ignore-end

const _DIFF_PAGE_PARAMS = ['page', 'pages', 'at', 'loc', 'p', 'pp', 'पृष्ठ', 'पृ'];
const _DIFF_CHAPTER_PARAMS = ['chapter', 'section', 'अध्याय', 'अनुभाग'];
const _DIFF_QUOTE_PARAMS = ['quote', 'उद्धरण'];
const _DIFF_TIME_PARAMS = ['time', 'minutes', 'समय'];

const _PAGE_MENTION_RE = /(?<![A-Za-z0-9\u0900-\u097F&.])(?:pp\.?|PP\.?|Pp\.?|p\.|p(?=\s+[0-9\u0966-\u096F])|P\.|पृष्ठ\.?|पृ\.?)\s*[0-9\u0966-\u096F]+(?:[\s,–\-]+[0-9\u0966-\u096F]+)*/g;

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
    const mentions = [];
    if (!text || typeof text !== 'string') return mentions;

    _PAGE_MENTION_RE.lastIndex = 0;
    let m;
    while ((m = _PAGE_MENTION_RE.exec(text)) !== null) {
        const cleaned = m[0].replace(/[\s,–\-]+$/, '').trim();
        if (cleaned) {
            mentions.push(cleaned);
        }
    }
    return mentions;
}

function extractDifferentiatingParams(refContent) {
    if (!refContent || typeof refContent !== 'string') return '';
    const diffs = [];

    const pageVals = extractBalancedParamValue(refContent, _DIFF_PAGE_PARAMS);
    if (pageVals.length > 0) {
        diffs.push('page:' + pageVals.join(',').replace(/\s+/g, ' ').trim().toLowerCase());
    }

    const chapVals = extractBalancedParamValue(refContent, _DIFF_CHAPTER_PARAMS);
    if (chapVals.length > 0) {
        diffs.push('chapter:' + chapVals.join(',').replace(/\s+/g, ' ').trim().toLowerCase());
    }

    const quoteVals = extractBalancedParamValue(refContent, _DIFF_QUOTE_PARAMS);
    if (quoteVals.length > 0) {
        diffs.push('quote:' + quoteVals.join(',').replace(/\s+/g, ' ').trim().toLowerCase());
    }

    const timeVals = extractBalancedParamValue(refContent, _DIFF_TIME_PARAMS);
    if (timeVals.length > 0) {
        diffs.push('time:' + timeVals.join(',').replace(/\s+/g, ' ').trim().toLowerCase());
    }

    const uncommentedRef = refContent.replace(/<!--[\s\S]*?-->/g, ' ');

    const plainPages = extractPageMentionsUnicode(uncommentedRef);
    if (plainPages.length > 0) {
        diffs.push('plainpage:' + plainPages.join(',').replace(/\s+/g, '').toLowerCase());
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
            diffs.push('vidtime:' + vidTime.join(','));
        }
    }

    return diffs.join('||');
}

function isShorthandBackRef(text) {
    if (!text || typeof text !== 'string') return true;
    const trimmed = text.trim();
    if (!trimmed) return true;
    if (/https?:\/\/|\{\{|\[\[/.test(trimmed) || trimmed.length > 80) {
        return false;
    }

    // Linear-time O(n) prefix + locator validation (ReDoS-safe, supports parenthesized locators)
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
        const punctMatch = sub.match(/^[\s.,;:'"()\[\]।–\-]+/);
        if (punctMatch) {
            pos += punctMatch[0].length;
            continue;
        }
        const pageWordMatch = sub.match(/^(?:pages?|pp?|पृष्ठ|पृ)(?=$|[\s.,;:'"()\[\]।–\-0-9\u0966-\u096F])/i);
        if (pageWordMatch) {
            sawPageWord = true;
            pos += pageWordMatch[0].length;
            continue;
        }
        const digitMatch = sub.match(/^[0-9\u0966-\u096F]+/);
        if (digitMatch) {
            sawDigit = true;
            pos += digitMatch[0].length;
            continue;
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
        if (timeSets.every(function (t) { return t !== ''; }) && new Set(timeSets).size > 1) {
            return true;
        }
    }

    const explicitQuotes = refs.map(function (ref) {
        if (!Array.isArray(ref.quotes) || ref.quotes.length === 0) return '';
        return ref.quotes.map(function (q) { return String(q).trim().toLowerCase(); }).filter(Boolean).join('||');
    });
    if (explicitQuotes.every(function (t) { return t !== ''; }) && new Set(explicitQuotes).size > 1) {
        return true;
    }

    const quotedTitles = refs.map(function (ref) {
        return _extractQuotedSegments(String(ref.text || ''));
    });
    if (quotedTitles.every(function (t) { return t !== ''; }) && new Set(quotedTitles).size > 1) {
        return true;
    }

    const pageRefs = refs.map(function (ref) {
        const mentions = extractPageMentionsUnicode(String(ref.text || ''));
        return mentions.map(function (s) { return s.replace(/\s+/g, '').toLowerCase(); }).join('||');
    });
    if (pageRefs.every(function (p) { return p !== ''; }) && new Set(pageRefs).size > 1) {
        return true;
    }

    return false;
}

// @bundle-ignore-start
module.exports = {
    extractBalancedParamValue,
    extractPageMentionsUnicode,
    extractDifferentiatingParams,
    isShorthandBackRef,
    areIntentionallyDifferentCitations
};
// @bundle-ignore-end
