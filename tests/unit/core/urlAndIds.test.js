'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
    isWikipediaUrl,
    normalizeExternalUrl,
    unwrapWaybackArchiveUrl,
    normalizeUrlKey,
    isGenericRootUrl,
    isIgnoredUrl,
    extractIdentifiersFromText,
    extractPrimaryTargetFromWikitext
} = require('../../../src/core/urlAndIds');

test('isWikipediaUrl matches only wikipedia.org hostnames and ignores non-WP Wikimedia or query strings', () => {
    assert.equal(isWikipediaUrl('https://hi.wikipedia.org/wiki/भारत'), true);
    assert.equal(isWikipediaUrl('//en.wikipedia.org/wiki/India'), true);
    assert.equal(isWikipediaUrl('https://commons.wikimedia.org/wiki/File:Test.jpg'), false);
    assert.equal(isWikipediaUrl('https://www.wikidata.org/wiki/Q1'), false);
    assert.equal(isWikipediaUrl('https://example.com/?ref=en.wikipedia.org'), false);
});

test('normalizeExternalUrl and normalizeUrlKey preserve balanced parentheses and survive malformed percent encoding', () => {
    const balanced = normalizeExternalUrl('https://example.org/wiki/Foo_(bar).');
    assert.equal(balanced, 'https://example.org/wiki/Foo_(bar)');

    const wrapped = normalizeExternalUrl('(https://example.org/wiki/Foo_(bar))');
    // Outer leading '(' is not stripped by normalizeExternalUrl if passed raw without whitespace? Wait: rawHref starts with '(' -> not http
    assert.equal(wrapped, '');
    assert.equal(normalizeExternalUrl('https://example.org/wiki/Foo_(bar))'), 'https://example.org/wiki/Foo_(bar)');

    assert.equal(normalizeUrlKey('https://www.Example.com/news/1/'), 'example.com/news/1');
    assert.equal(normalizeUrlKey('http://example.com/news/1'), 'example.com/news/1');
    assert.equal(normalizeUrlKey('//example.com/a%ZZb/'), 'example.com/a%ZZb');
});

test('isGenericRootUrl returns false for empty URL and true only for root home paths', () => {
    assert.equal(isGenericRootUrl(''), false);
    assert.equal(isGenericRootUrl('https://example.com'), true);
    assert.equal(isGenericRootUrl('https://example.com/'), true);
    assert.equal(isGenericRootUrl('https://example.com/index.php'), true);
    assert.equal(isGenericRootUrl('https://example.com/?p=1'), false);
    assert.equal(isGenericRootUrl('https://example.com/article'), false);
});

test('isIgnoredUrl checks parsed hostname instead of full-URL substring', () => {
    assert.equal(isIgnoredUrl('https://web.archive.org/web/2020/https://bbc.com'), true);
    assert.equal(isIgnoredUrl('https://archive.is/abc'), true);
    assert.equal(isIgnoredUrl('https://books.google.co.in/books?id=123'), true);
    assert.equal(isIgnoredUrl('https://example.com/archive.is-dead'), false);
    assert.equal(isIgnoredUrl('https://example.com/archive.org-analysis'), false);
    assert.equal(isIgnoredUrl('https://bbc.com/news/1', 'पुरालेखित'), true);
});

test('extractIdentifiersFromText normalizes doi, pmid, pmc, jstor, bibcode, arxiv, isbn', () => {
    const ids = extractIdentifiersFromText(
        '{{cite journal|doi=10.1000/XYZ123|pmid=12345678|pmc=PMC7654321|jstor=123456|bibcode=2020ApJ...900..123A|arxiv=arXiv:2101.00001|isbn=978-0-306-40615-7}}'
    );
    assert.deepEqual(
        ids.map((x) => x.key),
        [
            'doi:10.1000/xyz123',
            'pmid:12345678',
            'pmc:7654321',
            'jstor:123456',
            'bibcode:2020apj...900..123a',
            'arxiv:2101.00001',
            'isbn:9780306406157'
        ]
    );

    const plainIds = extractIdentifiersFromText('See https://doi.org/10.1038/nphys1170 and ISBN 0-8044-2957-x');
    assert.deepEqual(
        plainIds.map((x) => x.key),
        ['doi:10.1038/nphys1170', 'isbn:080442957X']
    );
});

test('extractPrimaryTargetFromWikitext scopes wikipedia.org check strictly to primary target', () => {
    // Valid external URL with secondary author-link to Wikipedia must NOT be skipped
    const validWithAuthorWp = extractPrimaryTargetFromWikitext(
        '{{cite news|title=Test|author=[[John Doe]]|author-link=https://en.wikipedia.org/wiki/John_Doe|url=https://bbc.com/news/1}}'
    );
    assert.equal(validWithAuthorWp.kind, 'url');
    assert.equal(validWithAuthorWp.key, 'bbc.com/news/1');
    assert.equal(validWithAuthorWp.isWikipediaPrimary, false);

    // Primary |url= pointing to Wikipedia MUST be skipped even if |via= has external URL
    const wpPrimary = extractPrimaryTargetFromWikitext(
        '{{cite web|url=https://en.wikipedia.org/wiki/India|via=https://example.com/mirror}}'
    );
    assert.equal(wpPrimary.kind, 'none');
    assert.equal(wpPrimary.isWikipediaPrimary, true);

    // Identifier-only citation
    const idTarget = extractPrimaryTargetFromWikitext('{{cite journal|title=Paper|doi=10.1000/ABC}}');
    assert.equal(idTarget.kind, 'id');
    assert.equal(idTarget.key, 'doi:10.1000/abc');
    assert.equal(idTarget.isWikipediaPrimary, false);

    // |url= archive should NOT fall back to |via=
    const archivePrimary = extractPrimaryTargetFromWikitext(
        '{{cite web|url=https://web.archive.org/web/2020/https://bbc.com|via=https://example.com/other}}'
    );
    assert.equal(archivePrimary.kind, 'none');
});

test('Tier 5: extractPrimaryTargetFromWikitext handles nested templates, parenthesized URLs, {{URL|...}}, and Hindi BookSources', () => {
    const nested = extractPrimaryTargetFromWikitext(
        '{{cite web|quote={{cite web|url=https://inner-quoted.example.com/a}}|url=https://outer-real.example.com/b}}'
    );
    assert.equal(nested.kind, 'url');
    assert.equal(nested.key, 'outer-real.example.com/b');

    const paren = extractPrimaryTargetFromWikitext('Annual Report (https://example.org/report-2025)');
    assert.equal(paren.kind, 'url');
    assert.equal(paren.key, 'example.org/report-2025');

    const urlTpl = extractPrimaryTargetFromWikitext('{{cite web|title=Example|website={{URL|https://example.com/page}}}}');
    assert.equal(urlTpl.kind, 'url');
    assert.equal(urlTpl.key, 'example.com/page');

    const hiBookSources = extractPrimaryTargetFromWikitext('[[विशेष:पुस्तक_स्रोत/978-81-123-4567-8|पुस्तक]]');
    assert.equal(hiBookSources.kind, 'id');
    assert.equal(hiBookSources.key, 'isbn:9788112345678');

    const hiBookSourcesSpace = extractPrimaryTargetFromWikitext('[[पुस्तक स्रोत/978-81-123-4567-8|लिंक]]');
    assert.equal(hiBookSourcesSpace.kind, 'id');
    assert.equal(hiBookSourcesSpace.key, 'isbn:9788112345678');
});

test('Tier 5: extractPrimaryTargetFromWikitext ignores depth-0 pipes before templates and preserves bare leading url=', () => {
    const extLinkPipe = extractPrimaryTargetFromWikitext(
        '[https://portal.example.org/item News | Archive] {{cite web|url=https://example.com/story|pages=10}}'
    );
    assert.equal(extLinkPipe.kind, 'url');
    assert.equal(extLinkPipe.key, 'example.com/story');

    const betweenTplPipe = extractPrimaryTargetFromWikitext(
        '{{lang|en|Note}} | {{cite web|quote={{cite web|url=https://inner.example/a}}|url=https://outer.example/b|pages=5}}'
    );
    assert.equal(betweenTplPipe.kind, 'url');
    assert.equal(betweenTplPipe.key, 'outer.example/b');

    const twoCitePipe = extractPrimaryTargetFromWikitext(
        '{{cite web|url=https://first.example/1}} | {{cite web|url=https://second.example/2|pages=10}}'
    );
    assert.equal(twoCitePipe.kind, 'url');
    assert.equal(twoCitePipe.key, 'first.example/1');

    const bareUrl = extractPrimaryTargetFromWikitext('url=https://example.com/bare');
    assert.equal(bareUrl.kind, 'url');
    assert.equal(bareUrl.key, 'example.com/bare');

    const bareUrlWithPipe = extractPrimaryTargetFromWikitext('url=https://example.com/a | title=Foo');
    assert.equal(bareUrlWithPipe.kind, 'url');
    assert.equal(bareUrlWithPipe.key, 'example.com/a');
});

test('Proactive v6.1: {{Webarchive|url=...}} does not block primary bracketed external URL and home paths expand', () => {
    const withWebarchive = extractPrimaryTargetFromWikitext(
        '[https://example.com/news/42 मुख्य समाचार] {{Webarchive|url=https://web.archive.org/web/20210101000000/https://example.com/news/42|date=2021}}'
    );
    assert.equal(withWebarchive.kind, 'url');
    assert.equal(withWebarchive.key, 'example.com/news/42');

    assert.equal(isGenericRootUrl('https://example.gov.in/default.aspx'), true);
    assert.equal(isGenericRootUrl('https://example.gov.in/index.aspx'), true);
});

test('unwrapWaybackArchiveUrl iteratively unwraps nested Wayback archive wrappers', () => {
    assert.equal(
        unwrapWaybackArchiveUrl('https://web.archive.org/web/20150510062432/http://web.archive.org/web/20110629035454/http://www.who.int/mediacentre/factsheets/fs307/en'),
        'http://www.who.int/mediacentre/factsheets/fs307/en'
    );
    assert.equal(
        unwrapWaybackArchiveUrl('https://web.archive.org/web/20200101id_/https://example.org/story?a=1'),
        'https://example.org/story?a=1'
    );
    assert.equal(unwrapWaybackArchiveUrl('https://example.org/story'), '');
    assert.equal(unwrapWaybackArchiveUrl('https://web.archive.org/save/https://example.org'), '');
});
