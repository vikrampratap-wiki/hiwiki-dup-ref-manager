'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootSpecialPage, runFix, runScan } = require('../harness/e2eHelpers');

describe('Tier 1 — F10: Identifiers, Primary wikipedia.org Check & Conditional Template Removal', () => {
    it('consolidates duplicate |doi= and |isbn= citations without external URLs in Fix Mode', async () => {
        const env = bootSpecialPage({
            pages: {
                'पहचानकर्ता एकीकरण': {
                    wikitext: [
                        'अ<ref>{{cite journal|title=Paper One|doi=10.1000/xyz123}}</ref>',
                        'ब<ref>{{cite journal|title=Paper One|doi=10.1000/xyz123|year=2024}}</ref>',
                        'स<ref>{{cite book|title=Book A|isbn=978-0-12-345678-9}}</ref>',
                        'द<ref>{{cite book|title=Book A|isbn=9780123456789}}</ref>',
                        '== सन्दर्भ ==',
                        '{{Reflist}}'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['पहचानकर्ता एकीकरण'], opMode: 'autosave', minSim: 0 });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            assert.equal((out.match(/10\.1000\/xyz123/g) || []).length, 1, 'Duplicate DOI refs should consolidate');
            assert.equal((out.match(/<ref name="[^"]+"\s*\/>/g) || []).length, 2, 'Both DOI and ISBN duplicates should yield self-closing tags');
        } finally {
            env.destroy();
        }
    });

    it('detects duplicate doi/pmid/isbn citations in Scan Mode (DOM Scanner parity)', async () => {
        const env = bootSpecialPage({
            pages: {
                'स्कैन पहचानकर्ता': {
                    wikitext: 'dummy',
                    parsedHtml: '<div class="mw-parser-output"><div class="mw-heading"><h2 id="सन्दर्भ">सन्दर्भ</h2></div><div class="reflist"><ol class="references">' +
                        '<li id="cite_note-1"><span class="reference-text">Book A. ISBN 978-0-12-345678-9.</span></li>' +
                        '<li id="cite_note-2"><span class="reference-text">Book A. ISBN 978-0-12-345678-9.</span></li>' +
                        '</ol></div></div>'
                }
            }
        });
        try {
            await runScan(env, { titles: ['स्कैन पहचानकर्ता'], opMode: 'scan' });
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').length, 1);
        } finally {
            env.destroy();
        }
    });

    it('excludes primary wikipedia.org refs while NOT letting secondary author wikilinks poison external citations', async () => {
        const wikitext = [
            // Primary wikipedia.org ref -> must be ignored
            'प<ref>https://en.wikipedia.org/wiki/India</ref> फ<ref>https://en.wikipedia.org/wiki/India</ref>',
            // External primary URL + secondary author wikilink -> MUST be consolidated!
            'क<ref>{{cite web|url=https://www.bbc.com/news/world-123|title=BBC Story|author=[[https://hi.wikipedia.org/wiki/लेखक लेखक]]}}</ref>',
            'ख<ref>{{cite web|url=https://www.bbc.com/news/world-123|title=BBC Story|author=[[https://hi.wikipedia.org/wiki/लेखक लेखक]]}}</ref>',
            '== सन्दर्भ ==',
            '{{Reflist}}'
        ].join('\n');

        const parsedHtml = '<div class="mw-parser-output"><div class="mw-heading"><h2 id="सन्दर्भ">सन्दर्भ</h2></div><div class="reflist"><ol class="references">' +
            '<li id="cite_note-1"><span class="reference-text"><a href="https://en.wikipedia.org/wiki/India">India</a></span></li>' +
            '<li id="cite_note-2"><span class="reference-text"><a href="https://en.wikipedia.org/wiki/India">India</a></span></li>' +
            '<li id="cite_note-3"><span class="reference-text"><a href="https://hi.wikipedia.org/wiki/लेखक">लेखक</a>. <a class="external text" href="https://www.bbc.com/news/world-123">BBC Story</a></span></li>' +
            '<li id="cite_note-4"><span class="reference-text"><a href="https://hi.wikipedia.org/wiki/लेखक">लेखक</a>. <a class="external text" href="https://www.bbc.com/news/world-123">BBC Story</a></span></li>' +
            '</ol></div></div>';

        const envFix = bootSpecialPage({ pages: { 'प्राथमिक विकि जाँच': { wikitext, parsedHtml } } });
        try {
            await runFix(envFix, { titles: ['प्राथमिक विकि जाँच'], opMode: 'autosave' });
            assert.equal(envFix.edits.length, 1);
            const out = envFix.edits[0].text;
            assert.equal((out.match(/en\.wikipedia\.org\/wiki\/India/g) || []).length, 2, 'Primary wikipedia.org refs must stay untouched');
            assert.equal((out.match(/bbc\.com\/news\/world-123/g) || []).length, 1, 'External ref with secondary wikilink must be consolidated');
        } finally {
            envFix.destroy();
        }

        const envScan = bootSpecialPage({ pages: { 'प्राथमिक विकि जाँच': { wikitext, parsedHtml } } });
        try {
            await runScan(envScan, { titles: ['प्राथमिक विकि जाँच'], opMode: 'scan' });
            const rows = envScan.$('#drm-results-tbody tr.drm-result-row');
            assert.equal(rows.length, 1);
            assert.match(rows.html(), /bbc\.com\/news\/world-123/);
            assert.equal(/en\.wikipedia\.org\/wiki\/India/.test(rows.html()), false);
        } finally {
            envScan.destroy();
        }
    });

    it('does NOT prematurely remove maintenance template when unresolved duplicates remain', async () => {
        const wikitext = [
            // Exact duplicate group (resolved even in exact_only)
            'अ<ref>https://example.com/exact</ref> ब<ref>https://example.com/exact</ref>',
            // Same URL but different titles (remains unresolved under exact_only!)
            'स<ref>{{cite web|url=https://example.com/partial|title=First}}</ref>',
            'द<ref>{{cite web|url=https://example.com/partial|title=Second Longer Title}}</ref>',
            '== सन्दर्भ ==',
            '{{Duplicated citations|date=नवम्बर 2026}}',
            '{{Reflist}}'
        ].join('\n');

        const env = bootSpecialPage({ pages: { 'अधूरा निस्तारण': { wikitext } } });
        try {
            await runFix(env, {
                titles: ['अधूरा निस्तारण'],
                opMode: 'autosave',
                matchRule: 'exact_only',
                removeTpl: true,
                removeTplIfClean: false
            });
            assert.equal(env.edits.length, 1);
            assert.ok(env.edits[0].text.includes('{{Duplicated citations'), 'Template must NOT be removed while unresolved URL duplicates remain');
        } finally {
            env.destroy();
        }
    });

    it('removes maintenance template when removeTplIfClean is checked and zero duplicates remain', async () => {
        const wikitext = [
            'अ<ref>https://example.com/unique1</ref> ब<ref>https://example.com/unique2</ref>',
            '== सन्दर्भ ==',
            '{{Duplicated citations|date=नवम्बर 2026}}',
            '{{Reflist}}'
        ].join('\n');

        const env = bootSpecialPage({ pages: { 'साफ़ लेख साँचा': { wikitext } } });
        try {
            await runFix(env, {
                titles: ['साफ़ लेख साँचा'],
                opMode: 'autosave',
                removeTpl: true,
                removeTplIfClean: true
            });
            assert.equal(env.edits.length, 1);
            assert.equal(/Duplicated citations/i.test(env.edits[0].text), false);
        } finally {
            env.destroy();
        }
    });
});
