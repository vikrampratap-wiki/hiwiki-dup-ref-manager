'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
    bootSpecialPage,
    bootArticlePage,
    runPrefilter,
    runScan,
    runFix,
    assertAllApiCallsHaveUserAgent
} = require('../harness/e2eHelpers');

describe('Tier 3 — Cross-Feature Pairwise Integration Combinations', () => {
    it('F1 + F8: URL ?targetpage=...&mode=fix routes directly to Fix Mode and collapses adjacent refs', async () => {
        const env = bootSpecialPage({
            targetpage: '1857 का भारतीय विद्रोह',
            mode: 'fix',
            pages: {
                '1857 का भारतीय विद्रोह': {
                    wikitext: 'क्रांति<ref>https://example.com/1857</ref><ref>https://example.com/1857</ref>\n== सन्दर्भ ==\n{{Reflist}}'
                }
            }
        });
        try {
            assert.equal(env.$('#drm-tab-fix').hasClass('drm-tab-active'), true);
            assert.equal(env.$('#drm-input-a').val(), '1857 का भारतीय विद्रोह');

            await runFix(env, { opMode: 'autosave' });
            assert.equal(env.edits.length, 1);
            assert.equal((env.edits[0].text.match(/<ref\b/g) || []).length, 1);
        } finally {
            env.destroy();
        }
    });

    it('F2 + F3: Worklist clean preserves numeric titles through prefilter and Box 2B restore', async () => {
        const env = bootSpecialPage({
            pages: {
                '1857 का भारतीय विद्रोह': { wikitext: 'अ<ref>https://example.com/a</ref> ब<ref>https://example.com/a</ref>' },
                '2024 के ओलम्पिक': { wikitext: 'अ<ref>https://example.com/only</ref>' }
            }
        });
        try {
            env.$('#drm-input-a').val('1. [[1857 का भारतीय विद्रोह]]\n2024 के ओलम्पिक').trigger('input');
            env.$('#drm-clean-btn').trigger('click');
            assert.equal(env.$('#drm-input-a').val(), '1857 का भारतीय विद्रोह\n2024 के ओलम्पिक');

            await runPrefilter(env, { filterType: 'wikitext_fast' });
            assert.equal(env.$('#drm-input-a').val().trim(), '1857 का भारतीय विद्रोह');
            assert.match(env.$('#drm-input-b').val(), /2024 के ओलम्पिक/);

            env.$('#drm-restore-b').trigger('click');
            const restored = env.$('#drm-input-a').val().split('\n').filter(Boolean);
            assert.deepEqual(restored, ['1857 का भारतीय विद्रोह', '2024 के ओलम्पिक']);
        } finally {
            env.destroy();
        }
    });

    it('F3 + F4: exact_parallel prefilter populates store, then #drm-min-sim change invalidates it for Scan', async () => {
        const env = bootSpecialPage({
            pages: {
                'कैश संयोजन': {
                    wikitext: 'अ<ref>https://example.com/k</ref> ब<ref>https://example.com/k</ref>',
                    parsedHtml: '<div class="mw-parser-output"><div class="mw-heading"><h2 id="सन्दर्भ">सन्दर्भ</h2></div><div class="reflist"><ol class="references">' +
                        '<li id="cite_note-1"><span class="reference-text"><a href="https://example.com/k">Short</a></span></li>' +
                        '<li id="cite_note-2"><span class="reference-text"><a href="https://example.com/k">Much Longer Dissimilar Citation Details</a></span></li>' +
                        '</ol></div></div>'
                }
            }
        });
        try {
            await runPrefilter(env, { titles: ['कैश संयोजन'], filterType: 'exact_parallel', minSim: 0 });
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').length, 1);

            env.$('#drm-results-tbody').empty();
            await runScan(env, { titles: ['कैश संयोजन'], minSim: 90, keepOnlyDups: false });
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').length, 0);
        } finally {
            env.destroy();
        }
    });

    it('F4 + F5: Scan autotag escapes special URL chars below commented heading', async () => {
        const tricky = 'https://example.com/q?x=1|y={{z}}';
        const env = bootSpecialPage({
            pages: {
                'टैग और टिप्पणी': {
                    wikitext: `अ\n== सन्दर्भ == <!-- संपादित न करें -->\n{{Reflist}}`,
                    parsedHtml: '<div class="mw-parser-output"><div class="mw-heading"><h2 id="सन्दर्भ">सन्दर्भ</h2></div><div class="reflist"><ol class="references">' +
                        `<li id="cite_note-1"><span class="reference-text"><a href="${tricky}">T1</a></span></li>` +
                        `<li id="cite_note-2"><span class="reference-text"><a href="${tricky}">T2</a></span></li>` +
                        '</ol></div></div>'
                }
            }
        });
        try {
            await runScan(env, { titles: ['टैग और टिप्पणी'], opMode: 'autotag' });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            assert.match(out, /== सन्दर्भ == <!-- संपादित न करें -->\s*\n\{\{Duplicated citations\|/);
            assert.equal(out.includes('|y={{z}}'), false);
        } finally {
            env.destroy();
        }
    });

    it('F5 + F10: Conditional removal keeps {{साँचा:Duplicated_citations}} on partial fix, then removes on full fix', async () => {
        const env = bootSpecialPage({
            pages: {
                'दो चरण साँचा': {
                    wikitext: [
                        'अ<ref>https://example.com/exact</ref> ब<ref>https://example.com/exact</ref>',
                        'स<ref>{{cite web|url=https://example.com/url|title=Title One}}</ref>',
                        'द<ref>{{cite web|url=https://example.com/url|title=Title Two}}</ref>',
                        '== सन्दर्भ ==',
                        '{{साँचा:Duplicated_citations}}',
                        '{{Reflist}}'
                    ].join('\n')
                }
            }
        });
        try {
            // Pass 1: exact_only -> fixes 1 group, leaves URL group unresolved -> template MUST stay
            await runFix(env, { titles: ['दो चरण साँचा'], opMode: 'autosave', matchRule: 'exact_only', removeTpl: true });
            assert.equal(env.edits.length, 1);
            assert.ok(env.edits[0].text.includes('{{साँचा:Duplicated_citations}}'));

            // Pass 2: url_and_sim -> fixes remaining group -> template MUST now be removed
            await runFix(env, { titles: ['दो चरण साँचा'], opMode: 'autosave', matchRule: 'url_and_sim', minSim: 0, removeTpl: true });
            assert.equal(env.edits.length, 2);
            assert.equal(/Duplicated_citations/i.test(env.edits[1].text), false);
        } finally {
            env.destroy();
        }
    });

    it('F6 + F7: Cite case-sensitivity + integer name upgrade + follow + LDR protection combined', async () => {
        const ldr = '<references>\n<ref name="ldrRef">https://example.com/ldr</ref>\n</references>';
        const env = bootSpecialPage({
            pages: {
                'साइट और एलडीआर': {
                    wikitext: [
                        'क<ref name="News">https://example.com/N</ref> ख<ref name="news">https://example.com/n</ref>',
                        'ग<ref name="1">https://example.com/target</ref> घ<ref name="valid_src">https://example.com/target</ref>',
                        'ङ<ref follow="valid_src">https://example.com/target</ref>',
                        'च<ref name="ldrRef" />',
                        '== सन्दर्भ ==',
                        ldr
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['साइट और एलडीआर'], opMode: 'autosave' });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            assert.ok(out.includes('<ref name="News">https://example.com/N</ref>'));
            assert.ok(out.includes('<ref name="news">https://example.com/n</ref>'));
            assert.ok(out.includes('<ref follow="valid_src">https://example.com/target</ref>'));
            assert.ok(out.includes(ldr));
            assert.match(out, /<ref name="valid_src"\s*\/>/);
            assert.equal(/name="1"/.test(out), false);
        } finally {
            env.destroy();
        }
    });

    it('F6 + F8: Group preservation + adjacent out-of-order self-closing repeat collapse', async () => {
        const env = bootSpecialPage({
            pages: {
                'समूह संकुचन': {
                    wikitext: [
                        'अ<ref name="1" group="टिप्पणी">https://example.com/g</ref>',
                        'ब<ref name="g_ref" group="टिप्पणी">https://example.com/g</ref><ref group="टिप्पणी" name="1" />',
                        '== सन्दर्भ ==',
                        '{{Reflist|group=टिप्पणी}}'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['समूह संकुचन'], opMode: 'autosave' });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            assert.match(out, /<ref name="g_ref" group="टिप्पणी">https:\/\/example\.com\/g<\/ref>/);
            const line2 = out.split('\n')[1];
            assert.equal((line2.match(/<ref\b/g) || []).length, 1, 'Adjacent repeat on line 2 must collapse to 1 tag');
        } finally {
            env.destroy();
        }
    });

    it('F7 + F9: Unclosed <ref> before {{Reflist|refs=...}} + Devanagari pages + S&P 500', async () => {
        const ldr = '{{Reflist|refs=<ref name="ldr1">https://example.com/ldr</ref>}}';
        const env = bootSpecialPage({
            pages: {
                'सीमा और विभेदीकरण': {
                    wikitext: [
                        'अधूरा<ref>बंद नहीं',
                        'क<ref>{{cite book|url=https://example.com/bk|page=पृ. १२}}</ref>',
                        'ख<ref>{{cite book|url=https://example.com/bk|page=पृ. १५}}</ref>',
                        'ग<ref>{{cite web|url=https://example.com/sp|title=S&P 500}}</ref>',
                        'घ<ref>{{cite web|url=https://example.com/sp|title=S&P 500 Data}}</ref>',
                        '== सन्दर्भ ==',
                        ldr
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['सीमा और विभेदीकरण'], opMode: 'autosave', minSim: 0 });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            assert.ok(out.includes(ldr));
            assert.equal((out.match(/example\.com\/bk/g) || []).length, 2, 'Devanagari पृ. १२ vs १५ must remain separate');
            assert.equal((out.match(/example\.com\/sp/g) || []).length, 1, 'S&P 500 duplicates must merge');
        } finally {
            env.destroy();
        }
    });

    it('F9 + F10: Author wikipedia.org link + nested {{}} |quote= + DOI identifier matching', async () => {
        const env = bootSpecialPage({
            pages: {
                'उद्धरण और पहचानकर्ता': {
                    wikitext: [
                        'अ<ref>{{cite journal|doi=10.1000/j1|author-link=https://hi.wikipedia.org/wiki/क|quote={{lang|en|A | 1}}}}</ref>',
                        'ब<ref>{{cite journal|doi=10.1000/j1|author-link=https://hi.wikipedia.org/wiki/क|quote={{lang|en|B | 2}}}}</ref>',
                        'स<ref>{{cite journal|doi=10.1000/j2|author-link=https://hi.wikipedia.org/wiki/ख|quote={{lang|en|Same | Q}}}}</ref>',
                        'द<ref>{{cite journal|doi=10.1000/j2|author-link=https://hi.wikipedia.org/wiki/ख|quote={{lang|en|Same | Q}}}}</ref>'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['उद्धरण और पहचानकर्ता'], opMode: 'autosave', minSim: 0 });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            assert.equal((out.match(/10\.1000\/j1/g) || []).length, 2, 'Differing nested |quote= must prevent merging j1');
            assert.equal((out.match(/10\.1000\/j2/g) || []).length, 1, 'Identical nested |quote= on j2 must consolidate despite author wikilink');
        } finally {
            env.destroy();
        }
    });

    it('F11 + F5: On-page checker tags commented heading and escapes URL special characters', async () => {
        const tricky = 'https://example.com/a|b={{c}}';
        const parsedHtml = [
            '<div class="mw-parser-output">',
            '  <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>',
            '  <div class="reflist"><ol class="references">',
            `    <li id="cite_note-1"><span class="reference-text"><a href="${tricky}">Link</a></span></li>`,
            `    <li id="cite_note-2"><span class="reference-text"><a href="${tricky}">Link</a></span></li>`,
            '  </ol></div>',
            '</div>'
        ].join('\n');

        const env = bootArticlePage({
            title: 'ऑनपेज विशेष टैग',
            parsedHtml,
            wikitext: 'अ\n== सन्दर्भ == <!-- टिप्पणी -->\n{{Reflist}}'
        });
        try {
            const tbl = env.document.querySelector('.duplicate-references-table');
            const tagLink = Array.from(tbl.querySelectorAll('a')).find((a) => a.textContent.includes('रखरखाव साँचा जोड़ें'));
            tagLink.click();
            await env.waitFor(() => env.edits.length === 1);
            const out = env.edits[0].text;
            assert.match(out, /== सन्दर्भ == <!-- टिप्पणी -->\s*\n\{\{Duplicated citations\|/);
            assert.equal(out.includes('|b={{c}}'), false);
        } finally {
            env.destroy();
        }
    });

    it('F11 + F10: On-page checker detects DOI + non-poisoned author link while skipping primary wikipedia.org & Excerpt', () => {
        const dataMw = JSON.stringify({ parts: [{ template: { target: { wt: 'Excerpt' } } }] }).replace(/"/g, '&quot;');
        const parsedHtml = [
            '<div class="mw-parser-output">',
            `  <p typeof="mw:Transclusion" data-mw="${dataMw}"><sup id="cite_ref-ex1"><a href="#cite_note-5">[5]</a></sup></p>`,
            '  <div class="mw-heading mw-heading2"><h2 id="टिप्पणियाँ">टिप्पणियाँ</h2></div>',
            '  <div class="reflist"><ol class="references">',
            '    <li id="cite_note-1"><span class="reference-text">Paper. doi:<a href="https://doi.org/10.9999/d1">10.9999/d1</a></span></li>',
            '    <li id="cite_note-2"><span class="reference-text">Paper. doi:<a href="https://doi.org/10.9999/d1">10.9999/d1</a></span></li>',
            '  </ol></div>',
            '  <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>',
            '  <div class="reflist"><ol class="references">',
            '    <li id="cite_note-3"><span class="reference-text"><a href="https://hi.wikipedia.org/wiki/लेखक">लेखक</a> <a class="external text" href="https://example.org/ext">Ext</a></span></li>',
            '    <li id="cite_note-4"><span class="reference-text"><a href="https://hi.wikipedia.org/wiki/लेखक">लेखक</a> <a class="external text" href="https://example.org/ext">Ext</a></span></li>',
            '    <li id="cite_note-5"><span class="mw-cite-backlink"><a href="#cite_ref-ex1">↑</a></span><span class="reference-text"><a href="https://example.org/exc">Exc</a></span></li>',
            '    <li id="cite_note-6"><span class="reference-text"><a href="https://example.org/exc">Exc</a></span></li>',
            '    <li id="cite_note-7"><span class="reference-text"><a href="https://en.wikipedia.org/wiki/Primary">Primary WP</a></span></li>',
            '    <li id="cite_note-8"><span class="reference-text"><a href="https://en.wikipedia.org/wiki/Primary">Primary WP</a></span></li>',
            '  </ol></div>',
            '</div>'
        ].join('\n');

        const env = bootArticlePage({ title: 'जटिल पृष्ठ', parsedHtml });
        try {
            const tables = env.document.querySelectorAll('.duplicate-references-table');
            assert.equal(tables.length, 2, 'Expected 2 per-section duplicate tables');
            const reflists = env.document.querySelectorAll('.reflist');
            assert.equal(tables[0].nextElementSibling, reflists[0]);
            assert.equal(tables[1].nextElementSibling, reflists[1]);
            assert.equal(tables[0].querySelectorAll('tr').length, 2, 'Section 1: 1 header + DOI cluster');
            assert.equal(tables[1].querySelectorAll('tr').length, 2, 'Section 2: 1 header + non-poisoned ext cluster');
            assert.match(tables[0].textContent, /10\.9999\/d1/);
            assert.match(tables[1].textContent, /example\.org\/ext/);
            const combinedText = Array.from(tables).map((t) => t.textContent).join('\n');
            assert.equal(combinedText.includes('example.org/exc'), false);
            assert.equal(combinedText.includes('en.wikipedia.org/wiki/Primary'), false);
        } finally {
            env.destroy();
        }
    });

    it('F12 + F2 + F4: allpages prefix pagination -> autotag partial failure -> clear done rows -> Api-User-Agent verified', async () => {
        const env = bootSpecialPage({
            lists: { allpages: ['अ1', 'अ2', 'ब1'] },
            pages: {
                'अ1': { wikitext: 'क<ref>https://example.com/1</ref> ख<ref>https://example.com/1</ref>\n== सन्दर्भ ==\n{{Reflist}}' },
                'अ2': { wikitext: 'क<ref>https://example.com/2</ref> ख<ref>https://example.com/2</ref>\n== सन्दर्भ ==\n{{Reflist}}' }
            },
            apiFault: (method, params) => {
                if (params.action === 'edit' && params.title === 'अ2') {
                    return { error: { code: 'protectedpage', info: 'संरक्षित पृष्ठ' } };
                }
                return null;
            }
        });
        try {
            env.$('#drm-source-type').val('allpages').trigger('change');
            env.$('#drm-source-input').val('अ');
            env.$('#drm-limit').html('<option value="1" selected>1</option>').val('1');

            env.$('#drm-fetch-btn').trigger('click');
            await env.waitFor(() => env.$('#drm-count-a').text() === '1');
            env.$('#drm-fetch-btn').trigger('click');
            await env.waitFor(() => env.$('#drm-count-a').text() === '2');

            await runScan(env, { opMode: 'autotag' });
            assert.equal(env.edits.length, 1);
            assert.equal(env.$('#drm-log').text().includes('undefined'), false);
            assert.match(env.$('#drm-log').text(), /संरक्षित पृष्ठ/);

            env.$('#drm-clear-done-rows-btn').trigger('click');
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').length, 1);
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').attr('data-title'), 'अ2');
            assertAllApiCallsHaveUserAgent(env);
        } finally {
            env.destroy();
        }
    });
});
