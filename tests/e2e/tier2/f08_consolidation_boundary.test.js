'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootSpecialPage, runFix } = require('../harness/e2eHelpers');

describe('Tier 2 — F8: Consolidation & Repeat Collapse Boundary Tests', () => {
    it('makes zero edits on a page with only unique references', async () => {
        const env = bootSpecialPage({
            pages: {
                'अद्वितीय सन्दर्भ': {
                    wikitext: 'अ<ref>https://example.com/1</ref> ब<ref>https://example.com/2</ref>'
                }
            }
        });
        try {
            await runFix(env, { titles: ['अद्वितीय सन्दर्भ'], opMode: 'autosave' });
            assert.equal(env.edits.length, 0);
            assert.match(env.$('#drm-input-b').val(), /अद्वितीय सन्दर्भ/);
        } finally {
            env.destroy();
        }
    });

    it('handles orphan self-closing <ref name="orphan" /> without crashing', async () => {
        const env = bootSpecialPage({
            pages: {
                'अनाथ टैग': {
                    wikitext: 'क<ref name="orphan" /> ख<ref>https://example.com/dup</ref> ग<ref>https://example.com/dup</ref>'
                }
            }
        });
        try {
            await runFix(env, { titles: ['अनाथ टैग'], opMode: 'autosave' });
            assert.equal(env.edits.length, 1);
            assert.ok(env.edits[0].text.includes('<ref name="orphan" />'));
            assert.equal((env.edits[0].text.match(/https:\/\/example\.com\/dup/g) || []).length, 1);
        } finally {
            env.destroy();
        }
    });

    it('assigns unique generated names across multiple duplicate clusters on the same page', async () => {
        const env = bootSpecialPage({
            pages: {
                'बहु क्लस्टर': {
                    wikitext: [
                        'अ<ref>https://bbc.com/a</ref> ब<ref>https://bbc.com/a</ref>',
                        'स<ref>https://bbc.com/b</ref> द<ref>https://bbc.com/b</ref>',
                        'य<ref>https://reuters.com/c</ref> र<ref>https://reuters.com/c</ref>'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['बहु क्लस्टर'], opMode: 'autosave' });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            const names = Array.from(out.matchAll(/<ref name="([^"]+)">/g)).map((m) => m[1]);
            assert.equal(names.length, 3);
            assert.equal(new Set(names).size, 3, 'All 3 generated ref names must be distinct');
        } finally {
            env.destroy();
        }
    });

    it('does not collapse adjacent repeats inside <nowiki> or across separate paragraphs', async () => {
        const nw = '<nowiki><ref name="x" /><ref name="x" /></nowiki>';
        const env = bootSpecialPage({
            pages: {
                'पृथक पंक्तियाँ': {
                    wikitext: [
                        nw,
                        'अनुच्छेद १<ref>https://example.com/p</ref>',
                        '',
                        'अनुच्छेद २<ref>https://example.com/p</ref>'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['पृथक पंक्तियाँ'], opMode: 'autosave' });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            assert.ok(out.includes(nw));
            // Both paragraphs consolidate into 1 master + 1 self-closing tag outside <nowiki> (4 total with <nowiki>)
            assert.equal((out.replace(nw, '').match(/<ref name="[^"]+"/g) || []).length, 2);
            assert.equal((out.match(/<ref name="[^"]+"/g) || []).length, 4);
        } finally {
            env.destroy();
        }
    });

    it('caches diff HTML on .drm-diff-preview-btn toggle without issuing duplicate compare requests', async () => {
        const env = bootSpecialPage({
            pages: {
                'डिफ कैश': { wikitext: 'अ<ref>https://example.com/dc</ref> ब<ref>https://example.com/dc</ref>' }
            }
        });
        try {
            await runFix(env, { titles: ['डिफ कैश'], opMode: 'review' });
            const btn = env.$('.drm-diff-preview-btn');

            btn.trigger('click');
            await env.waitFor(() => env.$('tr.drm-diff-row').length === 1);
            assert.equal(env.apiCalls.filter((c) => c.params.action === 'compare').length, 1);

            // Hide and show again -> must NOT call action=compare again
            btn.trigger('click');
            assert.equal(env.$('tr.drm-diff-row').is(':visible'), false);
            btn.trigger('click');
            assert.equal(env.$('tr.drm-diff-row').is(':visible'), true);
            assert.equal(env.apiCalls.filter((c) => c.params.action === 'compare').length, 1);
        } finally {
            env.destroy();
        }
    });
});
