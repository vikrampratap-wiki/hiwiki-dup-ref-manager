'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
    calculateSimilarityPct,
    normalizeCitationTextForComparison,
    calculateTokenSimilarityPct
} = require('../../../src/core/similarity');
const { consolidateDuplicateRefsInWikitext } = require('../../../src/core/wikitextFixer');
const {
    extractBalancedParamValue,
    extractPageMentionsUnicode,
    extractDifferentiatingParams,
    isShorthandBackRef,
    areIntentionallyDifferentCitations
} = require('../../../src/core/differentiation');

test('calculateSimilarityPct matches exact Levenshtein ratio and supports length-diff early exit', () => {
    assert.equal(calculateSimilarityPct('abc', 'abc'), 100);
    assert.equal(calculateSimilarityPct('', 'abc'), 0);
    assert.equal(calculateSimilarityPct('kitten', 'sitting'), 57);

    // Early exit when length diff makes threshold impossible
    const early = calculateSimilarityPct('a'.repeat(100), 'a'.repeat(20), 80);
    assert.ok(early < 80);
});

test('extractBalancedParamValue extracts nested {{...}}, [[...|...]], and <!-- | --> completely', () => {
    const cite = '{{cite book|author=X|quote={{lang|en|Hello | world}} [[Page|Link]] <!-- |ignored -->!|pages={{rp|12}}|title=Book}}';
    assert.deepEqual(
        extractBalancedParamValue(cite, ['quote']),
        ['{{lang|en|Hello | world}} [[Page|Link]] <!-- |ignored -->!']
    );
    assert.deepEqual(extractBalancedParamValue(cite, ['pages']), ['{{rp|12}}']);
});

test('extractPageMentionsUnicode detects Hindi/Devanagari pages and ignores S&P 500', () => {
    assert.deepEqual(extractPageMentionsUnicode('Author, पृ. १२'), ['पृ. १२']);
    assert.deepEqual(extractPageMentionsUnicode('लेखक, पृष्ठ ४५–४८, अध्याय २'), ['पृष्ठ ४५–४८']);
    assert.deepEqual(extractPageMentionsUnicode('Smith (2020), pp. 12-15'), ['pp. 12-15']);
    assert.deepEqual(extractPageMentionsUnicode('S&P 500 falls 2% in U.P. 2024'), []);
});

test('extractDifferentiatingParams distinguishes nested quotes and Devanagari pages', () => {
    const a = '{{cite web|url=https://ex.com|quote={{lang|en|Quote A}}|pages={{rp|10}}}}';
    const b = '{{cite web|url=https://ex.com|quote={{lang|en|Quote B}}|pages={{rp|20}}}}';
    assert.notEqual(extractDifferentiatingParams(a), extractDifferentiatingParams(b));

    const hiA = 'पुस्तक, पृ. १२, https://ex.com';
    const hiB = 'पुस्तक, पृ. १५, https://ex.com';
    assert.notEqual(extractDifferentiatingParams(hiA), extractDifferentiatingParams(hiB));
});

test('isShorthandBackRef detects English and Hindi shorthand references with page numbers', () => {
    assert.equal(isShorthandBackRef('Ibid.'), true);
    assert.equal(isShorthandBackRef('Ibid., p. 5'), true);
    assert.equal(isShorthandBackRef('वही'), true);
    assert.equal(isShorthandBackRef('वही, पृ. ५'), true);
    assert.equal(isShorthandBackRef('op. cit., pp. 10-12'), true);
    assert.equal(isShorthandBackRef('तदेव, पृष्ठ १२'), true);
    assert.equal(isShorthandBackRef('पूर्वोक्त'), true);
    assert.equal(isShorthandBackRef('उपर्युक्त, पृ. ७'), true);
    assert.equal(isShorthandBackRef('{{cite web|url=https://example.com|title=Ibid}}'), false);
    assert.equal(isShorthandBackRef('Ibid Journal of Science and History in India'), false);
});

test('areIntentionallyDifferentCitations checks quotes, Devanagari pages, video timestamps, and ignores apostrophes', () => {
    assert.equal(
        areIntentionallyDifferentCitations('https://example.com', [
            { text: 'पुस्तक नाम, पृ. १२' },
            { text: 'पुस्तक नाम, पृ. १५' }
        ]),
        true
    );
    assert.equal(
        areIntentionallyDifferentCitations('https://youtube.com/watch?v=1', [
            { text: 'Video clip 01:15' },
            { text: 'Video clip 03:40' }
        ]),
        true
    );
    assert.equal(
        areIntentionallyDifferentCitations('https://example.com', [
            { text: 'Book', quotes: ['Quote one'] },
            { text: 'Book', quotes: ['Quote two'] }
        ]),
        true
    );
    // Apostrophes like India's / UK's must NOT be treated as different quoted titles
    assert.equal(
        areIntentionallyDifferentCitations('https://example.com', [
            { text: "India's economy grows, UK's trade report" },
            { text: "India's economy grows, UK's trade summary" }
        ]),
        false
    );
});

test('Tier 5: isShorthandBackRef avoids ReDoS and handles parenthesized locators', () => {
    const evil = 'a ' + '1, '.repeat(24) + 'x';
    const t0 = performance.now();
    assert.equal(isShorthandBackRef(evil), false);
    assert.ok(performance.now() - t0 < 50);

    const evilWithPrefix = 'Ibid. ' + '1, '.repeat(20) + 'x';
    const t1 = performance.now();
    assert.equal(isShorthandBackRef(evilWithPrefix), false);
    assert.ok(performance.now() - t1 < 50);

    assert.equal(isShorthandBackRef('Ibid. (p. 9)'), true);
    assert.equal(isShorthandBackRef('वही (पृ. ५)'), true);
    assert.equal(isShorthandBackRef('Ibid. p'), false);
});

test('Tier 5: extractBalancedParamValue preserves <nowiki>a|b</nowiki> and extractDifferentiatingParams ignores HTML comments', () => {
    const cite = '{{cite web|url=https://ex.com/nw|quote=<nowiki>a|b</nowiki>|pages=10}}';
    assert.deepEqual(extractBalancedParamValue(cite, ['quote']), ['<nowiki>a|b</nowiki>']);
    assert.deepEqual(extractBalancedParamValue(cite, ['pages']), ['10']);

    const diffA = extractDifferentiatingParams('{{cite web|url=https://example.com/c|title=Article}} <!-- पृ. १२ -->');
    const diffB = extractDifferentiatingParams('{{cite web|url=https://example.com/c|title=Article}}');
    assert.equal(diffA, diffB);

    const vidComment = extractDifferentiatingParams('{{cite web|url=https://example.com/x}} <!-- https://youtube.com/watch?v=1 01:23 -->');
    assert.equal(vidComment, '');
});

test('Tier 5: calculateSimilarityPct prunes dissimilar same-length strings quickly without false negatives', () => {
    const sA = 'A'.repeat(20) + 'BCDEFGHIJKLMNOPQRSTUVWXYZ'.repeat(22);
    const sB = 'A'.repeat(20) + 'ZYXWVUTSRQPONMLKJIHGFEDCBA'.slice(0, 25).repeat(22);
    const simNoHint = calculateSimilarityPct(sA, sB, 0);
    const simWithHint = calculateSimilarityPct(sA, sB, 85);
    assert.ok(simNoHint < 85);
    assert.ok(simWithHint < 85);
});

test('Tier 5: extractBalancedParamValue and extractDifferentiatingParams ignore depth-0 pipes before templates', () => {
    const inputA = '[https://portal.example.org/item News | Archive] {{cite web|url=https://example.com/story|pages=10}}';
    const inputB = '[https://portal.example.org/item News | Archive] {{cite web|url=https://example.com/story|pages=20}}';
    assert.deepEqual(extractBalancedParamValue(inputA, ['pages']), ['10']);
    assert.deepEqual(extractBalancedParamValue(inputB, ['pages']), ['20']);
    assert.notEqual(extractDifferentiatingParams(inputA), extractDifferentiatingParams(inputB));

    const nestedInput = '{{lang|en|Note}} | {{cite web|quote={{cite web|url=https://inner.example/a}}|url=https://outer.example/b|pages=5}}';
    assert.deepEqual(extractBalancedParamValue(nestedInput, ['pages']), ['5']);
    assert.deepEqual(extractBalancedParamValue(nestedInput, ['quote']), ['{{cite web|url=https://inner.example/a}}']);

    const tableInput = '{| class="wikitable" | cell |} {{cite web|url=https://example.com/tbl|pages=3}}';
    assert.deepEqual(extractBalancedParamValue(tableInput, ['pages']), ['3']);
});

test('Proactive v6.1: handles Hindi prose page ranges (47 से 49 पृष्ठ तक, 49 से 52, 54 से 74 पृष्ठ तक), पृ॰, and structural locators', () => {
    assert.deepEqual(extractPageMentionsUnicode('शर्मा (2020), 47 से 49 पृष्ठ तक'), ['47 से 49 पृष्ठ तक']);
    assert.deepEqual(extractPageMentionsUnicode('शर्मा (2020), 54 से 74 पृष्ठ तक संदर्भित'), ['54 से 74 पृष्ठ तक']);
    assert.deepEqual(extractPageMentionsUnicode('पृ॰ १२'), ['पृ॰ १२']);
    assert.deepEqual(extractPageMentionsUnicode('पृष्ठ संख्या ४७ से लेकर ४९ तक'), ['पृष्ठ संख्या ४७ से लेकर ४९ तक']);
    assert.deepEqual(extractPageMentionsUnicode('Smith, pp. iv–x, p. A4–A7'), ['pp. iv–x', 'p. A4–A7']);
    assert.deepEqual(extractPageMentionsUnicode('See https://example.com/p.12/47-49 for details'), []);

    const r1 = extractDifferentiatingParams('शर्मा, [https://example.com/bk पुस्तक], 47 से 49 पृष्ठ तक');
    const r2 = extractDifferentiatingParams('शर्मा, [https://example.com/bk पुस्तक], 49 से 52');
    const r3 = extractDifferentiatingParams('शर्मा, [https://example.com/bk पुस्तक], 54 से 74 पृष्ठ तक');
    assert.notEqual(r1, '');
    assert.notEqual(r2, '');
    assert.notEqual(r3, '');
    assert.equal(new Set([r1, r2, r3]).size, 3);

    // Same page written with Hindi prose prefix vs suffix aligns cleanly
    const pPrefix = extractDifferentiatingParams('शर्मा, [https://example.com/bk पुस्तक], पृष्ठ 47 से 49 तक');
    assert.equal(pPrefix, r1);

    // |title= with year range must NOT prevent bare-URL merge
    assert.equal(
        extractDifferentiatingParams('{{cite web|url=https://example.com/a|title=India 1947-50 Policy}}'),
        ''
    );

    // Hindi structural & legal/scriptural locators and template volume/issue params
    assert.notEqual(
        extractDifferentiatingParams('{{cite book|isbn=9788112345678|volume=1}}'),
        extractDifferentiatingParams('{{cite book|isbn=9788112345678|volume=2}}')
    );
    assert.notEqual(
        extractDifferentiatingParams('[https://example.com/law संविधान], अनुच्छेद 14'),
        extractDifferentiatingParams('[https://example.com/law संविधान], अनुच्छेद 21')
    );

    // Shorthand back-refs with Hindi prose ranges & Roman pages
    assert.equal(isShorthandBackRef('वही, 47 से 49 पृष्ठ तक'), true);
    assert.equal(isShorthandBackRef('Ibid., pp. iv–x'), true);

    // Mixed partial page clusters in areIntentionallyDifferentCitations (no every() blindspot)
    assert.equal(
        areIntentionallyDifferentCitations('https://example.com/bk', [
            { text: 'पुस्तक' },
            { text: 'पुस्तक, 47 से 49 पृष्ठ तक' },
            { text: 'पुस्तक, 54 से 74 पृष्ठ तक' }
        ]),
        true
    );
});

test('v6.5 similarity & Hindi param guards: token similarity merges reordered identical citations at high minSim and Hindi |शीर्षक= years are protected', () => {
    assert.equal(
        normalizeCitationTextForComparison('{{Cite web|title=वर्ष २०२४ <!-- c -->|author=अ}}'),
        '{{cite web|title=वर्ष 2024 |author=अ}}'
    );

    const tplA = '{{cite news|url=https://example.org/a|title=राष्ट्रीय नीति|author=अजय|date=2025-01-10|newspaper=जनसत्ता}}';
    const tplB = '{{cite news|newspaper=जनसत्ता|date=2025-01-10|author=अजय|title=राष्ट्रीय नीति|url=https://example.org/a}}';
    assert.equal(calculateTokenSimilarityPct(tplA, tplB), 100);

    // Parameter-reordered identical-metadata citations should consolidate even with minSim=85
    const wtReordered = `क<ref>${tplA}</ref> ख<ref>${tplB}</ref>`;
    const resReordered = consolidateDuplicateRefsInWikitext(wtReordered, 'url_and_sim', 85, false);
    assert.equal(resReordered.mergedCount, 1);

    // Distinct titles still respect high minSim threshold
    const wtDistinct = [
        'अ<ref>{{cite news|url=https://example.org/a|title=पहली रिपोर्ट बहुत अलग लंबी}}</ref>',
        'ब<ref>{{cite news|url=https://example.org/a|title=संक्षिप्त}}</ref>'
    ].join(' ');
    const resDistinct = consolidateDuplicateRefsInWikitext(wtDistinct, 'url_and_sim', 85, false);
    assert.equal(resDistinct.mergedCount, 0);

    // Hindi non-locator parameter |शीर्षक= with year span 1947-50 must NOT produce a spurious page range diff
    assert.equal(
        extractDifferentiatingParams('{{समाचार सन्दर्भ|यूआरएल=https://example.org/hi|शीर्षक=भारत 1947-50 इतिहास}}'),
        ''
    );
});
