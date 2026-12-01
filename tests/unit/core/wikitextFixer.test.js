'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
    isValidRefName,
    generateRefNameFromTarget,
    consolidateDuplicateRefsInWikitext,
    buildFixEditSummary,
    buildFixShortNote
} = require('../../../src/core/wikitextFixer');

test('isValidRefName rejects pure integers and empty strings', () => {
    assert.equal(isValidRefName('1'), false);
    assert.equal(isValidRefName('42'), false);
    assert.equal(isValidRefName(''), false);
    assert.equal(isValidRefName('  '), false);
    assert.equal(isValidRefName('ref1'), true);
    assert.equal(isValidRefName('bbc'), true);
});

test('consolidateDuplicateRefsInWikitext preserves case-sensitive name & group and prefers non-integer names', () => {
    const wt = [
        'A<ref name="1">{{cite web|url=https://bbc.com/news/1|title=BBC Story}}</ref>',
        'B<ref name="bbc">{{cite web|url=https://bbc.com/news/1|title=BBC Story}}</ref>',
        'C<ref name="1" />',
        'D<ref name="News">{{cite web|url=https://cnn.com/1|title=CNN}}</ref>',
        'E<ref name="news">{{cite web|url=https://reuters.com/1|title=Reuters}}</ref>',
        'F<ref name="News" /> <ref name="news" />'
    ].join(' ');

    const res = consolidateDuplicateRefsInWikitext(wt, 'url_and_sim', 0, false);
    assert.equal(res.changed, true);
    assert.equal(res.mergedCount, 1);
    // "bbc" chosen over "1", and <ref name="1" /> remapped to <ref name="bbc" />
    assert.ok(res.newWikitext.includes('<ref name="bbc">{{cite web|url=https://bbc.com/news/1|title=BBC Story}}</ref>'));
    assert.ok(!res.newWikitext.includes('name="1"'));
    // "News" and "news" must remain completely distinct
    assert.ok(res.newWikitext.includes('<ref name="News">{{cite web|url=https://cnn.com/1|title=CNN}}</ref>'));
    assert.ok(res.newWikitext.includes('<ref name="news">{{cite web|url=https://reuters.com/1|title=Reuters}}</ref>'));
    assert.ok(res.newWikitext.includes('<ref name="News" /> <ref name="news" />'));
});

test('consolidateDuplicateRefsInWikitext remaps all-integer clusters and generates descriptive name', () => {
    const wt = [
        'A<ref name="1">{{cite web|url=https://bbc.com/story|title=S}}</ref>',
        'B<ref name="2">{{cite web|url=https://bbc.com/story|title=S}}</ref>',
        'C<ref name="1" /> D<ref name="2" />'
    ].join(' ');

    const res = consolidateDuplicateRefsInWikitext(wt, 'url_and_sim', 0, false);
    assert.equal(res.mergedCount, 1);
    assert.ok(res.newWikitext.includes('<ref name="bbc_1">'));
    assert.ok(!res.newWikitext.includes('name="1"'));
    assert.ok(!res.newWikitext.includes('name="2"'));
    assert.equal((res.newWikitext.match(/<ref name="bbc_1" \/>/g) || []).length, 3);
});

test('consolidateDuplicateRefsInWikitext collapses adjacent <ref>u</ref><ref>u</ref> and out-of-order repeat tags', () => {
    const wt1 = 'Word<ref>{{cite web|url=https://example.com/u|title=U}}</ref><ref>{{cite web|url=https://example.com/u|title=U}}</ref>.';
    const res1 = consolidateDuplicateRefsInWikitext(wt1, 'url_and_sim', 0, false);
    assert.equal(res1.mergedCount, 1);
    assert.equal(res1.collapsedRepeatCount, 1);
    assert.equal(res1.newWikitext, 'Word<ref name="example_1">{{cite web|url=https://example.com/u|title=U}}</ref>.');

    const wt2 = [
        'P1<ref group="Notes" name="n1">Text one</ref>',
        'P2<ref name=\'n1\' group=\'Notes\'>Text one</ref> <ref group="Notes" name="n1"/> <ref name="n1" group="Notes" />.'
    ].join(' ');
    const res2 = consolidateDuplicateRefsInWikitext(wt2, 'url_and_sim', 0, false);
    assert.equal(res2.mergedCount, 1);
    assert.equal(res2.collapsedRepeatCount, 2);
    assert.ok(res2.newWikitext.endsWith('P2<ref name="n1" group="Notes" />.'));
});

test('consolidateDuplicateRefsInWikitext protects follow, extends, LDR, and ignored blocks', () => {
    const wt = [
        'Main<ref name="base">{{cite book|isbn=978-0-306-40615-7|title=Book}}</ref>',
        'Cont<ref follow="base">{{cite book|isbn=978-0-306-40615-7|title=Book}}</ref>',
        'Sub<ref name="sub1" extends="base">{{cite book|isbn=978-0-306-40615-7|title=Book}}</ref>',
        '<nowiki><ref>Dup</ref><ref>Dup</ref></nowiki>',
        '<references><ref name="ldr1">Same</ref><ref name="ldr2">Same</ref></references>'
    ].join('\n');

    const res = consolidateDuplicateRefsInWikitext(wt, 'url_and_sim', 0, false);
    assert.equal(res.changed, false);
    assert.equal(res.mergedCount, 0);
    assert.equal(res.newWikitext, wt);
});

test('consolidateDuplicateRefsInWikitext merges DOI/PMID/ISBN refs and skips primary wikipedia.org only', () => {
    const wt = [
        'One<ref>{{cite journal|title=Study A|doi=10.1000/XYZ|author-link=https://en.wikipedia.org/wiki/Author}}</ref>',
        'Two<ref>{{cite journal|title=Study A|doi=10.1000/xyz}}</ref>',
        'WP<ref>{{cite web|url=https://hi.wikipedia.org/wiki/भारत}}</ref>',
        'WP2<ref>{{cite web|url=https://hi.wikipedia.org/wiki/भारत}}</ref>'
    ].join(' ');

    const res = consolidateDuplicateRefsInWikitext(wt, 'url_and_sim', 0, false);
    assert.equal(res.mergedCount, 1);
    assert.equal(res.skippedWikipediaRefs, 2);
    assert.ok(res.newWikitext.includes('<ref name="doi_1">'));
    assert.ok(res.newWikitext.includes('<ref name="doi_1" />'));
    // Primary Wikipedia refs untouched
    assert.ok(res.newWikitext.includes('WP<ref>{{cite web|url=https://hi.wikipedia.org/wiki/भारत}}</ref>'));
});

test('consolidateDuplicateRefsInWikitext respects Devanagari pages, nested quotes, and shorthand back-refs', () => {
    const wt = [
        'A<ref>{{cite book|url=https://ex.com/b|quote={{lang|en|First}}}} पृ. १२</ref>',
        'B<ref>{{cite book|url=https://ex.com/b|quote={{lang|en|Second}}}} पृ. १५</ref>',
        'C<ref>Ibid., p. 5</ref>',
        'D<ref>Ibid., p. 5</ref>',
        'E<ref>वही, पृ. ५</ref>',
        'F<ref>वही, पृ. ५</ref>'
    ].join(' ');

    const res = consolidateDuplicateRefsInWikitext(wt, 'url_and_sim', 0, false);
    assert.equal(res.mergedCount, 0);
    assert.equal(res.changed, false);
});

test('consolidateDuplicateRefsInWikitext does NOT remove maintenance template prematurely when duplicates remain', () => {
    const wt = [
        'A<ref>{{cite web|url=https://bbc.com/1|title=Story one}}</ref>',
        'B<ref>{{cite web|url=https://bbc.com/1|title=Story one extended}}</ref>',
        '== सन्दर्भ ==',
        '{{साँचा:Duplicated_citations|reason=test}}',
        '{{Reflist}}'
    ].join('\n');

    // In exact_only mode, A and B do not merge, so duplicates remain
    const resBlocked = consolidateDuplicateRefsInWikitext(wt, 'exact_only', 0, 'if_clean');
    assert.equal(resBlocked.mergedCount, 0);
    assert.equal(resBlocked.hasRemainingDuplicates, true);
    assert.equal(resBlocked.templateRemoved, false);
    assert.ok(resBlocked.newWikitext.includes('Duplicated_citations'));

    // In url_and_sim mode, A and B merge and no duplicates remain -> template safely removed
    const resClean = consolidateDuplicateRefsInWikitext(wt, 'url_and_sim', 0, 'if_clean');
    assert.equal(resClean.mergedCount, 1);
    assert.equal(resClean.hasRemainingDuplicates, false);
    assert.equal(resClean.templateRemoved, true);
    assert.ok(!resClean.newWikitext.includes('Duplicated_citations'));
});

test('buildFixEditSummary, buildFixShortNote, and generateRefNameFromTarget produce expected outputs', () => {
    const used = new Set(['bbc_1']);
    const counter = { val: 0 };
    assert.equal(generateRefNameFromTarget('bbc.com/news', used, counter), 'bbc_2');

    const summary = buildFixEditSummary({
        mergedCount: 2,
        groupsCount: 1,
        collapsedRepeatCount: 1,
        templateRemoved: true,
        removedTemplates: ['Duplicated citations']
    });
    assert.ok(summary.includes('2 द्विरुक्त सन्दर्भों को 1 नामित सन्दर्भ में एकीकृत किया'));
    assert.ok(summary.includes('1 लगातार दोहराया गया नामित सन्दर्भ टैग हटाया'));
    assert.ok(summary.includes('{{Duplicated citations}} हटाया'));

    const note = buildFixShortNote({ mergedCount: 2, collapsedRepeatCount: 1, templateRemoved: true });
    assert.equal(note, 'एकीकृत सन्दर्भ: 2, दोहराए टैग हटाए: 1, साँचा हटाया');
});

test('consolidateDuplicateRefsInWikitext isolates case-sensitive groups and cross-matches doi.org URLs with |doi=', () => {
    const wtGroups = [
        'A<ref group="Notes">{{cite web|url=https://bbc.com/1|title=One}}</ref>',
        'B<ref group="notes">{{cite web|url=https://bbc.com/1|title=One}}</ref>',
        'C<ref group="Notes">{{cite web|url=https://bbc.com/1|title=One}}</ref>'
    ].join(' ');

    const resGroups = consolidateDuplicateRefsInWikitext(wtGroups, 'url_and_sim', 0, false);
    assert.equal(resGroups.mergedCount, 1);
    assert.ok(resGroups.newWikitext.includes('<ref group="notes">{{cite web|url=https://bbc.com/1|title=One}}</ref>'));
    assert.ok(resGroups.newWikitext.includes('group="Notes"'));

    const wtDoi = [
        'X<ref>{{cite journal|url=https://doi.org/10.1038/nphys1170|title=Paper}}</ref>',
        'Y<ref>{{cite journal|doi=10.1038/nphys1170|title=Paper}}</ref>'
    ].join(' ');
    const resDoi = consolidateDuplicateRefsInWikitext(wtDoi, 'url_and_sim', 0, false);
    assert.equal(resDoi.mergedCount, 1);
    assert.equal(resDoi.hasRemainingDuplicates, false);
});

test('src/core/* files satisfy bundle-compatibility rules (zero require/module.exports leaks, unique top-level symbols)', () => {
    const coreDir = path.resolve(__dirname, '../../../src/core');
    const topoOrder = [
        'constants.js',
        'wikitextRanges.js',
        'urlAndIds.js',
        'similarity.js',
        'differentiation.js',
        'refParser.js',
        'templateOps.js',
        'wikitextFixer.js'
    ];

    let concatenated = '(function (window, document, mw, $) {\n"use strict";\n';
    for (const fileName of topoOrder) {
        let src = fs.readFileSync(path.join(coreDir, fileName), 'utf8');
        src = src.replace(/\/\/ @bundle-ignore-start[\s\S]*?\/\/ @bundle-ignore-end/g, '');
        src = src.replace(/^\s*'use strict';\s*/m, '');
        assert.equal(src.includes('require('), false, `Found require( outside bundle-ignore in ${fileName}`);
        assert.equal(src.includes('module.exports'), false, `Found module.exports outside bundle-ignore in ${fileName}`);
        concatenated += `\n// === ${fileName} ===\n${src}\n`;
    }
    concatenated += '\n})({}, {}, {}, {});\n';
    // Must parse cleanly in a single scope with zero duplicate declarations
    assert.doesNotThrow(() => new Function(concatenated));
});

test('consolidateDuplicateRefsInWikitext collapses pre-existing adjacent out-of-order self-closing repeats while preserving differing extraAttrsRaw', () => {
    const wt = [
        'A<ref name="r1" group="g1">https://example.com/g</ref>',
        'B<ref group="g1" name="r1" /><ref name="r1" group="g1" />',
        'C<ref name="r2" /><ref name="r2" dir="rtl" />'
    ].join('\n');

    const res = consolidateDuplicateRefsInWikitext(wt, 'url_and_sim', 0, false);
    assert.equal(res.changed, true);
    assert.equal(res.mergedCount, 0);
    assert.equal(res.collapsedRepeatCount, 1);
    const lines = res.newWikitext.split('\n');
    assert.equal((lines[1].match(/<ref\b/g) || []).length, 1);
    assert.equal((lines[2].match(/<ref\b/g) || []).length, 2);
});

test('consolidateDuplicateRefsInWikitext preserves URL path case in exact matching and template-removal checks', () => {
    const wt = [
        'A<ref name="News">https://Example.COM/News</ref>',
        'B<ref name="news">https://example.com/news</ref>',
        'C<ref>https://Example.COM/Case?Q=1</ref>',
        'D<ref>https://example.com/Case?Q=1</ref>',
        '== सन्दर्भ ==',
        '{{Duplicated_citations}}',
        '{{Reflist}}'
    ].join('\n');

    const res = consolidateDuplicateRefsInWikitext(wt, 'url_and_sim', 0, 'if_clean');
    assert.equal(res.mergedCount, 1);
    assert.equal(res.hasRemainingDuplicates, false);
    assert.equal(res.templateRemoved, true);
    assert.ok(res.newWikitext.includes('<ref name="News">https://Example.COM/News</ref>'));
    assert.ok(res.newWikitext.includes('<ref name="news">https://example.com/news</ref>'));
    assert.equal((res.newWikitext.match(/Case\?Q=1/g) || []).length, 1);
});

test('Tier 5: consolidateDuplicateRefsInWikitext updates follow and extends when target ref name is renamed', () => {
    const wt = [
        'A<ref name="1">https://example.com/book</ref>',
        'B<ref name="valid_src">https://example.com/book</ref>',
        'C<ref follow="1">Page 2</ref>',
        'D<ref name="main_src">https://example.com/book2</ref>',
        'E<ref name="ext_target">https://example.com/book2</ref>',
        'F<ref name="sub1" extends="ext_target">p. 42</ref>',
        'G<ref group="Other" follow="1">Other group untouched</ref>'
    ].join('\n');

    const res = consolidateDuplicateRefsInWikitext(wt, 'url_and_sim', 0, false);
    assert.ok(res.newWikitext.includes('<ref follow="valid_src">Page 2</ref>'));
    assert.ok(res.newWikitext.includes('<ref name="sub1" extends="main_src">p. 42</ref>'));
    assert.ok(res.newWikitext.includes('<ref group="Other" follow="1">Other group untouched</ref>'));
});

test('Tier 5: consolidateDuplicateRefsInWikitext handles 100 distinct same-URL 600-char citations in < 1000ms', () => {
    const parts = [];
    for (let i = 0; i < 100; i++) {
        let pad = '';
        let seed = (i + 1) * 2654435761;
        for (let k = 0; k < 600; k++) {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            pad += String.fromCharCode(65 + (seed % 26));
        }
        parts.push(`R${i}<ref>{{cite web|url=https://shared.example.com/portal|title=Report ${i} ${pad}}}</ref>`);
    }
    const wt = parts.join(' ');
    const t0 = performance.now();
    const res = consolidateDuplicateRefsInWikitext(wt, 'url_and_sim', 85, false);
    const elapsed = performance.now() - t0;
    assert.equal(res.mergedCount, 0);
    assert.ok(elapsed < 1000, `100 same-URL consolidation took ${elapsed.toFixed(1)}ms`);
});

test('Tier 5: consolidateDuplicateRefsInWikitext preserves differing pages after depth-0 pipes and uses explicit |url= for naming', () => {
    const noMergeWt = [
        'A<ref>[https://portal.example.org/item News | BBC] {{cite web|url=https://example.com/story|pages=10}}</ref>',
        'B<ref>[https://portal.example.org/item News | BBC] {{cite web|url=https://example.com/story|pages=20}}</ref>'
    ].join('\n');
    const noMergeRes = consolidateDuplicateRefsInWikitext(noMergeWt, 'url_and_sim', 0, false);
    assert.equal(noMergeRes.changed, false);
    assert.equal(noMergeRes.mergedCount, 0);

    const mergeExtPipeWt = [
        'A<ref>[https://portal.example.org/item News | BBC] {{cite web|url=https://example.com/story|pages=10}}</ref>',
        'B<ref>[https://portal.example.org/item News | BBC] {{cite web|url=https://example.com/story|pages=10}}</ref>'
    ].join('\n');
    const mergeExtPipeRes = consolidateDuplicateRefsInWikitext(mergeExtPipeWt, 'url_and_sim', 0, false);
    assert.equal(mergeExtPipeRes.changed, true);
    assert.equal(mergeExtPipeRes.mergedCount, 1);
    assert.ok(mergeExtPipeRes.newWikitext.includes('name="example_1"'));
    assert.ok(!mergeExtPipeRes.newWikitext.includes('name="portal_'));

    const mergeNestedWt = [
        'C<ref>{{lang|en|Note}} | {{cite web|quote={{cite web|url=https://inner.example/a}}|url=https://outer.example/b|pages=5}}</ref>',
        'D<ref>{{lang|en|Note}} | {{cite web|quote={{cite web|url=https://inner.example/a}}|url=https://outer.example/b|pages=5}}</ref>',
        'E<ref>{{cite web|url=https://inner.example/a|title=Separate}}</ref>'
    ].join('\n');
    const mergeNestedRes = consolidateDuplicateRefsInWikitext(mergeNestedWt, 'url_and_sim', 0, false);
    assert.equal(mergeNestedRes.changed, true);
    assert.equal(mergeNestedRes.mergedCount, 1);
    assert.ok(mergeNestedRes.newWikitext.includes('name="outer_1"'));
    assert.ok(mergeNestedRes.newWikitext.includes('E<ref>{{cite web|url=https://inner.example/a|title=Separate}}</ref>'));
});

test('Proactive v6.1: never merges 47 से 49 पृष्ठ तक / 49 से 52 / 54 से 74 पृष्ठ तक, protects conflicted names, and prefers structured templates', () => {
    const pageRangesWt = [
        'क<ref>{{cite book|isbn=978-81-123-4567-8|title=भारत का इतिहास}} 47 से 49 पृष्ठ तक</ref>',
        'ख<ref>{{cite book|isbn=978-81-123-4567-8|title=भारत का इतिहास}} 49 से 52</ref>',
        'ग<ref>{{cite book|isbn=978-81-123-4567-8|title=भारत का इतिहास}} 54 से 74 पृष्ठ तक</ref>',
        'घ<ref>{{cite book|isbn=978-81-123-4567-8|title=भारत का इतिहास|volume=1}}</ref>',
        'ङ<ref>{{cite book|isbn=978-81-123-4567-8|title=भारत का इतिहास|volume=2}}</ref>',
        'च<ref>वही, 47 से 49 पृष्ठ तक</ref>',
        'छ<ref>वही, 47 से 49 पृष्ठ तक</ref>'
    ].join('\n');
    const pageRangesRes = consolidateDuplicateRefsInWikitext(pageRangesWt, 'url_and_sim', 0, false);
    assert.equal(pageRangesRes.changed, false);
    assert.equal(pageRangesRes.mergedCount, 0);
    assert.equal(pageRangesRes.hasRemainingDuplicates, false);

    // Genuine duplicate with matching range (47 से 49 पृष्ठ तक vs पृष्ठ 47 से 49 तक) MUST still merge
    const sameRangeWt = [
        'अ<ref>[https://example.com/book पुस्तक], 47 से 49 पृष्ठ तक</ref>',
        'ब<ref>[https://example.com/book पुस्तक], पृष्ठ 47 से 49 तक</ref>'
    ].join('\n');
    const sameRangeRes = consolidateDuplicateRefsInWikitext(sameRangeWt, 'url_and_sim', 0, false);
    assert.equal(sameRangeRes.mergedCount, 1);

    // Conflicted duplicate name guard: <ref name="dup"> for Site A must not be hijacked by Site B
    const conflictedWt = [
        'A<ref name="dup">https://sitea.example.org/a</ref>',
        'B<ref name="dup">https://siteb.example.org/b</ref>',
        'C<ref>https://siteb.example.org/b</ref>',
        'D<ref name="dup" />'
    ].join('\n');
    const conflictedRes = consolidateDuplicateRefsInWikitext(conflictedWt, 'url_and_sim', 0, false);
    assert.equal(conflictedRes.mergedCount, 1);
    assert.ok(conflictedRes.newWikitext.includes('D<ref name="dup" />'), 'Self-closing conflicted ref must remain intact');
    assert.ok(conflictedRes.newWikitext.includes('<ref name="siteb_1">'), 'Must generate non-conflicted name for Site B cluster');

    // Structured template + archive-url wins over longer unstructured plain link + comment, and {{Webarchive}} merges cleanly
    const qualityWt = [
        'P1<ref>[https://news.example.org/story यह बहुत ही लंबा अनफ़ॉर्मेटेड वर्णन है <!-- लंबा कमेंट -->] {{Webarchive|url=https://web.archive.org/web/2021/https://news.example.org/story}}</ref>',
        'P2<ref>{{cite news|url=https://news.example.org/story|title=शीर्षक|archive-url=https://web.archive.org/web/2021/https://news.example.org/story}}</ref>'
    ].join('\n');
    const qualityRes = consolidateDuplicateRefsInWikitext(qualityWt, 'url_and_sim', 0, false);
    assert.equal(qualityRes.mergedCount, 1);
    assert.ok(qualityRes.newWikitext.includes('{{cite news|url=https://news.example.org/story'));
});

test('Canonical selection v6.5: prefers standard citation template over bare URL, prefers richer metadata & syntax cleanliness, preserves meaningful name, and safely enriches missing fields', () => {
    const { scoreCitationReferenceQuality } = require('../../../src/core/templateOps');

    // 1. Bare URL first -> Hindi standard template {{समाचार सन्दर्भ}} chosen as canonical, meaningful name preserved over auto_1, and missing archive-url + access-date imported safely
    const wt1 = [
        'क<ref name="auto_1">https://patrika.example.in/news/99</ref>',
        'ख<ref>{{cite web|url=https://patrika.example.in/news/99|title=बजट सत्र|archive-url=https://web.archive.org/web/20250101/https://patrika.example.in/news/99|access-date=2025-02-01}}</ref>',
        'ग<ref name="Patrika_Budget_2025">{{समाचार सन्दर्भ|यूआरएल=https://patrika.example.in/news/99|शीर्षक=बजट सत्र की घोषणा|लेखक=रमेश शर्मा|तिथि=2025-01-15|समाचारपत्र=दैनिक पत्रिका}}</ref>',
        'घ<ref name="auto_1" />'
    ].join('\n');

    const res1 = consolidateDuplicateRefsInWikitext(wt1, 'url_and_sim', 0, false);
    assert.equal(res1.changed, true);
    assert.equal(res1.mergedCount, 2);
    assert.equal(res1.details[0].refName, 'Patrika_Budget_2025');
    assert.equal(res1.details[0].canonicalUpgraded, true);
    assert.ok(res1.details[0].enrichedFields.includes('archive-url'));
    assert.ok(res1.details[0].enrichedFields.includes('access-date'));
    assert.ok(
        res1.newWikitext.includes('<ref name="Patrika_Budget_2025">{{समाचार सन्दर्भ|यूआरएल=https://patrika.example.in/news/99|शीर्षक=बजट सत्र की घोषणा|लेखक=रमेश शर्मा|तिथि=2025-01-15|समाचारपत्र=दैनिक पत्रिका|archive-url=https://web.archive.org/web/20250101/https://patrika.example.in/news/99|access-date=2025-02-01}}</ref>'),
        'Canonical template must preserve existing Hindi fields and safely import missing archive-url and access-date'
    );
    assert.equal((res1.newWikitext.match(/<ref name="Patrika_Budget_2025" \/>/g) || []).length, 3);
    assert.ok(!res1.newWikitext.includes('name="auto_1"'));

    // 2. Clean error-free citation beats longer broken template (unclosed braces / stray pipes / invalid ISBN)
    const wtBrokenVsClean = [
        'अ<ref>{{cite web|url=https://clean.example.org/post|title=बहुत लंबा पर टूटा सन्दर्भ |||=गड़बड़ |isbn=123456 {{broken_nested}}</ref>',
        'ब<ref>{{cite web|url=https://clean.example.org/post|title=साफ़ व त्रुटिहीन शीर्षक|date=2025-01-10}}</ref>'
    ].join('\n');
    const brokenScore = scoreCitationReferenceQuality({
        content: '{{cite web|url=https://clean.example.org/post|title=बहुत लंबा पर टूटा सन्दर्भ |||=गड़बड़ |isbn=123456 {{broken_nested}}',
        fullRaw: '<ref>...</ref>'
    });
    const cleanScore = scoreCitationReferenceQuality({
        content: '{{cite web|url=https://clean.example.org/post|title=साफ़ व त्रुटिहीन शीर्षक|date=2025-01-10}}',
        fullRaw: '<ref>...</ref>'
    });
    assert.ok(cleanScore > brokenScore, 'Clean citation must score higher than broken-syntax citation');

    const resBroken = consolidateDuplicateRefsInWikitext(wtBrokenVsClean, 'url_and_sim', 0, false);
    assert.equal(resBroken.mergedCount, 1);
    assert.ok(resBroken.newWikitext.includes('|title=साफ़ व त्रुटिहीन शीर्षक|date=2025-01-10}}'));

    // 3. Fills empty placeholder slots (|archive-url=|date=) in-place instead of creating duplicate CS1 params, and harvests {{Webarchive}} from plain-link donor
    const wtSlots = [
        'एक<ref>{{cite web|url=https://slot.example.org/a|title=मुख्य शीर्षक|archive-url= |date=}}</ref>',
        'दो<ref>[https://slot.example.org/a शीर्षक] {{Webarchive|url=https://web.archive.org/web/20240505/https://slot.example.org/a|date=2024-05-05}}</ref>',
        'तीन<ref>{{cite web|url=https://slot.example.org/a|title=दूसरा शीर्षक|date=2024-04-01|isbn=INVALID_ISBN}}</ref>'
    ].join('\n');
    const resSlots = consolidateDuplicateRefsInWikitext(wtSlots, 'url_and_sim', 0, false);
    assert.equal(resSlots.mergedCount, 2);
    assert.ok(resSlots.newWikitext.includes('|title=मुख्य शीर्षक|'));
    assert.ok(!resSlots.newWikitext.includes('दूसरा शीर्षक'), 'Existing canonical title must never be overwritten');
    assert.ok(!resSlots.newWikitext.includes('INVALID_ISBN'), 'Invalid donor ISBN must be rejected');
    assert.equal((resSlots.newWikitext.match(/archive-url=/g) || []).length, 1, 'Must fill empty archive-url slot without creating duplicate param');
    assert.equal((resSlots.newWikitext.match(/\|date=/g) || []).length, 1, 'Must fill empty date slot without creating duplicate param');
    assert.ok(resSlots.newWikitext.includes('https://web.archive.org/web/20240505/https://slot.example.org/a'));
    assert.ok(resSlots.newWikitext.includes('2024-04-01'));
});

test('strips redundant ContentTranslation/VE <cite class="citation ... cs1"> HTML echoes inside <ref> without harming distinct citations', () => {
    const { scoreCitationReferenceQuality, stripRedundantCitationHtmlEcho } = require('../../../src/core/templateOps');

    const wt = [
        'तथ्य १<ref name="Vol - I 2002">{{Cite book|title=Sansad Bangali Charitavidhan (Bengali)|last=Vol - I|first=Subodh C. Sengupta & Anjali Basu|publisher=Sahitya Sansad|year=2002|isbn=81-85626-65-0|location=Kolkata|pages=545}}<cite class="citation book cs1" data-ve-ignore="true" id="CITEREFVol_-_I2002">Vol - I, Subodh C. Sengupta & Anjali Basu (2002). \'\'Sansad Bangali Charitavidhan (Bengali)\'\'. Kolkata: Sahitya Sansad. p.&nbsp;545. [[अंतर्राष्ट्रीय मानक पुस्तक संख्या|ISBN]]&nbsp;[[विशेष:पुस्तक स्रोत/81-85626-65-0|<bdi>81-85626-65-0</bdi>]].</cite></ref>',
        'तथ्य २<ref>{{Cite book|url=https://books.google.com/books?id=ZlyDot9RyGcC&q=Satish+Chandra+Vidyabhusan&pg=PA37|title=Collected Papers on Buddhist Studies|last=Padmanabh S. Jaini|year=2001|isbn=9788120817760|access-date=May 2, 2018}}</ref>',
        'तथ्य ३<ref name="Padmanabh S. Jaini 2018">{{Cite book|url=https://books.google.com/books?id=ZlyDot9RyGcC&q=Satish+Chandra+Vidyabhusan&pg=PA37|title=Collected Papers on Buddhist Studies|last=Padmanabh S. Jaini|year=2001|isbn=9788120817760|access-date=May 2, 2018}}<cite class="citation book cs1" data-ve-ignore="true" id="CITEREFPadmanabh_S._Jaini2001">Padmanabh S. Jaini (2001). [https://books.google.com/books?id=ZlyDot9RyGcC&q=Satish+Chandra+Vidyabhusan&pg=PA37 \'\'Collected Papers on Buddhist Studies\'\']. [[अंतर्राष्ट्रीय मानक पुस्तक संख्या|ISBN]]&nbsp;[[Special:BookSources/9788120817760|<bdi>9788120817760</bdi>]]<span class="reference-accessdate">. Retrieved <span class="nowrap">May 2,</span> 2018</span>.</cite></ref>',
        'तथ्य ४<ref name="CleanPref">{{Cite web|url=https://example.org/clean|title=Clean Source}}</ref> व <ref><cite class="citation web cs1" data-ve-ignore="true" id="CITEREFClean">Clean Source ([https://example.org/clean link])</cite></ref>'
    ].join('\n');

    // Clean {{Cite book}} scores strictly higher than corrupted {{Cite book}}<cite ...> or standalone <cite ...>
    const cleanScore = scoreCitationReferenceQuality({
        content: '{{Cite book|url=https://books.google.com/books?id=ZlyDot9RyGcC|title=Collected Papers on Buddhist Studies|isbn=9788120817760}}',
        fullRaw: '<ref>...</ref>'
    });
    const echoScore = scoreCitationReferenceQuality({
        content: '{{Cite book|url=https://books.google.com/books?id=ZlyDot9RyGcC|title=Collected Papers on Buddhist Studies|isbn=9788120817760}}<cite class="citation book cs1" data-ve-ignore="true" id="CITEREFPadmanabh_S._Jaini2001">Collected Papers on Buddhist Studies 9788120817760</cite>',
        fullRaw: '<ref>...</ref>'
    });
    assert.ok(cleanScore > echoScore, 'Clean template must outscore redundant <cite> echo template');

    const res = consolidateDuplicateRefsInWikitext(wt, 'url_and_sim', 50, false);
    assert.equal(res.changed, true);
    assert.equal(res.mergedCount, 2, 'Should consolidate both Jaini pair and CleanPref pair even at minSim=50');
    assert.ok(res.cleanedCiteEchoCount >= 1, 'Should also strip redundant <cite> HTML echo from standalone Vol - I ref');
    assert.ok(!/<cite\b/i.test(res.newWikitext), 'Output must never retain duplicated <cite class="citation ..."> HTML echoes alongside templates');
    assert.ok(res.newWikitext.includes('<ref name="Vol - I 2002">{{Cite book|title=Sansad Bangali Charitavidhan (Bengali)|last=Vol - I|first=Subodh C. Sengupta & Anjali Basu|publisher=Sahitya Sansad|year=2002|isbn=81-85626-65-0|location=Kolkata|pages=545}}</ref>'));
    assert.ok(res.newWikitext.includes('<ref name="Padmanabh S. Jaini 2018">{{Cite book|url=https://books.google.com/books?id=ZlyDot9RyGcC&q=Satish+Chandra+Vidyabhusan&pg=PA37|title=Collected Papers on Buddhist Studies|last=Padmanabh S. Jaini|year=2001|isbn=9788120817760|access-date=May 2, 2018}}</ref>'));
    assert.ok(buildFixEditSummary(res).includes('<cite>'));
    assert.ok(buildFixShortNote(res).includes('<cite>'));

    // Guard: never strip a distinct <cite> source if it is a genuinely different work in a bundled ref
    const distinctBundled = '{{Cite book|title=Alpha History|isbn=9780140449334}}; <cite class="citation book cs1" id="CITEREFOther2020">Completely Unrelated Author (2020). \'\'Omega Physics\'\'. ISBN 9780198520115.</cite>';
    const guardRes = stripRedundantCitationHtmlEcho(distinctBundled);
    assert.equal(guardRes.changed, false, 'Distinct cited book in a bundled footnote must be preserved');
});

test('useRpTemplate propagates {{rp}} to pre-existing self-closing/{{r}} calls and avoids orphaning conflicted active definitions', () => {
    // 1. Pre-existing self-closing refs (both before & after defs, including master chosenName and {{r|...}})
    const rpSelfClosingWt = [
        'पहले<ref name="GINA_2011_page3"/> और मास्टर<ref name="GINA_2011_page18" /> व पहले से<ref name="GINA2011p2" />{{rp|9}}।',
        'शार्ट<ref name="GINA_2011_page18">{{harvnb|GINA|2011|p=18}}</ref>।',
        'दूसरा<ref name="GINA_2011_page3">{{harvnb|GINA|2011|p=3}}</ref>।',
        'तीसरा<ref name="GINA2011p2">{{harvnb|GINA|2011|pp=2–5}}</ref>।',
        'बाद में<ref name="GINA2011p2" /> तथा {{r|GINA2011p2}} व {{r|GINA_2011_page3|GINA2011p2}}।'
    ].join('\n');

    const rpSelfRes = consolidateDuplicateRefsInWikitext(rpSelfClosingWt, 'url_and_sim', 0, false, { useRpTemplate: true });
    assert.equal(rpSelfRes.changed, true);
    assert.equal(rpSelfRes.mergedCount, 2);
    assert.ok(rpSelfRes.newWikitext.includes('पहले<ref name="GINA_2011_page18" />{{rp|3}}'));
    assert.ok(rpSelfRes.newWikitext.includes('मास्टर<ref name="GINA_2011_page18" />{{rp|18}}'));
    assert.ok(rpSelfRes.newWikitext.includes('पहले से<ref name="GINA_2011_page18" />{{rp|9}}'));
    assert.ok(!rpSelfRes.newWikitext.includes('{{rp|9}}{{rp|'), 'Must not duplicate existing {{rp|9}}');
    assert.ok(rpSelfRes.newWikitext.includes('<ref name="GINA_2011_page18">{{harvnb|GINA|2011}}</ref>{{rp|18}}'));
    assert.ok(rpSelfRes.newWikitext.includes('बाद में<ref name="GINA_2011_page18" />{{rp|2–5}}'));
    assert.ok(rpSelfRes.newWikitext.includes('{{r|GINA_2011_page18}}{{rp|2–5}}'));
    assert.ok(rpSelfRes.newWikitext.includes('{{r|GINA_2011_page18|GINA_2011_page18|p1=3|p2=2–5}}'));

    // 2. Conflicted ref names (like NHLBI07p213 p=213 vs p=560 in hiwiki [[दमा]]):
    // When active first definition merges in RP mode, pre-existing self-closing calls must inherit
    // chosenName + first definition's page locator instead of becoming orphaned Cite errors!
    const conflictedRpWt = [
        'मुख<ref name="NHLBI07p169">{{harvnb|NHLBI Guideline|2007|pp=169–172}}</ref>',
        'प्रथम<ref name="NHLBI07p213">{{harvnb|NHLBI Guideline|2007|p=213}}</ref>',
        'द्वितीय<ref name="NHLBI07p213">{{harvnb|NHLBI Guideline|2007|p=560}}</ref>',
        'पुनः<ref name="NHLBI07p213" /> तथा पुनः<ref name="NHLBI07p213" />।'
    ].join('\n');

    const conflictedRpRes = consolidateDuplicateRefsInWikitext(conflictedRpWt, 'url_and_sim', 0, false, { useRpTemplate: true });
    assert.equal(conflictedRpRes.mergedCount, 2);
    assert.ok(!conflictedRpRes.newWikitext.includes('NHLBI07p213'), 'Conflicted active+secondary defs merged: zero orphaned NHLBI07p213 should remain');
    assert.ok(conflictedRpRes.newWikitext.includes('प्रथम<ref name="NHLBI07p169" />{{rp|213}}'));
    assert.ok(conflictedRpRes.newWikitext.includes('द्वितीय<ref name="NHLBI07p169" />{{rp|560}}'));
    assert.ok(conflictedRpRes.newWikitext.includes('पुनः<ref name="NHLBI07p169" />{{rp|213}}'));

    // 3. Conflicted name in normal mode when firstDef merges while second def remains standalone:
    // self-closing call & follow must follow firstDef (alpha), NOT get orphaned or hijacked by second def (beta)
    const conflictedFirstMergesWt = [
        'A<ref name="dup">{{cite web|url=https://alpha.example.org/a|title=Alpha}}</ref>',
        'B<ref name="dup">{{cite web|url=https://beta.example.org/b|title=Beta}}</ref>',
        'C<ref>{{cite web|url=https://alpha.example.org/a|title=Alpha}}</ref>',
        'D<ref name="dup" /> <ref follow="dup">More Alpha</ref>'
    ].join('\n');

    const firstMergeRes = consolidateDuplicateRefsInWikitext(conflictedFirstMergesWt, 'url_and_sim', 0, false);
    assert.equal(firstMergeRes.mergedCount, 1);
    assert.ok(firstMergeRes.newWikitext.includes('<ref name="alpha_1">{{cite web|url=https://alpha.example.org/a|title=Alpha}}</ref>'));
    assert.ok(firstMergeRes.newWikitext.includes('B<ref name="dup">{{cite web|url=https://beta.example.org/b|title=Beta}}</ref>'));
    assert.ok(firstMergeRes.newWikitext.includes('D<ref name="alpha_1" /> <ref follow="alpha_1">More Alpha</ref>'));
});
