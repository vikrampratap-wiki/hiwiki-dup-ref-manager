'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
    bootSpecialPage,
    bootArticlePage,
    runScan,
    runFix,
    assertAllApiCallsHaveUserAgent
} = require('../harness/e2eHelpers');

describe('Tier 5 — UI, DOM, Cache & On-Page Adversarial Regressions (Bundled dist/DupRefFixer.js)', () => {
    it('handles 4 colliding-ID reflists, nested <ol>s, TemplateStyles, shared .reflist with 2 ol.references, and prose <ol>', () => {
        const html = `
            <div class="mw-parser-output">
                <div class="mw-heading mw-heading2"><h2 id="टिप्पणियाँ">टिप्पणियाँ</h2><span class="mw-editsection">edit</span></div>
                <div class="mw-references-wrap">
                    <ol class="references">
                        <li id="cite_note-1">
                            <span class="mw-cite-backlink"><a href="#cite_ref-1">↑</a></span>
                            <span class="reference-text">
                                <style data-mw-deduplicate="TemplateStyles:r999">.mw-parser-output .cs1{color:red}</style>
                                <span style="display: none">HIDDEN_TEXT</span>
                                <a href="https://sec0.example.org/a">Note Alpha</a>
                                <ol>
                                    <li><a href="https://nested.example.org/x">Nested plain ol 1</a></li>
                                    <li><a href="https://nested.example.org/x">Nested plain ol 2</a></li>
                                </ol>
                                <ol class="references">
                                    <li><a href="https://nested-ref.example.org/y">Nested ol.references 1</a></li>
                                    <li><a href="https://nested-ref.example.org/y">Nested ol.references 2</a></li>
                                </ol>
                            </span>
                        </li>
                        <li id="cite_note-2">
                            <span class="mw-cite-backlink"><a href="#cite_ref-2">↑</a></span>
                            <span class="reference-text"><a href="https://sec0.example.org/a">Note Alpha</a></span>
                        </li>
                    </ol>
                </div>

                <h2><span class="mw-headline" id="सन्दर्भ">सन्दर्भ</span></h2>
                <ol class="prose-list"><li>सामान्य गद्य सूची</li></ol>
                <div class="reflist">
                    <ol class="references">
                        <li id="cite_note-1"><span class="reference-text"><a href="https://sec1a.example.org/b1">Shared Ref A</a></span></li>
                        <li id="cite_note-2"><span class="reference-text"><a href="https://sec1a.example.org/b1">Shared Ref A</a></span></li>
                    </ol>
                    <ol class="references">
                        <li id="cite_note-1"><span class="reference-text"><a href="https://sec1b.example.org/b2">Shared Ref B</a></span></li>
                        <li id="cite_note-2"><span class="reference-text"><a href="https://sec1b.example.org/b2">Shared Ref B</a></span></li>
                    </ol>
                </div>

                <div class="mw-heading mw-heading3"><h3 id="विस्तृत_सन्दर्भ">विस्तृत सन्दर्भ</h3></div>
                <ol class="references">
                    <li id="cite_note-1"><span class="reference-text"><a href="https://sec2.example.org/c">Bare OL Ref C</a></span></li>
                    <li id="cite_note-2"><span class="reference-text"><a href="https://sec2.example.org/c">Bare OL Ref C</a></span></li>
                </ol>
            </div>
        `;
        const env = bootArticlePage({ title: 'जटिल_अनुभाग_5', parsedHtml: html });
        try {
            const tables = env.document.querySelectorAll('.duplicate-references-table');
            assert.equal(tables.length, 4, 'Must inject 4 independent tables across mw-references-wrap, shared .reflist (2 ols), and bare ol');
            const joined = Array.from(tables).map((t) => t.textContent).join('\n');
            assert.match(tables[0].textContent, /sec0\.example\.org\/a/);
            assert.match(tables[1].textContent, /sec1a\.example\.org\/b1/);
            assert.match(tables[2].textContent, /sec1b\.example\.org\/b2/);
            assert.match(tables[3].textContent, /sec2\.example\.org\/c/);
            assert.equal(joined.includes('nested.example.org'), false);
            assert.equal(joined.includes('nested-ref.example.org'), false);
        } finally {
            env.destroy();
        }
    });

    it('excludes Excerpt fragment IDs with quotes, brackets, percent-encoding, and about-group quotes', () => {
        const excerptHtml = `
            <div class="mw-parser-output">
                <div typeof="mw:Transclusion" about='#mwt"1' data-mw='{"parts":[{"template":{"target":{"href":"./साँचा:Excerpt","wt":"Excerpt"}}}]}'></div>
                <p about='#mwt"1'>
                    <sup id='cite_ref-"quote[1]"_1-0'><a href="#cite_note-1">[1]</a></sup>
                    <sup id="cite_ref-'single[2]'_2-0"><a href="#cite_note-2">[2]</a></sup>
                </p>
                <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>
                <div class="reflist"><ol class="references">
                    <li id="cite_note-1">
                        <span class="mw-cite-backlink"><a href='#cite_ref-%22quote%5B1%5D%22_1-0'>↑</a></span>
                        <span class="reference-text"><a href="https://exc1.example.org/p">Exc1</a></span>
                    </li>
                    <li id="cite_note-2">
                        <span class="mw-cite-backlink"><a href="#cite_ref-'single[2]'_2-0">↑</a></span>
                        <span class="reference-text"><a href="https://exc2.example.org/p">Exc2</a></span>
                    </li>
                    <li id="cite_note-3">
                        <span class="mw-cite-backlink"><a href="#cite_ref-local_3-0">↑</a></span>
                        <span class="reference-text"><a href="https://exc1.example.org/p">Exc1</a></span>
                    </li>
                    <li id="cite_note-4">
                        <span class="mw-cite-backlink"><a href="#cite_ref-local_4-0">↑</a></span>
                        <span class="reference-text"><a href="https://exc2.example.org/p">Exc2</a></span>
                    </li>
                </ol></div>
            </div>
        `;
        const env = bootArticlePage({ title: 'Excerpt_Quotes_E2E', parsedHtml: excerptHtml });
        try {
            assert.equal(env.document.querySelector('.duplicate-references-table'), null);
        } finally {
            env.destroy();
        }
    });

    it('matches Hindi BookSources alias (विशेष:पुस्तक_स्रोत/...) in both on-page DOM and Fix Mode wikitext without literal "ISBN" text', async () => {
        const parsedHtml = `
            <div class="mw-parser-output">
                <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>
                <div class="reflist"><ol class="references">
                    <li id="hb1"><span class="reference-text"><a href="/wiki/विशेष:पुस्तक_स्रोत/978-81-123-4567-8">लिंक एक</a></span></li>
                    <li id="hb2"><span class="reference-text"><a href="/wiki/%E0%A4%B5%E0%A4%BF%E0%A4%B6%E0%A5%87%E0%A4%B7:%E0%A4%AA%E0%A5%81%E0%A4%B8%E0%A5%8D%E0%A4%A4%E0%A4%95_%E0%A4%B8%E0%A5%8D%E0%A4%B0%E0%A5%8B%E0%A4%A4/978-81-123-4567-8">लिंक दो</a></span></li>
                </ol></div>
            </div>
        `;
        const artEnv = bootArticlePage({ title: 'पुस्तक_स्रोत_लेख', parsedHtml });
        try {
            const tbl = artEnv.document.querySelector('.duplicate-references-table');
            assert.ok(tbl, 'On-page checker must detect Hindi BookSources alias duplicates');
            assert.match(tbl.textContent, /isbn:9788112345678/);
        } finally {
            artEnv.destroy();
        }

        const wikitext = [
            'अ<ref>पुस्तक [[विशेष:पुस्तक_स्रोत/978-81-123-4567-8|लिंक एक]]</ref>',
            'ब<ref>पुस्तक [[पुस्तक स्रोत/978-81-123-4567-8|लिंक दो]]</ref>',
            '== सन्दर्भ ==',
            '{{Reflist}}'
        ].join('\n');
        const fixEnv = bootSpecialPage({
            pages: { 'पुस्तक स्रोत लेख': { wikitext } }
        });
        try {
            await runFix(fixEnv, { titles: ['पुस्तक स्रोत लेख'], opMode: 'autosave', matchRule: 'url_and_sim', minSim: 0 });
            assert.equal(fixEnv.edits.length, 1);
            assert.match(fixEnv.edits[0].text, /name="isbn_1"/);
            assertAllApiCallsHaveUserAgent(fixEnv);
        } finally {
            fixEnv.destroy();
        }
    });

    it('matches lowercase special:booksources/ links in DOM without literal "ISBN" text and maintains Wikitext parity', async () => {
        const parsedHtml = `
            <div class="mw-parser-output">
                <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>
                <div class="reflist"><ol class="references">
                    <li id="lc1"><span class="reference-text"><a href="/wiki/special:booksources/978-81-123-4567-8">लिंक एक</a></span></li>
                    <li id="lc2"><span class="reference-text"><a href="/wiki/Special:BookSources/978-81-123-4567-8">लिंक दो</a></span></li>
                </ol></div>
            </div>
        `;
        const artEnv = bootArticlePage({ title: 'लोअरकेस_पुस्तक_स्रोत', parsedHtml });
        try {
            const tbl = artEnv.document.querySelector('.duplicate-references-table');
            assert.ok(tbl, 'On-page checker must detect lowercase special:booksources/ duplicates');
            assert.match(tbl.textContent, /isbn:9788112345678/);
        } finally {
            artEnv.destroy();
        }

        const wikitext = [
            'अ<ref>पुस्तक [[special:booksources/978-81-123-4567-8|लिंक एक]]</ref>',
            'ब<ref>पुस्तक [[Special:BookSources/978-81-123-4567-8|लिंक दो]]</ref>',
            '== सन्दर्भ ==',
            '{{Reflist}}'
        ].join('\n');
        const fixEnv = bootSpecialPage({
            pages: { 'लोअरकेस पुस्तक स्रोत': { wikitext } }
        });
        try {
            await runFix(fixEnv, { titles: ['लोअरकेस पुस्तक स्रोत'], opMode: 'autosave', matchRule: 'url_and_sim', minSim: 0 });
            assert.equal(fixEnv.edits.length, 1);
            assert.match(fixEnv.edits[0].text, /name="isbn_1"/);
            assertAllApiCallsHaveUserAgent(fixEnv);
        } finally {
            fixEnv.destroy();
        }
    });

    it('handles #drm-min-sim 0%->90%->0% cache invalidation, underscore title cache hit, and #drm-clear-done-rows-btn purging both stores', async () => {
        const htmlPartialSim = `
            <div class="mw-parser-output">
                <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>
                <div class="reflist"><ol class="references">
                    <li id="r1"><span class="reference-text"><a href="https://example.org/item">Short Ref</a></span></li>
                    <li id="r2"><span class="reference-text"><a href="https://example.org/item">Very Much Longer Detailed Newspaper Citation From 2026 With Extra Authors</a></span></li>
                </ol></div>
            </div>
        `;
        let parseCalls = 0;
        const env = bootSpecialPage({
            pages: {
                'कैश परीक्षण': { wikitext: 'अ<ref>https://example.org/item</ref> ब<ref>https://example.org/item</ref>\n== सन्दर्भ ==\n{{Reflist}}', parsedHtml: htmlPartialSim },
                'दूसरा पृष्ठ': { wikitext: 'क<ref>https://example.org/2</ref> ख<ref>https://example.org/2</ref>\n== सन्दर्भ ==\n{{Reflist}}', parsedHtml: htmlPartialSim },
                'तीसरा पृष्ठ': { wikitext: 'ग<ref>https://example.org/3</ref> घ<ref>https://example.org/3</ref>\n== सन्दर्भ ==\n{{Reflist}}', parsedHtml: htmlPartialSim }
            },
            apiFault: (_m, p) => {
                if (p.action === 'parse' && p.page.replace(/_/g, ' ') === 'कैश परीक्षण') parseCalls++;
                return null;
            }
        });
        try {
            // Scan with underscore title at 0% -> parseCalls = 1
            await runScan(env, { titles: ['कैश_परीक्षण'], minSim: 0, keepOnlyDups: false });
            assert.equal(parseCalls, 1);
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').length, 1);

            // Re-scan with underscore title at 0% -> cache hit (parseCalls stays 1!) and still exactly 1 row (canonical data-title)
            await runScan(env, { titles: ['कैश_परीक्षण'], minSim: 0, keepOnlyDups: false });
            assert.equal(parseCalls, 1);
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').length, 1);
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').attr('data-title'), 'कैश परीक्षण');

            // Change to 90% -> invalidates cache -> parseCalls = 2, 0 rows
            env.$('#drm-results-tbody').empty();
            await runScan(env, { titles: ['कैश_परीक्षण'], minSim: 90, keepOnlyDups: false });
            assert.equal(parseCalls, 2);
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').length, 0);

            // Change back to 0% -> parseCalls = 3, row restored
            await runScan(env, { titles: ['कैश_परीक्षण', 'दूसरा पृष्ठ'], minSim: 0, keepOnlyDups: false });
            assert.equal(parseCalls, 3);
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').length, 2);

            // Tag first row (canonical 'कैश परीक्षण'), check underscore Box 2A removal, then clear done rows
            env.$('#drm-results-tbody tr.drm-result-row[data-title="कैश परीक्षण"] .drm-single-tag-btn').trigger('click');
            await env.waitFor(() => env.$('#drm-results-tbody tr.drm-result-row[data-title="कैश परीक्षण"]').attr('data-done') === '1');
            const boxAAfterTag = env.$('#drm-input-a').val().split('\n').map((s) => s.trim()).filter(Boolean);
            assert.equal(boxAAfterTag.includes('कैश_परीक्षण'), false);
            assert.equal(boxAAfterTag.includes('दूसरा पृष्ठ'), true);
            env.$('#drm-clear-done-rows-btn').trigger('click');

            // Copy report must only include 'दूसरा पृष्ठ'
            env.$('#drm-copy-report-btn').trigger('click');
            await env.flush();
            assert.equal(env.clipboardWrites[0].includes('[[कैश परीक्षण]]'), false);
            assert.equal(env.clipboardWrites[0].includes('[[दूसरा पृष्ठ]]'), true);

            // Re-scanning 'कैश_परीक्षण' must hit parse again (parseCalls = 4)
            await runScan(env, { titles: ['कैश_परीक्षण'], minSim: 0, keepOnlyDups: false });
            assert.equal(parseCalls, 4);

            // Fix mode review with underscore title: single-save removes underscore title from Box 2A + clearDoneRows removes saved row & diff row
            await runFix(env, { titles: ['दूसरा_पृष्ठ', 'तीसरा पृष्ठ'], opMode: 'review' });
            env.$('#drm-results-tbody tr.drm-result-row[data-title="दूसरा पृष्ठ"] .drm-diff-preview-btn').trigger('click');
            await env.waitFor(() => env.$('#drm-results-tbody tr.drm-diff-row').length === 1);
            env.$('#drm-results-tbody tr.drm-result-row[data-title="दूसरा पृष्ठ"] .drm-single-save-btn').trigger('click');
            await env.waitFor(() => env.$('#drm-results-tbody tr.drm-result-row[data-title="दूसरा पृष्ठ"]').attr('data-done') === '1');
            const boxAAfterFixSave = env.$('#drm-input-a').val().split('\n').map((s) => s.trim()).filter(Boolean);
            assert.equal(boxAAfterFixSave.includes('दूसरा_पृष्ठ'), false);
            assert.equal(boxAAfterFixSave.includes('तीसरा पृष्ठ'), true);
            env.$('#drm-clear-done-rows-btn').trigger('click');
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row[data-title="दूसरा पृष्ठ"]').length, 0);
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row[data-title="तीसरा पृष्ठ"]').length, 1);
            assert.equal(env.$('#drm-results-tbody tr.drm-diff-row').length, 0);
        } finally {
            env.destroy();
        }
    });

    it('preserves all untested Box 2A candidates when Stop is clicked mid-Stage 2 of exact_parallel prefilter', async () => {
        const s2Pages = {};
        const s2Titles = [];
        for (let i = 1; i <= 15; i++) {
            const t = `S2_${String(i).padStart(2, '0')}`;
            s2Titles.push(t);
            s2Pages[t] = {
                wikitext: 'अ<ref>{{cite journal|doi=10.1000/' + i + '|title=One}}</ref> ब<ref>https://other.org/' + i + '</ref>',
                parsedHtml: '<div class="mw-parser-output"><div class="mw-heading"><h2 id="सन्दर्भ">सन्दर्भ</h2></div><div class="reflist"><ol class="references">' +
                    `<li id="r1"><span class="reference-text">doi:10.1000/${i}</span></li>` +
                    `<li id="r2"><span class="reference-text"><a href="https://other.org/${i}">Other</a></span></li>` +
                    '</ol></div></div>'
            };
        }

        let completedParseCount = 0;
        let stopTriggered = false;
        const env = bootSpecialPage({ pages: s2Pages, apiDelayMs: 25 });
        const OrigApi = env.mw.Api;
        env.mw.Api = function (opts) {
            const inner = new OrigApi(opts);
            const origGet = inner.get.bind(inner);
            inner.get = function (params, ajaxOpts) {
                const p = origGet(params, ajaxOpts);
                if (params && params.action === 'parse') {
                    return p.then((res) => {
                        completedParseCount++;
                        if (completedParseCount === 2 && !stopTriggered) {
                            stopTriggered = true;
                            setTimeout(() => env.$('#drm-stop-btn').trigger('click'), 0);
                        }
                        return res;
                    });
                }
                return p;
            };
            return inner;
        };

        try {
            env.$('#drm-input-a').val(s2Titles.join('\n')).trigger('input');
            env.$('#drm-filter-type').val('exact_parallel').trigger('change');
            env.$('#drm-prefilter-btn').trigger('click');
            await env.waitFor(() => !env.$('#drm-prefilter-btn').prop('disabled'));
            await env.flush();

            assert.equal(stopTriggered, true);
            const rem2 = env.$('#drm-input-a').val().split('\n').filter(Boolean);
            const box2B = env.$('#drm-input-b').val().split('\n').filter(Boolean);
            assert.ok(box2B.length >= 1 && box2B.length < 15);
            assert.equal(rem2.length + box2B.length, 15);
        } finally {
            env.destroy();
        }
    });

    it('Proactive v6.1: wikitext_fast prefilter, Scan mode, and on-page checker treat 47 से 49 पृष्ठ तक / 49 से 52 / 54 से 74 पृष्ठ तक and पृ॰ as non-duplicate', async () => {
        const wikitext = [
            'क<ref>[https://book.example.org/hi ग्रंथ], 47 से 49 पृष्ठ तक</ref>',
            'ख<ref>[https://book.example.org/hi ग्रंथ], 49 से 52</ref>',
            'ग<ref>[https://book.example.org/hi ग्रंथ], 54 से 74 पृष्ठ तक</ref>',
            '== सन्दर्भ ==',
            '{{Reflist}}'
        ].join('\n');
        const parsedHtml = `
            <div class="mw-parser-output">
                <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>
                <div class="reflist"><ol class="references">
                    <li id="r0"><span class="reference-text"><a href="https://book.example.org/hi">ग्रंथ</a></span></li>
                    <li id="r1"><span class="reference-text"><a href="https://book.example.org/hi">ग्रंथ</a>, 47 से 49 पृष्ठ तक</span></li>
                    <li id="r2"><span class="reference-text"><a href="https://book.example.org/hi">ग्रंथ</a>, 49 से 52</span></li>
                    <li id="r3"><span class="reference-text"><a href="https://book.example.org/hi">ग्रंथ</a>, 54 से 74 पृष्ठ तक</span></li>
                    <li id="r4"><span class="reference-text"><a href="https://book.example.org/cs1">सीएस1</a>, पृ॰ १२</span></li>
                    <li id="r5"><span class="reference-text"><a href="https://book.example.org/cs1">सीएस1</a>, पृ॰ १५</span></li>
                </ol></div>
            </div>
        `;

        const artEnv = bootArticlePage({ title: 'पृष्ठ_परास_लेख', parsedHtml });
        try {
            assert.equal(artEnv.document.querySelector('.duplicate-references-table'), null);
        } finally {
            artEnv.destroy();
        }

        const spEnv = bootSpecialPage({
            pages: { 'पृष्ठ परास लेख': { wikitext, parsedHtml } }
        });
        try {
            spEnv.$('#drm-input-a').val('पृष्ठ परास लेख').trigger('input');
            spEnv.$('#drm-filter-type').val('wikitext_fast').trigger('change');
            spEnv.$('#drm-prefilter-btn').trigger('click');
            await spEnv.waitFor(() => !spEnv.$('#drm-prefilter-btn').prop('disabled'));
            await spEnv.flush();
            assert.equal(spEnv.$('#drm-input-a').val().trim(), '');
            assert.match(spEnv.$('#drm-input-b').val(), /पृष्ठ परास लेख/);

            await runScan(spEnv, { titles: ['पृष्ठ परास लेख'], minSim: 0, keepOnlyDups: false });
            assert.equal(spEnv.$('#drm-results-tbody tr.drm-result-row').length, 0);
        } finally {
            spEnv.destroy();
        }
    });

    it('v6.5 Visual Diff E2E across Review Mode and On-Page QuickFix Modal renders purple ^ shift-up badges, tooltips & legend while preserving red/green merges', async () => {
        const pageWikitext = [
            'क<ref name="auto_x">https://v65.example.org/dup</ref>',
            'ख<ref>{{cite web|url=https://v65.example.org/mid|title=मध्य सन्दर्भ}}</ref>',
            'ग<ref name="MainV65">{{cite news|url=https://v65.example.org/dup|title=मुख्य सन्दर्भ|author=राजीव शर्मा|newspaper=नवभारत|publisher=नवभारत प्रकाशन}}</ref>',
            'घ<ref>{{cite web|url=https://v65.example.org/dup|title=मुख्य सन्दर्भ|archive-url=https://web.archive.org/web/2025/https://v65.example.org/dup|date=2025-03-01}}</ref>',
            'ङ<ref>{{cite web|url=https://v65.example.org/down|title=नीचे का सन्दर्भ}}</ref>',
            '== सन्दर्भ ==',
            '{{Reflist}}'
        ].join(' ');

        const oldParsed = [
            '<div class="mw-parser-output">',
            '<p>प्रथम<sup class="reference"><a href="#cite_note-1">[1]</a></sup> द्वितीय<sup class="reference"><a href="#cite_note-2">[2]</a></sup>।</p>',
            '<p>तृतीय<sup class="reference"><a href="#cite_note-3">[3]</a></sup> चतुर्थ<sup class="reference"><a href="#cite_note-4">[4]</a></sup>।</p>',
            '<p>पंचम<sup class="reference"><a href="#cite_note-5">[5]</a></sup>।</p>',
            '<div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>',
            '<div class="reflist"><ol class="references">',
            '<li id="cite_note-1"><span class="reference-text"><a href="https://v65.example.org/dup">https://v65.example.org/dup</a></span></li>',
            '<li id="cite_note-2"><span class="reference-text"><a href="https://v65.example.org/mid">मध्य सन्दर्भ</a></span></li>',
            '<li id="cite_note-3"><span class="reference-text"><a href="https://v65.example.org/dup">मुख्य सन्दर्भ</a></span></li>',
            '<li id="cite_note-4"><span class="reference-text"><a href="https://v65.example.org/dup">मुख्य सन्दर्भ पुरालेख</a></span></li>',
            '<li id="cite_note-5"><span class="reference-text"><a href="https://v65.example.org/down">नीचे का सन्दर्भ</a></span></li>',
            '</ol></div></div>'
        ].join('');

        const newParsed = [
            '<div class="mw-parser-output">',
            '<p>प्रथम<sup class="reference"><a href="#cite_note-MainV65-1">[1]</a></sup> द्वितीय<sup class="reference"><a href="#cite_note-2">[2]</a></sup>।</p>',
            '<p>तृतीय<sup class="reference"><a href="#cite_note-MainV65-1">[1]</a></sup> चतुर्थ<sup class="reference"><a href="#cite_note-MainV65-1">[1]</a></sup>।</p>',
            '<p>पंचम<sup class="reference"><a href="#cite_note-5">[3]</a></sup>।</p>',
            '<div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>',
            '<div class="reflist"><ol class="references">',
            '<li id="cite_note-MainV65-1"><span class="mw-cite-backlink"><a>↑</a> <a>^</a> <a>^</a></span> <span class="reference-text"><a href="https://v65.example.org/dup">मुख्य सन्दर्भ</a> (पुरालेख)</span></li>',
            '<li id="cite_note-2"><span class="reference-text"><a href="https://v65.example.org/mid">मध्य सन्दर्भ</a></span></li>',
            '<li id="cite_note-5"><span class="reference-text"><a href="https://v65.example.org/down">नीचे का सन्दर्भ</a></span></li>',
            '</ol></div></div>'
        ].join('');

        const artEnv = bootArticlePage({
            title: 'Visual_ShiftUp_Article',
            parsedHtml: oldParsed,
            pages: {
                Visual_ShiftUp_Article: { wikitext: pageWikitext, parsedHtml: oldParsed }
            }
        });
        const OrigArtApi = artEnv.mw.Api;
        artEnv.mw.Api = function (opts) {
            const inner = new OrigArtApi(opts);
            const origPost = inner.post.bind(inner);
            inner.post = function (params, ajaxOpts) {
                if (params && params.action === 'parse' && params.text !== undefined) {
                    const isNew = String(params.text || '').includes('MainV65" />');
                    return Promise.resolve({ parse: { text: isNew ? newParsed : oldParsed } });
                }
                return origPost(params, ajaxOpts);
            };
            return inner;
        };

        try {
            artEnv.document.querySelector('.drm-onpage-quickfix-btn').click();
            await artEnv.waitFor(() => Boolean(artEnv.document.querySelector('.drm-quickfix-tab-visual')));

            // Quickfix modal shows canonical selection & enrichment metadata bar
            const canonInfo = artEnv.document.querySelector('.drm-quickfix-canonical-info');
            assert.ok(canonInfo, 'On-page quickfix modal must summarize canonical selection & enriched fields');
            assert.match(canonInfo.textContent, /प्रामाणिक सन्दर्भ चयन.*(?=.*archive-url)(?=.*date)/);

            // Switch to Visual Diff & Preview tab
            artEnv.document.querySelector('.drm-quickfix-tab-visual').click();
            await artEnv.waitFor(() => Boolean(artEnv.document.querySelector('.drm-vdiff-container')));

            // Verify legend, red/green direct merges [3]->[1] & [4]->[1], and purple shift-up ^[3] ([5]->[3])
            assert.ok(artEnv.document.querySelector('.drm-vdiff-legend'));
            assert.ok(artEnv.document.querySelector('.drm-vdiff-inline-del'));
            assert.ok(artEnv.document.querySelector('.drm-vdiff-inline-add'));
            assert.ok(artEnv.document.querySelector('.drm-vdiff-ref-removed'));
            const shiftedBadge = artEnv.document.querySelector('.drm-vdiff-inline-shifted');
            assert.ok(shiftedBadge, 'Shifted-up inline citation must be visible in Visual Diff');
            assert.equal(shiftedBadge.textContent, '^[3]');
            assert.equal(shiftedBadge.getAttribute('title'), 'नीचे से ऊपर खिसका: [5] → [3]');
            const shiftedListItem = artEnv.document.querySelector('.drm-vdiff-ref-shifted-item');
            assert.ok(shiftedListItem, 'Shifted-up ref list item must have purple class');
            assert.equal(shiftedListItem.getAttribute('title'), 'नीचे से ऊपर खिसका: [5] → [3]');
        } finally {
            artEnv.destroy();
        }
    });
});
