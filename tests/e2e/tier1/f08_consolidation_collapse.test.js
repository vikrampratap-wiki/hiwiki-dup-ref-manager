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
});
