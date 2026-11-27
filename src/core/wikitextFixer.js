'use strict';

// @bundle-ignore-start
const { OPEN_TPL, CLOSE_TPL, TOOL_SUMMARY_TAG } = require('./constants');
const { getIgnoredRanges, getLdrRanges } = require('./wikitextRanges');
const { extractPrimaryTargetFromWikitext } = require('./urlAndIds');
const { calculateSimilarityPct } = require('./similarity');
const { extractDifferentiatingParams, isShorthandBackRef } = require('./differentiation');
const { parseRefTokensSafely } = require('./refParser');
const { removeDuplicateCitationsTemplate } = require('./templateOps');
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
    if (baseRef.targetKey && baseRef.targetKey === candRef.targetKey) {
        return true;
    }
    // Also cross-match doi.org/<doi> URL against doi:<doi> identifier
    const baseDoi = _extractDoiEquivalent(baseRef);
    const candDoi = _extractDoiEquivalent(candRef);
    return Boolean(baseDoi && candDoi && baseDoi === candDoi);
}

function _extractDoiEquivalent(refObj) {
    if (!refObj || !refObj.targetKey) return '';
    if (refObj.targetKey.indexOf('doi:') === 0) {
        return refObj.targetKey.slice(4);
    }
    if (refObj.targetKey.indexOf('doi.org/') === 0) {
        return refObj.targetKey.slice(8).toLowerCase();
    }
    if (refObj.targetKey.indexOf('dx.doi.org/') === 0) {
        return refObj.targetKey.slice(11).toLowerCase();
    }
    return '';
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

function _buildConflictedNameSet(fullCandidateTokens) {
    const byKey = Object.create(null);
    const conflicted = new Set();

    for (let i = 0; i < fullCandidateTokens.length; i++) {
        const tk = fullCandidateTokens[i];
        if (tk.isSelfClosing || tk.isInsideLDR || !tk.name || tk.follow || tk.extends) continue;
        const key = (tk.group || '') + '::' + tk.name;
        if (!byKey[key]) {
            byKey[key] = tk;
        } else {
            const first = byKey[key];
            const sameExact = first.normContent === tk.normContent &&
                ((!first.targetKey && !tk.targetKey) || _targetsMatchForClustering(first, tk));
            const sameTargetAndDiff = _targetsMatchForClustering(first, tk) && first.diffKey === tk.diffKey;
            if (!sameExact && !sameTargetAndDiff) {
                conflicted.add(key);
            }
        }
    }

    return conflicted;
}

function _scoreRefQuality(refObj) {
    const raw = String(refObj && refObj.content || '');
    const uncommented = raw.replace(/<!--[\s\S]*?-->/g, ' ').trim();
    let score = Math.min(uncommented.length, 5000);

    if (/\{\{\s*(?:(?:template|साँचा|सांचा)\s*:\s*)?(?:cite[\s_a-z]*|citation|उद्धरण|सन्दर्भ|वेब\s+सन्दर्भ|पुस्तक\s+सन्दर्भ|समाचार\s+सन्दर्भ)(?=[|\s}])/i.test(uncommented)) {
        score += 10000;
    }
    if (/\|\s*archive-?url\s*=\s*[^|}\s]+/i.test(uncommented) || /\{\{\s*webarchive\b/i.test(uncommented)) {
        score += 1000;
    }
    const metaFields = [
        /\|\s*title\s*=\s*[^|}\s]+/i,
        /\|\s*(?:author\d*|last\d*)\s*=\s*[^|}\s]+/i,
        /\|\s*(?:date|year)\s*=\s*[^|}\s]+/i,
        /\|\s*(?:doi|isbn|pmid|pmc|jstor|arxiv)\s*=\s*[^|}\s]+/i,
        /\|\s*(?:publisher|work|website|newspaper|journal)\s*=\s*[^|}\s]+/i
    ];
    for (let i = 0; i < metaFields.length; i++) {
        if (metaFields[i].test(uncommented)) {
            score += 100;
        }
    }
    return score;
}

function _hasUnresolvedDuplicateRefs(wikitext) {
    const ignored = getIgnoredRanges(wikitext);
    const ldr = getLdrRanges(wikitext, ignored);
    const tokens = parseRefTokensSafely(wikitext, ignored, ldr);
    const fullRefs = [];

    for (let i = 0; i < tokens.length; i++) {
        const tk = tokens[i];
        if (tk.isSelfClosing || tk.isInsideLDR || tk.follow || tk.extends || !tk.content) continue;
        if (isShorthandBackRef(tk.content)) continue;
        const target = extractPrimaryTargetFromWikitext(tk.content);
        if (target.isWikipediaPrimary) continue;

        fullRefs.push({
            group: tk.group || '',
            normContent: _normalizeRefContentForExactMatch(tk.content),
            targetKey: target.key,
            isGenericRoot: target.isGenericRoot,
            diffKey: extractDifferentiatingParams(tk.content)
        });
    }

    for (let i = 0; i < fullRefs.length; i++) {
        const a = fullRefs[i];
        for (let j = i + 1; j < fullRefs.length; j++) {
            const b = fullRefs[j];
            if (a.group !== b.group) continue;
            if (
                a.normContent === b.normContent &&
                ((!a.targetKey && !b.targetKey) || _targetsMatchForClustering(a, b))
            ) {
                return true;
            }
            if (_targetsMatchForClustering(a, b) && a.diffKey === b.diffKey) {
                if (a.isGenericRoot) {
                    if (calculateSimilarityPct(a.normContent, b.normContent, 80) >= 80) {
                        return true;
                    }
                } else {
                    return true;
                }
            }
        }
    }

    return false;
}

function consolidateDuplicateRefsInWikitext(wikitext, matchCriteria, minSimilarityPct, removeTemplateFlag) {
    const criteria = matchCriteria || 'url_and_sim';
    const minSim = (typeof minSimilarityPct === 'number' && !isNaN(minSimilarityPct)) ? minSimilarityPct : 0;

    if (!wikitext || typeof wikitext !== 'string') {
        return {
            changed: false,
            mergedCount: 0,
            groupsCount: 0,
            collapsedRepeatCount: 0,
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
            const target = extractPrimaryTargetFromWikitext(rawTk.content);
            if (target.isWikipediaPrimary) {
                skippedWikipediaRefs++;
            }

            const normContent = _normalizeRefContentForExactMatch(rawTk.content);
            const diffKey = extractDifferentiatingParams(rawTk.content);

            refTokens.push({
                start: rawTk.start,
                end: rawTk.end,
                isSelfClosing: false,
                isInsideLDR: rawTk.isInsideLDR,
                ldrRangeId: rawTk.ldrRangeId,
                isWikipediaPrimary: target.isWikipediaPrimary,
                name: rawTk.name,
                group: rawTk.group,
                follow: rawTk.follow,
                extends: rawTk.extends,
                extraAttrsRaw: rawTk.extraAttrsRaw,
                content: rawTk.content,
                normContent: normContent,
                primaryUrl: target.url,
                targetKey: target.key,
                targetKind: target.kind,
                isGenericRoot: target.isGenericRoot,
                diffKey: diffKey,
                fullRaw: rawTk.fullRaw
            });
        }
    }

    // Exclude self-closing, LDR, follow/extends, empty, wikipedia.org primary, and shorthand back-refs
    const fullRefs = refTokens.filter(function (t) {
        return !t.isSelfClosing &&
            !t.isInsideLDR &&
            !t.follow &&
            !t.extends &&
            t.content.length > 0 &&
            !t.isWikipediaPrimary &&
            !isShorthandBackRef(t.content);
    });

    const assignedCluster = new Array(fullRefs.length).fill(-1);
    const clusters = [];

    for (let i = 0; i < fullRefs.length; i++) {
        if (assignedCluster[i] !== -1) continue;
        const baseRef = fullRefs[i];
        const currentCluster = [baseRef];
        assignedCluster[i] = clusters.length;

        for (let j = i + 1; j < fullRefs.length; j++) {
            if (assignedCluster[j] !== -1) continue;
            const candRef = fullRefs[j];

            if (baseRef.group !== candRef.group) continue;

            let isMatch = false;
            if (
                baseRef.normContent === candRef.normContent &&
                ((!baseRef.targetKey && !candRef.targetKey) || _targetsMatchForClustering(baseRef, candRef))
            ) {
                isMatch = true;
            } else if (criteria === 'url_and_sim' && _targetsMatchForClustering(baseRef, candRef)) {
                if (baseRef.diffKey === candRef.diffKey) {
                    const requiredSim = baseRef.isGenericRoot ? Math.max(minSim, 80) : minSim;
                    if (requiredSim <= 0) {
                        isMatch = true;
                    } else if (calculateSimilarityPct(baseRef.normContent, candRef.normContent, requiredSim) >= requiredSim) {
                        isMatch = true;
                    }
                }
            }

            if (isMatch) {
                currentCluster.push(candRef);
                assignedCluster[j] = clusters.length;
            }
        }

        if (currentCluster.length > 1) {
            clusters.push(currentCluster);
        }
    }

    const conflictedNamesSet = _buildConflictedNameSet(
        refTokens.filter(function (t) {
            return !t.isSelfClosing && !t.isInsideLDR && !t.follow && !t.extends && t.content && t.content.length > 0;
        })
    );

    const replacementsMap = new Map();
    const renamedOldNamesMap = Object.create(null);
    const nameCounter = { val: 0 };
    let mergedCount = 0;
    const detailsList = [];

    for (let c = 0; c < clusters.length; c++) {
        const cluster = clusters[c];
        const clusterGroup = cluster[0].group || '';

        // 2-pass canonical name selection: prefer valid non-integer non-conflicted name, else generate
        let chosenName = '';
        for (let m = 0; m < cluster.length; m++) {
            const candName = cluster[m].name;
            if (isValidRefName(candName) && !conflictedNamesSet.has(clusterGroup + '::' + candName)) {
                chosenName = candName;
                break;
            }
        }
        if (!chosenName) {
            chosenName = generateRefNameFromTarget(cluster[0].targetKey, usedNamesExact, nameCounter);
        }

        // Pass 2: record all distinct non-conflicted old names in the same group (case-sensitive!)
        for (let m = 0; m < cluster.length; m++) {
            const oldName = cluster[m].name;
            if (oldName && oldName !== chosenName && !conflictedNamesSet.has(clusterGroup + '::' + oldName)) {
                const oldKey = clusterGroup + '::' + oldName;
                renamedOldNamesMap[oldKey] = chosenName;
            }
        }

        let bestRef = cluster[0];
        let bestScore = _scoreRefQuality(bestRef);
        for (let b = 1; b < cluster.length; b++) {
            const candScore = _scoreRefQuality(cluster[b]);
            if (candScore > bestScore) {
                bestRef = cluster[b];
                bestScore = candScore;
            }
        }

        const masterAttrs = _buildRefTagOpenAttrs(chosenName, clusterGroup, cluster[0].extraAttrsRaw || bestRef.extraAttrsRaw);
        const masterTag = '<ref ' + masterAttrs + '>' + bestRef.content + '</ref>';
        const selfClosingAttrs = _buildRefTagOpenAttrs(chosenName, clusterGroup, '');
        const selfClosingTag = '<ref ' + selfClosingAttrs + ' />';

        if (cluster[0].fullRaw !== masterTag) {
            replacementsMap.set(cluster[0].start, {
                start: cluster[0].start,
                end: cluster[0].end,
                text: masterTag
            });
        }

        for (let s = 1; s < cluster.length; s++) {
            const dupSelfAttrs = _buildRefTagOpenAttrs(chosenName, clusterGroup, cluster[s].extraAttrsRaw);
            const dupSelfTag = '<ref ' + dupSelfAttrs + ' />';
            replacementsMap.set(cluster[s].start, {
                start: cluster[s].start,
                end: cluster[s].end,
                text: cluster[s].extraAttrsRaw ? dupSelfTag : selfClosingTag
            });
            mergedCount++;
        }

        detailsList.push({
            refName: chosenName,
            url: cluster[0].primaryUrl || cluster[0].targetKey || '(समान पाठ सन्दर्भ)',
            count: cluster.length
        });
    }

    // Remap pre-existing self-closing refs and follow/extends chains in the same case-sensitive group
    for (let tIdx = 0; tIdx < refTokens.length; tIdx++) {
        const tk = refTokens[tIdx];
        const tkGroup = tk.group || '';
        if (tk.isSelfClosing && !tk.isInsideLDR && tk.name && !tk.follow && !tk.extends) {
            const tkKey = tkGroup + '::' + tk.name;
            if (Object.prototype.hasOwnProperty.call(renamedOldNamesMap, tkKey)) {
                const targetName = renamedOldNamesMap[tkKey];
                const remappedAttrs = _buildRefTagOpenAttrs(targetName, tkGroup, tk.extraAttrsRaw);
                replacementsMap.set(tk.start, {
                    start: tk.start,
                    end: tk.end,
                    text: '<ref ' + remappedAttrs + ' />'
                });
            }
        } else if (tk.follow || tk.extends) {
            let newFollow = tk.follow || '';
            let newExtends = tk.extends || '';
            let refAttrChanged = false;

            if (newFollow) {
                const followKey = tkGroup + '::' + newFollow;
                if (Object.prototype.hasOwnProperty.call(renamedOldNamesMap, followKey)) {
                    newFollow = renamedOldNamesMap[followKey];
                    refAttrChanged = true;
                }
            }
            if (newExtends) {
                const extendsKey = tkGroup + '::' + newExtends;
                if (Object.prototype.hasOwnProperty.call(renamedOldNamesMap, extendsKey)) {
                    newExtends = renamedOldNamesMap[extendsKey];
                    refAttrChanged = true;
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
                nextTk.name !== tk.name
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

    const hasRemainingDuplicates = _hasUnresolvedDuplicateRefs(newWikitext);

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
        groupsCount: clusters.length,
        collapsedRepeatCount: collapsedRepeatCount,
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

    if (res.templateRemoved) {
        const tplLabel = (res.removedTemplates && res.removedTemplates.length > 0)
            ? res.removedTemplates.map(function (t) { return OPEN_TPL + t + CLOSE_TPL; }).join(', ')
            : 'द्विरुक्त सन्दर्भ साँचा';

        if (merged === 0 && collapsed === 0) {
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
