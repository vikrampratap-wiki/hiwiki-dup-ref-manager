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

describe('Tier 4 — Real-World Hindi Wikipedia Article & Multi-Step E2E Workflows', () => {
    it('Scenario 1: Full Patrol Workflow (Fetch -> Clean -> exact_parallel Prefilter -> Autotag -> Switch to Fix -> Review Diff -> Save All -> Clear Done)', async () => {
        const env = bootSpecialPage({
            lists: {
                categorymembers: ['भारत के राष्ट्रीय उद्यान', 'स्वच्छ निबंध', 'निर्वाचित इतिहास']
            },
            pages: {
                'भारत के राष्ट्रीय उद्यान': {
                    wikitext: [
                        'प्रस्तावना<ref>https://forest.gov.in/parks</ref><ref>https://forest.gov.in/parks</ref>',
                        'विवरण<ref>{{cite web|url=https://forest.gov.in/tiger|title=Tiger Reserve}}</ref>',
                        'निष्कर्ष<ref>{{cite web|url=https://forest.gov.in/tiger|title=Tiger Reserve|date=2025}}</ref>',
                        '== सन्दर्भ ==',
                        '{{Reflist}}'
                    ].join('\n'),
                    categories: []
                },
                'स्वच्छ निबंध': {
                    wikitext: 'अ<ref>https://example.org/u1</ref> ब<ref>https://example.org/u2</ref>\n== सन्दर्भ ==\n{{Reflist}}'
                },
                'निर्वाचित इतिहास': {
                    wikitext: 'अ<ref>https://example.org/fa</ref> ब<ref>https://example.org/fa</ref>',
                    categories: ['श्रेणी:निर्वाचित लेख']
                }
            }
        });
        try {
            // 1. Fetch from category
            env.$('#drm-source-type').val('dupcat1').trigger('change');
            env.$('#drm-fetch-btn').trigger('click');
            await env.waitFor(() => env.$('#drm-count-a').text() === '3');

            // 2. Run exact_parallel prefilter (skips GA/FA, moves clean to 2B, retains untagged duplicate article)
            await runPrefilter(env, { filterType: 'exact_parallel', skipTagged: true });
            assert.equal(env.$('#drm-input-a').val().trim(), 'भारत के राष्ट्रीय उद्यान');
            assert.match(env.$('#drm-input-b').val(), /स्वच्छ निबंध/);
            assert.match(env.$('#drm-input-b').val(), /निर्वाचित इतिहास/);

            // 3. Autotag remaining duplicate article in Scan mode, then pass it to Fix Mode
            await runScan(env, { opMode: 'autotag', minSim: 0 });
            assert.equal(env.edits.length, 1);
            assert.match(env.edits[0].text, /\{\{Duplicated citations\|/);

            env.$('#drm-input-a').val('भारत के राष्ट्रीय उद्यान').trigger('input');
            env.$('#drm-switch-to-fix-btn').trigger('click');
            await runFix(env, { opMode: 'review', matchRule: 'url_and_sim', minSim: 0, removeTpl: true });
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row[data-row-type="fix"]').length, 1);

            // 4. Preview diff
            env.$('.drm-diff-preview-btn').trigger('click');
            await env.waitFor(() => env.$('tr.drm-diff-row').length === 1);

            // 5. Save All
            env.$('#drm-save-all-btn').trigger('click');
            await env.waitFor(() => env.edits.length === 2 && !env.$('#drm-stop-btn').is(':visible'));
            await env.flush();

            const savedText = env.edits[1].text;
            assert.equal((savedText.match(/forest\.gov\.in\/parks/g) || []).length, 1);
            assert.equal((savedText.match(/forest\.gov\.in\/tiger/g) || []).length, 1);
            assert.equal(/Duplicated citations/i.test(savedText), false, 'Maintenance template must be removed after full fix');
            assert.match(env.edits[1].summary, /DupRefFixer\.js/);

            // 6. Clear done rows
            env.$('#drm-clear-done-rows-btn').trigger('click');
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').length, 0);
            assertAllApiCallsHaveUserAgent(env);
        } finally {
            env.destroy();
        }
    });

    it('Scenario 2: Complex Hindi Historical Article (1857 का भारतीय विद्रोह) with Devanagari Pages, Nested Params, R&D 100, and Protected Blocks', async () => {
        const commentDraft = '<!-- <ref>https://archive.example.com/draft</ref><ref>https://archive.example.com/draft</ref> -->';
        const nowikiHelp = '<nowiki><ref>https://example.org/syntax</ref><ref>https://example.org/syntax</ref></nowiki>';
        const wikitext = [
            '१८५७ की क्रान्ति<ref>{{cite book|url=https://history.example.org/book|title=विद्रोह|page=पृ. १२|quote={{lang|en|First | Part}}}}</ref>',
            'आगे<ref>{{cite book|url=https://history.example.org/book|title=विद्रोह|page=पृ. १५|quote={{lang|en|Second | Part}}}}</ref>',
            'आर्थिक तथ्य<ref>{{cite web|url=https://econ.example.org/rd|title=R&D 100 Report|author-link=https://hi.wikipedia.org/wiki/अर्थशास्त्री}}</ref>',
            'पुनः आर्थिक<ref>{{cite web|url=https://econ.example.org/rd|title=R&D 100 Report|author-link=https://hi.wikipedia.org/wiki/अर्थशास्त्री|date=2024}}</ref>',
            'विकि सन्दर्भ<ref>https://en.wikipedia.org/wiki/Indian_Rebellion_of_1857</ref><ref>https://en.wikipedia.org/wiki/Indian_Rebellion_of_1857</ref>',
            commentDraft,
            nowikiHelp,
            '== सन्दर्भ == <!-- अनुभाग टिप्पणी -->',
            '{{Reflist}}'
        ].join('\n');

        const env = bootSpecialPage();
        env.pages.set('1857 का भारतीय विद्रोह', {
            title: '1857 का भारतीय विद्रोह',
            ns: 0,
            revid: 4001,
            timestamp: '2026-11-26T09:00:00Z',
            wikitext,
            categories: []
        });
        try {
            env.$('#drm-input-a').val('1. [[1857 का भारतीय विद्रोह]]').trigger('input');
            env.$('#drm-clean-btn').trigger('click');
            assert.equal(env.$('#drm-input-a').val(), '1857 का भारतीय विद्रोह');

            await runFix(env, { opMode: 'autosave', matchRule: 'url_and_sim', minSim: 0 });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;

            // 1. Devanagari pages preserved separately
            assert.equal((out.match(/history\.example\.org\/book/g) || []).length, 2);
            // 2. R&D 100 + secondary author wikilink consolidated
            assert.equal((out.match(/econ\.example\.org\/rd/g) || []).length, 1);
            // 3. Primary wikipedia.org refs untouched
            assert.equal((out.match(/Indian_Rebellion_of_1857/g) || []).length, 2);
            // 4. Protected comment & nowiki untouched
            assert.ok(out.includes(commentDraft));
            assert.ok(out.includes(nowikiHelp));
        } finally {
            env.destroy();
        }
    });

    it('Scenario 3: Academic Hindi Article with Multiple Reference Sections, Identifiers, and On-Page + Fixer Parity', async () => {
        const parsedHtml = [
            '<div class="mw-parser-output">',
            '  <div class="mw-heading mw-heading2"><h2 id="टिप्पणियाँ">टिप्पणियाँ</h2></div>',
            '  <div class="reflist"><ol class="references">',
            '    <li id="cite_note-n1"><span class="reference-text"><a href="https://med.example.org/note">Note A</a></span></li>',
            '    <li id="cite_note-n2"><span class="reference-text"><a href="https://med.example.org/note">Note A</a></span></li>',
            '  </ol></div>',
            '  <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>',
            '  <div class="reflist"><ol class="references">',
            '    <li id="cite_note-r1"><span class="reference-text">Clinical Trial. doi:<a href="https://doi.org/10.1016/j.med.2025.01">10.1016/j.med.2025.01</a></span></li>',
            '    <li id="cite_note-r2"><span class="reference-text">Clinical Trial. doi:<a href="https://doi.org/10.1016/j.med.2025.01">10.1016/j.med.2025.01</a></span></li>',
            '  </ol></div>',
            '</div>'
        ].join('\n');

        const wikitext = [
            'टिप्पणी १<ref group="नोट">https://med.example.org/note</ref> टिप्पणी २<ref group="नोट">https://med.example.org/note</ref>',
            'शोध १<ref>{{cite journal|title=Clinical Trial|doi=10.1016/j.med.2025.01}}</ref>',
            'शोध २<ref>{{cite journal|title=Clinical Trial|doi=10.1016/j.med.2025.01}}</ref>',
            '== टिप्पणियाँ ==',
            '{{Reflist|group=नोट}}',
            '== सन्दर्भ ==',
            '{{साँचा:Duplicated citations}}',
            '<references>',
            '<ref name="ldr_keep">https://med.example.org/ldr</ref>',
            '</references>'
        ].join('\n');

        // Phase A: On-page checker on article view
        const envArticle = bootArticlePage({ title: 'चिकित्सा विज्ञान', parsedHtml, wikitext });
        try {
            const tables = envArticle.document.querySelectorAll('.duplicate-references-table');
            assert.equal(tables.length, 2, 'Expected 2 per-section duplicate tables');
            const reflists = envArticle.document.querySelectorAll('.reflist');
            assert.equal(tables[0].nextElementSibling, reflists[0]);
            assert.equal(tables[1].nextElementSibling, reflists[1]);
            assert.equal(tables[0].querySelectorAll('tr').length, 2, 'Header + Note cluster');
            assert.equal(tables[1].querySelectorAll('tr').length, 2, 'Header + DOI cluster');
            assert.match(tables[0].textContent, /med\.example\.org\/note/);
            assert.match(tables[1].textContent, /10\.1016\/j\.med\.2025\.01/);

            // Verify toggle & hover
            tables[0].querySelector('.drm-onpage-toggle a').click();
            assert.equal(tables[0].querySelectorAll('tr')[1].style.display, 'none');
        } finally {
            envArticle.destroy();
        }

        // Phase B: Fixer resolves both clusters, keeps group="नोट", keeps LDR, removes {{साँचा:Duplicated citations}}
        const envFix = bootSpecialPage({
            targetpage: 'चिकित्सा विज्ञान',
            mode: 'fix',
            pages: { 'चिकित्सा विज्ञान': { wikitext, parsedHtml } }
        });
        try {
            await runFix(envFix, { opMode: 'autosave', minSim: 0, removeTpl: true });
            assert.equal(envFix.edits.length, 1);
            const out = envFix.edits[0].text;
            assert.match(out, /group="नोट"\s*\/>/);
            assert.equal((out.match(/10\.1016\/j\.med\.2025\.01/g) || []).length, 1);
            assert.ok(out.includes('<ref name="ldr_keep">https://med.example.org/ldr</ref>'));
            assert.equal(/Duplicated citations/i.test(out), false);
        } finally {
            envFix.destroy();
        }
    });

    it('Scenario 4: Scan -> Threshold Tuning (#drm-min-sim) -> Copy Report -> Autotag with Protected Page Fault Recovery', async () => {
        const env = bootSpecialPage({
            pages: {
                'लेख १': {
                    wikitext: 'अ\n== सन्दर्भ ==\n{{Reflist}}',
                    parsedHtml: '<div class="mw-parser-output"><div class="mw-heading"><h2 id="सन्दर्भ">सन्दर्भ</h2></div><div class="reflist"><ol class="references">' +
                        '<li id="cite_note-1"><span class="reference-text"><a href="https://example.org/a">Alpha Beta Gamma Delta</a></span></li>' +
                        '<li id="cite_note-2"><span class="reference-text"><a href="https://example.org/a">Alpha Beta Gamma Delta</a></span></li>' +
                        '</ol></div></div>'
                },
                'लेख २': {
                    wikitext: 'ब\n== सन्दर्भ ==\n{{Reflist}}',
                    parsedHtml: '<div class="mw-parser-output"><div class="mw-heading"><h2 id="सन्दर्भ">सन्दर्भ</h2></div><div class="reflist"><ol class="references">' +
                        '<li id="cite_note-1"><span class="reference-text"><a href="https://example.org/b">Short</a></span></li>' +
                        '<li id="cite_note-2"><span class="reference-text"><a href="https://example.org/b">Completely Different Long Citation String With Extra Authors</a></span></li>' +
                        '</ol></div></div>'
                }
            },
            apiFault: (method, params) => {
                if (params.action === 'edit' && params.title === 'लेख १') {
                    return { error: { code: 'protectedpage', info: 'केवल प्रबन्धक संपादन कर सकते हैं' } };
                }
                return null;
            }
        });
        try {
            // 1. Scan at 0% -> both flagged
            await runScan(env, { titles: ['लेख १', 'लेख २'], opMode: 'scan', minSim: 0, keepOnlyDups: false });
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').length, 2);

            // 2. Tune threshold to 75% -> clears stale cache, re-scan leaves only लेख १
            env.$('#drm-results-tbody').empty();
            await runScan(env, { titles: ['लेख १', 'लेख २'], opMode: 'scan', minSim: 75, keepOnlyDups: true });
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').length, 1);
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').attr('data-title'), 'लेख १');

            // 3. Copy report
            env.$('#drm-copy-report-btn').trigger('click');
            await env.flush();
            assert.match(env.clipboardWrites[0], /\[\[लेख १\]\]/);

            // 4. Autotag hits protectedpage error cleanly without undefined
            await runScan(env, { opMode: 'autotag', minSim: 75 });
            const logText = env.$('#drm-log').text();
            assert.equal(logText.includes('undefined'), false);
            assert.match(logText, /केवल प्रबन्धक संपादन कर सकते हैं/);
        } finally {
            env.destroy();
        }
    });

    it('Scenario 5: Cite-Strict Article with Mixed-Case Names, Pure-Integer Upgrade, follow, and Unclosed <ref> Before {{टिप्पणीसूची|refs=...}}', async () => {
        const ldr = '{{टिप्पणीसूची|refs=\n<ref name="ldr_a">https://example.com/ldr_a</ref>\n}}';
        const wikitext = [
            'क<ref name="News">https://example.com/News</ref> ख<ref name="news">https://example.com/news</ref>',
            'ग<ref name="1">https://example.com/bbc</ref> घ<ref name="bbc_hi">https://example.com/bbc</ref>',
            'ङ<ref follow="bbc_hi">https://example.com/bbc</ref>',
            'अधूरा<ref>टूटा सन्दर्भ',
            '== सन्दर्भ ==',
            '{{Duplicated_citations}}',
            ldr
        ].join('\n');

        const env = bootSpecialPage({ pages: { 'सख्त साइट लेख': { wikitext } } });
        try {
            await runFix(env, { titles: ['सख्त साइट लेख'], opMode: 'autosave', removeTpl: true });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            assert.ok(out.includes('<ref name="News">https://example.com/News</ref>'));
            assert.ok(out.includes('<ref name="news">https://example.com/news</ref>'));
            assert.ok(out.includes('<ref follow="bbc_hi">https://example.com/bbc</ref>'));
            assert.ok(out.includes(ldr));
            assert.equal(/name="1"/.test(out), false);
            assert.equal(/Duplicated_citations/.test(out), false);
        } finally {
            env.destroy();
        }
    });

    it('Scenario 6: Multi-Batch allpages Prefix Load -> Stop Mid-Prefilter Preserving Remaining -> Resume Fix', async () => {
        const pages = {};
        const allTitles = [];
        for (let i = 1; i <= 30; i++) {
            const t = `भ${String(i).padStart(2, '0')}`;
            allTitles.push(t);
            pages[t] = {
                wikitext: i === 1 || i === 30
                    ? `पाठ<ref>https://example.com/p${i}</ref><ref>https://example.com/p${i}</ref>`
                    : `पाठ<ref>https://example.com/u${i}</ref>`
            };
        }
        allTitles.push('अन्य शीर्षक');

        let batchCalls = 0;
        const env = bootSpecialPage({
            lists: { allpages: allTitles },
            pages,
            apiDelayMs: 15,
            apiFault: (method, params) => {
                if (params.action === 'query' && params.titles) batchCalls++;
                return null;
            }
        });
        try {
            // Load 2 batches with apprefix="भ"
            env.$('#drm-source-type').val('allpages').trigger('change');
            env.$('#drm-source-input').val('भ');
            env.$('#drm-limit').html('<option value="15" selected>15</option>').val('15');

            env.$('#drm-fetch-btn').trigger('click');
            await env.waitFor(() => env.$('#drm-count-a').text() === '15');
            env.$('#drm-fetch-btn').trigger('click');
            await env.waitFor(() => env.$('#drm-count-a').text() === '30');

            // Start prefilter, Stop after batch 1
            env.$('#drm-filter-type').val('wikitext_fast').trigger('change');
            env.$('#drm-prefilter-btn').trigger('click');
            await env.waitFor(() => batchCalls >= 1 && env.$('#drm-stop-btn').is(':visible'));
            env.$('#drm-stop-btn').trigger('click');
            await env.waitFor(() => !env.$('#drm-prefilter-btn').prop('disabled'));
            await env.flush();

            const afterStopA = env.$('#drm-input-a').val().split('\n').filter(Boolean);
            assert.ok(afterStopA.includes('भ01'));
            assert.ok(afterStopA.includes('भ30'), 'Untested भ30 must survive Stop');

            // Resume Fix Mode on remaining Box 2A pages -> fixes both भ01 and भ30
            await runFix(env, { opMode: 'autosave' });
            assert.deepEqual(env.edits.map((e) => e.title), ['भ01', 'भ30']);
            assertAllApiCallsHaveUserAgent(env);
        } finally {
            env.destroy();
        }
    });
});
