'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootSpecialPage, runFix } = require('../harness/e2eHelpers');

describe('Tier 1 — F8: Reference Consolidation & Adjacent Repeat Collapse', () => {
    it('consolidates duplicate inline refs keeping the longest citation content as master', async () => {
        const shortRef = '{{cite web|url=https://example.com/art|title=News}}';
        const longRef = '{{cite web|url=https://example.com/art|title=News|author=अजय|date=2025}}';
        const env = bootSpecialPage({
            pages: {
                'लंबा सन्दर्भ चयन': {
                    wikitext: `वाक्य एक<ref>${shortRef}</ref> वाक्य दो<ref>${longRef}</ref>\n== सन्दर्भ ==\n{{Reflist}}`
                }
            }
        });
        try {
            await runFix(env, { titles: ['लंबा सन्दर्भ चयन'], opMode: 'autosave', matchRule: 'url_and_sim', minSim: 0 });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            assert.ok(out.includes(longRef), 'Longer richer citation must be kept as master content');
            assert.equal(out.includes(shortRef + '</ref>'), false);
            assert.equal((out.match(/<ref name="[^"]+"\s*\/>/g) || []).length, 1);
        } finally {
            env.destroy();
        }
    });

    it('collapses adjacent duplicate unnamed refs <ref>u</ref><ref>u</ref> into a single tag', async () => {
        const env = bootSpecialPage({
            pages: {
                'सटे हुए सन्दर्भ': {
                    wikitext: 'तथ्य<ref>https://example.com/same</ref><ref>https://example.com/same</ref> समाप्त।\n== सन्दर्भ ==\n{{Reflist}}'
                }
            }
        });
        try {
            await runFix(env, { titles: ['सटे हुए सन्दर्भ'], opMode: 'autosave' });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            assert.equal((out.match(/<ref\b/g) || []).length, 1, 'Adjacent identical refs should collapse to a single <ref> tag');
            assert.match(out, /तथ्य<ref[^>]*>https:\/\/example\.com\/same<\/ref> समाप्त।/);
        } finally {
            env.destroy();
        }
    });

    it('collapses adjacent repeat self-closing tags with out-of-order attributes', async () => {
        const env = bootSpecialPage({
            pages: {
                'क्रम भिन्न टैग': {
                    wikitext: [
                        'पहला<ref name="r1" group="g1">https://example.com/g</ref>',
                        'दूसरा<ref group="g1" name="r1" /><ref name="r1" group="g1" />',
                        'तीसरा<ref>https://example.com/g</ref>',
                        '== सन्दर्भ ==',
                        '{{Reflist}}'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['क्रम भिन्न टैग'], opMode: 'autosave' });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            // Line 2 should collapse two adjacent repeats into one self-closing tag
            const line2 = out.split('\n')[1];
            assert.equal((line2.match(/<ref\b/g) || []).length, 1, 'Adjacent out-of-order self-closing tags must collapse to 1');
        } finally {
            env.destroy();
        }
    });

    it('respects exact_only vs url_and_sim matching rule', async () => {
        const wikitext = [
            'अ<ref>{{cite web|url=https://example.com/p|title=Title A}}</ref>',
            'ब<ref>{{cite web|url=https://example.com/p|title=Title B Very Different}}</ref>',
            '== सन्दर्भ ==',
            '{{Reflist}}'
        ].join('\n');

        const envExact = bootSpecialPage({ pages: { 'नियम जाँच': { wikitext } } });
        try {
            await runFix(envExact, { titles: ['नियम जाँच'], opMode: 'autosave', matchRule: 'exact_only' });
            assert.equal(envExact.edits.length, 0, 'exact_only must NOT merge refs with differing titles');
        } finally {
            envExact.destroy();
        }

        const envUrlSim = bootSpecialPage({ pages: { 'नियम जाँच': { wikitext } } });
        try {
            await runFix(envUrlSim, { titles: ['नियम जाँच'], opMode: 'autosave', matchRule: 'url_and_sim', minSim: 0 });
            assert.equal(envUrlSim.edits.length, 1, 'url_and_sim with 0% sim must merge refs sharing URL');
        } finally {
            envUrlSim.destroy();
        }
    });

    it('supports review mode diff preview (action=compare) and Save All', async () => {
        const env = bootSpecialPage({
            pages: {
                'समीक्षा १': { wikitext: 'अ<ref>https://example.com/1</ref> ब<ref>https://example.com/1</ref>' },
                'समीक्षा २': { wikitext: 'क<ref>https://example.com/2</ref> ख<ref>https://example.com/2</ref>' }
            }
        });
        try {
            await runFix(env, { titles: ['समीक्षा १', 'समीक्षा २'], opMode: 'review' });
            assert.equal(env.edits.length, 0, 'Review mode must not auto-save');
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').length, 2);
            assert.equal(env.$('#drm-save-all-btn').is(':visible'), true);

            // Inspect diff preview on first row
            env.$('#drm-results-tbody tr.drm-result-row[data-title="समीक्षा १"] .drm-diff-preview-btn').trigger('click');
            await env.waitFor(() => env.$('#drm-results-tbody tr.drm-diff-row').length === 1);
            assert.ok(env.apiCalls.some((c) => c.params.action === 'compare'));

            // Save all pending rows
            env.$('#drm-save-all-btn').trigger('click');
            await env.waitFor(() => env.edits.length === 2 && !env.$('#drm-stop-btn').is(':visible'));
            await env.flush();

            assert.equal(env.$('#drm-results-tbody tr.drm-result-row[data-done="1"]').length, 2);
        } finally {
            env.destroy();
        }
    });

    it('prefers standard error-free canonical template over bare URL, preserves meaningful name, enriches missing fields, and shows purple ^ visual shift-up indicators', async () => {
        const bareUrlFirst = 'https://e2e.example.org/report';
        const brokenDup = '{{cite web|url=https://e2e.example.org/report|title=Broken |||=junk {{unclosed}}';
        const richCanon = '{{cite news|url=https://e2e.example.org/report|title=वार्षिक प्रतिवेदन|author=राजीव|newspaper=दैनिक समाचार}}';
        const donorArchive = '{{cite web|url=https://e2e.example.org/report|title=वार्षिक प्रतिवेदन|archive-url=https://web.archive.org/web/20250105/https://e2e.example.org/report|date=2025-01-05}}';
        const wt = [
            `पहला<ref name=":0">${bareUrlFirst}</ref>`,
            `दूसरा<ref>${brokenDup}</ref>`,
            `तीसरा<ref name="Annual_Report_2025">${richCanon}</ref>`,
            `चौथा<ref>${donorArchive}</ref>`,
            'पांचवा<ref>{{cite web|url=https://e2e.example.org/downstream|title=नीचे वाला सन्दर्भ}}</ref>',
            '== सन्दर्भ ==',
            '{{Reflist}}'
        ].join('\n');

        const env = bootSpecialPage({
            pages: {
                'प्रामाणिक चयन लेख': { wikitext: wt }
            }
        });
        const OrigApi = env.mw.Api;
        env.mw.Api = function (opts) {
            const inner = new OrigApi(opts);
            const origPost = inner.post.bind(inner);
            inner.post = function (params, ajaxOpts) {
                if (params && params.action === 'parse' && params.text !== undefined) {
                    const isNew = String(params.text || '').includes('Annual_Report_2025" />');
                    const html = isNew
                        ? '<div class="mw-parser-output"><p>पहला<sup class="reference">[1]</sup> तीसरा<sup class="reference">[1]</sup> पांचवा<sup class="reference">[2]</sup></p><ol class="references"><li><a href="https://e2e.example.org/report">वार्षिक प्रतिवेदन</a></li><li>नीचे वाला सन्दर्भ</li></ol></div>'
                        : '<div class="mw-parser-output"><p>पहला<sup class="reference">[1]</sup> तीसरा<sup class="reference">[3]</sup> पांचवा<sup class="reference">[5]</sup></p><ol class="references"><li>https://e2e.example.org/report</li><li>Broken</li><li><a href="https://e2e.example.org/report">वार्षिक प्रतिवेदन</a></li><li><a href="https://e2e.example.org/report">वार्षिक प्रतिवेदन</a> पुरालेख</li><li>नीचे वाला सन्दर्भ</li></ol></div>';
                    return Promise.resolve({ parse: { text: html } });
                }
                return origPost(params, ajaxOpts);
            };
            return inner;
        };
        try {
            await runFix(env, { titles: ['प्रामाणिक चयन लेख'], opMode: 'review', matchRule: 'url_and_sim', minSim: 0 });
            assert.ok(env.document.querySelector('.drm-canonical-badge'), 'Canonical selection badge must appear in Review details');
            assert.ok(env.document.querySelector('.drm-enriched-badge'), 'Metadata enrichment badge must appear in Review details');

            // Inspect Visual Diff before saving: verify purple ^[2] shift-up badge & tooltip ([5] -> [2])
            env.$('#drm-results-tbody tr.drm-result-row .drm-visual-preview-btn').trigger('click');
            await env.waitFor(() => Boolean(env.document.querySelector('.drm-vdiff-container')));
            const shiftedBadge = env.document.querySelector('.drm-vdiff-inline-shifted');
            assert.ok(shiftedBadge, 'Shifted-up inline ref must render with purple class and ^ prefix');
            assert.equal(shiftedBadge.textContent, '^[2]');
            assert.equal(shiftedBadge.getAttribute('title'), 'नीचे से ऊपर खिसका: [5] → [2]');

            env.$('#drm-save-all-btn').trigger('click');
            await env.waitFor(() => env.edits.length === 1 && !env.$('#drm-stop-btn').is(':visible'));
            await env.flush();

            const out = env.edits[0].text;
            assert.ok(
                out.includes('<ref name="Annual_Report_2025">{{cite news|url=https://e2e.example.org/report|title=वार्षिक प्रतिवेदन|author=राजीव|newspaper=दैनिक समाचार|date=2025-01-05|archive-url=https://web.archive.org/web/20250105/https://e2e.example.org/report}}</ref>'),
                'Consolidated wikitext must keep canonical rich {{cite news}}, meaningful name, and safe missing metadata'
            );
            assert.ok(!out.includes('name=":0"'), 'Auto name :0 must be replaced by meaningful Annual_Report_2025');
            assert.equal((out.match(/<ref name="Annual_Report_2025" \/>/g) || []).length, 3);
        } finally {
            env.destroy();
        }
    });
});
