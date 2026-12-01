'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

const {
    getCleanRefText,
    isRefFromExcerptInDoc,
    extractRefListsFromDoc,
    extractDuplicatesFromDOM
} = require('../../../src/dom/domScanner');

function makeDoc(html) {
    return new JSDOM('<!DOCTYPE html><html><body>' + html + '</body></html>').window.document;
}

test('getCleanRefText strips TemplateStyles <style>, hidden nodes, and backlinks', () => {
    const doc = makeDoc(`
        <ol class="references">
            <li id="cite_note-1">
                <span class="mw-cite-backlink"><a href="#cite_ref-1">↑</a></span>
                <span class="reference-text">
                    <style data-mw-deduplicate="TemplateStyles:r123">.mw-parser-output cite{font-style:italic}</style>
                    <span style="display: none">HIDDEN</span>
                    <span hidden>ALSO_HIDDEN</span>
                    BBC   News   Report
                </span>
            </li>
        </ol>
    `);
    const li = doc.getElementById('cite_note-1');
    assert.equal(getCleanRefText(li), 'BBC News Report');
});

test('isRefFromExcerptInDoc handles quotes/special chars in fragmentId without throwing and detects Excerpt', () => {
    const doc = makeDoc(`
        <div typeof="mw:Transclusion" about="#mwt1" data-mw='{"parts":[{"template":{"target":{"href":"./साँचा:Excerpt","wt":"Excerpt"}}}]}'>
            <sup id="cite_ref-&quot;quote&#39;_1-0"><a href="#cite_note-1">[1]</a></sup>
        </div>
        <div id="normal-wrap">
            <sup id="cite_ref-normal_1-0"><a href="#cite_note-2">[2]</a></sup>
        </div>
        <ol class="references">
            <li id="cite_note-1">
                <span class="mw-cite-backlink"><a href="#cite_ref-&quot;quote&#39;_1-0">↑</a></span>
                <span class="reference-text"><a href="https://example.com/a">A</a></span>
            </li>
            <li id="cite_note-2">
                <span class="mw-cite-backlink"><a href="#cite_ref-normal_1-0">↑</a></span>
                <span class="reference-text"><a href="https://example.com/a">A</a></span>
            </li>
        </ol>
    `);

    const li1 = doc.getElementById('cite_note-1');
    const li2 = doc.getElementById('cite_note-2');
    assert.equal(isRefFromExcerptInDoc(li1, doc), true);
    assert.equal(isRefFromExcerptInDoc(li2, doc), false);

    // Must not flag [excerpt + local] as duplicates
    const dups = extractDuplicatesFromDOM(doc, 0);
    assert.equal(dups.length, 0);
});

test('extractRefListsFromDoc avoids double-counting and nested citation <ol>s', () => {
    const doc = makeDoc(`
        <h2>टिप्पणियाँ</h2>
        <div class="reflist">
            <div class="mw-references-wrap">
                <ol class="references">
                    <li><ol><li>Nested list inside citation</li></ol></li>
                </ol>
            </div>
        </div>
        <h2>सन्दर्भ</h2>
        <ol class="references">
            <li><span class="reference-text">Ref 1</span></li>
        </ol>
    `);

    const lists = extractRefListsFromDoc(doc);
    assert.equal(lists.length, 2);
    assert.equal(lists[0].listIndex, 0);
    assert.equal(lists[1].listIndex, 1);
    assert.ok(lists[0].sectionIndex < lists[1].sectionIndex);
});

test('extractDuplicatesFromDOM scopes per list and avoids fallback ref-N ID collisions', () => {
    const doc = makeDoc(`
        <h2>टिप्पणियाँ</h2>
        <ol class="references">
            <li><span class="reference-text"><a href="https://example.com/shared">Same Article</a></span></li>
            <li><span class="reference-text"><a href="https://example.com/shared">Same Article</a></span></li>
        </ol>
        <h2>सन्दर्भ</h2>
        <ol class="references">
            <li><span class="reference-text"><a href="https://example.com/shared">Same Article</a></span></li>
            <li><span class="reference-text"><a href="https://example.com/shared">Same Article</a></span></li>
        </ol>
    `);

    const dups = extractDuplicatesFromDOM(doc, 0);
    assert.equal(dups.length, 2);
    assert.equal(dups[0].listIndex, 0);
    assert.equal(dups[1].listIndex, 1);
    assert.notEqual(dups[0].refs[0].id, dups[1].refs[0].id);
});

test('extractDuplicatesFromDOM matches DOI, PMID, and ISBN (Special:BookSources) with primary-link-only wikipedia exclusion', () => {
    const doc = makeDoc(`
        <ol class="references">
            <li id="r1">
                <span class="reference-text">
                    <a href="https://hi.wikipedia.org/wiki/Author_One">Author One</a>.
                    <a href="/wiki/DOI_(identifier)">doi</a>:<a href="https://doi.org/10.1038/Nature123">10.1038/Nature123</a>.
                </span>
            </li>
            <li id="r2">
                <span class="reference-text">
                    Author One. doi:10.1038/nature123.
                </span>
            </li>
            <li id="r3">
                <span class="reference-text">
                    Book A, <a href="/wiki/Special:BookSources/9780123456789">978-0-123456-78-9</a>
                </span>
            </li>
            <li id="r4">
                <span class="reference-text">
                    Book A, ISBN 978-0-123456-78-9
                </span>
            </li>
            <li id="r5">
                <span class="reference-text">
                    <a href="https://hi.wikipedia.org/wiki/Author_Two">Author Two</a>,
                    <a href="https://www.bbc.com/news/india-1">BBC India News</a>
                </span>
            </li>
            <li id="r6">
                <span class="reference-text">
                    <a href="https://www.bbc.com/news/india-1">BBC India News</a>
                </span>
            </li>
            <li id="r7">
                <span class="reference-text">
                    <a href="https://en.wikipedia.org/wiki/India">Wikipedia India</a>
                </span>
            </li>
            <li id="r8">
                <span class="reference-text">
                    <a href="https://en.wikipedia.org/wiki/India">Wikipedia India</a>
                </span>
            </li>
        </ol>
    `);

    const dups = extractDuplicatesFromDOM(doc, 0);
    const keys = dups.map((d) => d.key);
    assert.ok(keys.includes('doi:10.1038/nature123'));
    assert.ok(keys.includes('isbn:9780123456789'));
    assert.ok(keys.includes('bbc.com/news/india-1'));
    // Primary Wikipedia links must still be excluded
    assert.ok(!keys.some((k) => k.includes('wikipedia.org')));
});

test('extractDuplicatesFromDOM respects Devanagari pages, ignores S&P 500 false match, and enforces cluster-wide similarity', () => {
    const doc = makeDoc(`
        <ol class="references">
            <li id="p1"><span class="reference-text"><a href="https://book.example.com/1">इतिहास</a>, पृ. १२</span></li>
            <li id="p2"><span class="reference-text"><a href="https://book.example.com/1">इतिहास</a>, पृ. १५</span></li>
            <li id="sp1"><span class="reference-text"><a href="https://fin.example.com/sp">S&amp;P 500 Report</a></span></li>
            <li id="sp2"><span class="reference-text"><a href="https://fin.example.com/sp">S&amp;P 500 Report</a></span></li>
            <li id="c1"><span class="reference-text"><a href="https://news.example.com/item">Government announces new railway budget plan for 2025</a></span></li>
            <li id="c2"><span class="reference-text"><a href="https://news.example.com/item">Government announces new railway budget plan for 2025</a></span></li>
            <li id="c3"><span class="reference-text"><a href="https://news.example.com/item">Completely unrelated short note</a></span></li>
        </ol>
    `);

    const dups = extractDuplicatesFromDOM(doc, 75);
    const keys = dups.map((d) => d.key);

    // Different Devanagari pages must NOT be flagged
    assert.ok(!keys.includes('book.example.com/1'));
    // S&P 500 must NOT falsely differentiate (both identical anyway, and even with different S&P numbers wouldn't match page)
    assert.ok(keys.includes('fin.example.com/sp'));

    // Unrelated 3rd ref c3 must NOT be admitted into [c1, c2] cluster when minSim = 75
    const newsDup = dups.find((d) => d.key === 'news.example.com/item');
    assert.ok(newsDup);
    assert.deepEqual(newsDup.refs.map((r) => r.id), ['c1', 'c2']);
    assert.ok(newsDup.minSim >= 75);
});

test('Tier 5: extractDuplicatesFromDOM matches Hindi BookSources aliases (raw and percent-encoded) without literal ISBN text', () => {
    const doc = makeDoc(`
        <ol class="references">
            <li id="hb1"><span class="reference-text"><a href="/wiki/विशेष:पुस्तक_स्रोत/978-81-123-4567-8">पुस्तक एक</a></span></li>
            <li id="hb2"><span class="reference-text"><a href="/wiki/%E0%A4%B5%E0%A4%BF%E0%A4%B6%E0%A5%87%E0%A4%B7:%E0%A4%AA%E0%A5%81%E0%A4%B8%E0%A5%8D%E0%A4%A4%E0%A4%95_%E0%A4%B8%E0%A5%8D%E0%A4%B0%E0%A5%8B%E0%A4%A4/978-81-123-4567-8">पुस्तक दो</a></span></li>
            <li id="hb3"><span class="reference-text"><a href="/wiki/पुस्तक स्रोत/978-81-123-4567-8">पुस्तक तीन</a></span></li>
        </ol>
    `);

    const dups = extractDuplicatesFromDOM(doc, 0);
    assert.equal(dups.length, 1);
    assert.equal(dups[0].key, 'isbn:9788112345678');
    assert.equal(dups[0].refs.length, 3);
});

test('Tier 5: extractDuplicatesFromDOM matches lowercase special:booksources/ links without literal ISBN text', () => {
    const doc = makeDoc(`
        <ol class="references">
            <li id="lc1"><span class="reference-text"><a href="/wiki/special:booksources/978-81-123-4567-8">लिंक एक</a></span></li>
            <li id="lc2"><span class="reference-text"><a href="/wiki/Special:BookSources/978-81-123-4567-8">लिंक दो</a></span></li>
        </ol>
    `);

    const dups = extractDuplicatesFromDOM(doc, 0);
    assert.equal(dups.length, 1);
    assert.equal(dups[0].key, 'isbn:9788112345678');
    assert.equal(dups[0].refs.length, 2);
});

test('Tier 5: extractDuplicatesFromDOM is immune to pipes inside <a> link text and between inline spans', () => {
    const diffPagesDoc = makeDoc(`
        <ol class="references">
            <li id="d1"><span class="reference-text"><a href="https://portal.example.org/item">News | BBC</a> <cite><a href="https://example.com/story">Story</a>, pp. 10</cite></span></li>
            <li id="d2"><span class="reference-text"><a href="https://portal.example.org/item">News | BBC</a> <cite><a href="https://example.com/story">Story</a>, pp. 20</cite></span></li>
        </ol>
    `);
    assert.equal(extractDuplicatesFromDOM(diffPagesDoc, 0).length, 0);

    const spanPipeDoc = makeDoc(`
        <ol class="references">
            <li id="m1"><span class="reference-text"><span lang="en">Note</span> | <cite><a href="https://outer.example/b">Title</a> "Quote <a href="https://inner.example/a">Inner</a>", p. 5</cite></span></li>
            <li id="m2"><span class="reference-text"><span lang="en">Note</span> | <cite><a href="https://outer.example/b">Title</a> "Quote <a href="https://inner.example/a">Inner</a>", p. 5</cite></span></li>
        </ol>
    `);
    const dups = extractDuplicatesFromDOM(spanPipeDoc, 0);
    assert.equal(dups.length, 1);
    assert.equal(dups[0].key, 'outer.example/b');
    assert.deepEqual(dups[0].refs.map((r) => r.id), ['m1', 'm2']);
});

test('Proactive v6.1: DOM scanner partitions by Hindi ranges (47 से 49 पृष्ठ तक / 49 से 52 / 54 से 74 पृष्ठ तक), पृ॰, and isolates mixed duplicates cleanly', () => {
    const doc = makeDoc(`
        <ol class="references">
            <li id="np"><span class="reference-text"><a href="https://book.example.org/x">पुस्तक</a></span></li>
            <li id="r1"><span class="reference-text"><a href="https://book.example.org/x">पुस्तक</a>, 47 से 49 पृष्ठ तक</span></li>
            <li id="r2"><span class="reference-text"><a href="https://book.example.org/x">पुस्तक</a>, 49 से 52</span></li>
            <li id="r3"><span class="reference-text"><a href="https://book.example.org/x">पुस्तक</a>, 54 से 74 पृष्ठ तक</span></li>
            <li id="cs1"><span class="reference-text"><a href="https://book.example.org/y">ग्रंथ</a>, पृ॰ १२</span></li>
            <li id="cs2"><span class="reference-text"><a href="https://book.example.org/y">ग्रंथ</a>, पृ॰ १५</span></li>
            <li id="g1"><span class="reference-text"><a href="https://book.example.org/z">इतिहास</a>, पृष्ठ 47 से 49</span></li>
            <li id="g2"><span class="reference-text"><a href="https://book.example.org/z">इतिहास</a>, 47 से 49 पृष्ठ तक</span></li>
            <li id="g3"><span class="reference-text"><a href="https://book.example.org/z">इतिहास</a>, 54 से 74 पृष्ठ तक</span></li>
            <li id="g4"><span class="reference-text"><a href="https://book.example.org/z">इतिहास</a>, 54 से 74 पृष्ठ तक</span></li>
        </ol>
    `);

    const dups = extractDuplicatesFromDOM(doc, 0);
    // book.example.org/x and book.example.org/y must have 0 duplicates
    assert.equal(dups.some((d) => d.key === 'book.example.org/x'), false);
    assert.equal(dups.some((d) => d.key === 'book.example.org/y'), false);

    // book.example.org/z must produce TWO separate duplicate clusters: [g1, g2] (47-49) and [g3, g4] (54-74)
    const zDups = dups.filter((d) => d.key === 'book.example.org/z');
    assert.equal(zDups.length, 2);
    assert.deepEqual(zDups[0].refs.map((r) => r.id), ['g1', 'g2']);
    assert.deepEqual(zDups[1].refs.map((r) => r.id), ['g3', 'g4']);
});

test('extractDuplicatesFromDOM matches double-wrapped Wayback CS1 ref against live ref with paraphrased title while isolating archive-only snapshots', () => {
    const doc = makeDoc(`
        <ol class="references">
            <li id="who1">
                <span class="reference-text">
                    <cite class="citation web cs1"><a rel="nofollow" class="external text" href="https://web.archive.org/web/20150510062432/http://web.archive.org/web/20110629035454/http://www.who.int/mediacentre/factsheets/fs307/en">"World Health Organization Fact Sheet Fact sheet No 307: Asthma"</a>. 2011. <a href="/wiki/%E0%A4%B8%E0%A4%BE%E0%A4%81%E0%A4%9A%E0%A4%BE:Cite_web">cite web</a></cite>
                </span>
            </li>
            <li id="who2">
                <span class="reference-text">
                    <cite class="citation web cs1">World Health Organization. <a rel="nofollow" class="external text" href="http://www.who.int/mediacentre/factsheets/fs307/en/">"WHO: Asthma"</a>.</cite>
                </span>
            </li>
            <li id="arch1">
                <span class="reference-text">Snapshot A: <a href="https://web.archive.org/web/20200101000000/https://dead.example.org/item">Archived copy</a></span>
            </li>
            <li id="arch2">
                <span class="reference-text">Snapshot B: <a href="https://web.archive.org/web/20210101000000/https://dead.example.org/item">Archived copy</a></span>
            </li>
        </ol>
    `);

    const dups = extractDuplicatesFromDOM(doc, 0);
    assert.equal(dups.length, 1);
    assert.equal(dups[0].key, 'who.int/mediacentre/factsheets/fs307/en');
    assert.deepEqual(dups[0].refs.map((r) => r.id), ['who1', 'who2']);
});

