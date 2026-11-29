'use strict';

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

// @bundle-ignore-start
module.exports = {
    calculateSimilarityPct,
    normalizeCitationTextForComparison,
    calculateTokenSimilarityPct
};
// @bundle-ignore-end
