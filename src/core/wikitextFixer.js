'use strict';

// @bundle-ignore-start
const { OPEN_TPL, CLOSE_TPL, TOOL_SUMMARY_TAG } = require('./constants');
const { getIgnoredRanges, getLdrRanges, getRangeContaining } = require('./wikitextRanges');
const { extractPrimaryTargetFromWikitext, canonicalClusterTargetKey, isCompositeCitationWikitext } = require('./urlAndIds');
const { calculateSimilarityPct, calculateTokenSimilarityPct } = require('./similarity');
const {
    extractBalancedParamValue,
    extractDiffBreakdown,
    stripPageLocatorsForRp,
    isShorthandBackRef
} = require('./differentiation');
const { parseRefTokensSafely } = require('./refParser');
const {
    removeDuplicateCitationsTemplate,
    isStandardCitationTemplateName,
    isMeaningfulUserRefName,
    parseCitationTemplateStructure,
    scoreCitationReferenceQuality,
    enrichCanonicalCitationTemplate,
    stripRedundantCitationHtmlEcho
} = require('./templateOps');
// @bundle-ignore-end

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

// @bundle-ignore-start
module.exports = {
    isValidRefName,
    generateRefNameFromTarget,
    consolidateDuplicateRefsInWikitext,
    buildFixEditSummary,
    buildFixShortNote
};
// @bundle-ignore-end
