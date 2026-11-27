'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootSpecialPage, runFix } = require('../harness/e2eHelpers');

describe('Tier 2 — F7: Protected Regions & LDR Boundary Tests', () => {
    it('does NOT treat self-closing <references /> as an LDR block', async () => {
        const env = bootSpecialPage({
            pages: {
                'स्व-समाप्त रेफरेंसेस': {
                    wikitext: [
                        'अ<ref>https://example.com/sc</ref> ब<ref>https://example.com/sc</ref>',
                        '== सन्दर्भ ==',
                        '<references />',
                        'बाद<ref>https://example.com/after</ref> और<ref>https://example.com/after</ref>'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['स्व-समाप्त रेफरेंसेस'], opMode: 'autosave' });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            assert.equal((out.match(/https:\/\/example\.com\/sc/g) || []).length, 1);
            assert.equal((out.match(/https:\/\/example\.com\/after/g) || []).length, 1);
        } finally {
            env.destroy();
        }
    });

    it('handles unclosed HTML comments or <nowiki> tags without crashing or hanging', async () => {
        const env = bootSpecialPage({
            pages: {
                'अधूरी टिप्पणी': {
                    wikitext: 'अ<ref>https://example.com/1</ref> ब<ref>https://example.com/1</ref>\n<!-- unclosed comment'
                }
            }
        });
        try {
            await runFix(env, { titles: ['अधूरी टिप्पणी'], opMode: 'autosave' });
            assert.ok(env.$('#drm-fix-start-btn').prop('disabled') === false);
        } finally {
            env.destroy();
        }
    });

    it('tracks deeply nested {{cite web}} inside {{Reflist|refs=...}} to find the true LDR end', async () => {
        const ldrBlock = [
            '{{Reflist|refs=',
            '<ref name="nested1">{{cite web|url=https://example.com/n1|title={{lang|en|Nested}}}}</ref>',
            '<ref name="nested2">{{cite web|url=https://example.com/n1|title={{lang|en|Nested}}}}</ref>',
            '}}'
        ].join('\n');

        const env = bootSpecialPage({
            pages: {
                'नेस्टेड रिफलिस्ट': {
                    wikitext: [
                        'अ<ref name="nested1" /> ब<ref name="nested2" />',
                        'स<ref>https://example.com/inline</ref> द<ref>https://example.com/inline</ref>',
                        '== सन्दर्भ ==',
                        ldrBlock
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['नेस्टेड रिफलिस्ट'], opMode: 'autosave' });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            assert.ok(out.includes(ldrBlock), 'Nested {{Reflist|refs=...}} must stay untouched');
            assert.equal((out.match(/https:\/\/example\.com\/inline/g) || []).length, 1);
        } finally {
            env.destroy();
        }
    });

    it('treats uppercase/mixed-case <PRE>, <NoWiki>, <REFERENCES> as protected/LDR', async () => {
        const env = bootSpecialPage({
            pages: {
                'केस टैग': {
                    wikitext: [
                        '<NoWiki><ref>https://example.com/nw</ref><ref>https://example.com/nw</ref></NoWiki>',
                        '<PRE><ref>https://example.com/pr</ref><ref>https://example.com/pr</ref></PRE>',
                        '<REFERENCES><ref name="r">https://example.com/ld</ref><ref name="r2">https://example.com/ld</ref></REFERENCES>'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['केस टैग'], opMode: 'autosave' });
            assert.equal(env.edits.length, 0);
        } finally {
            env.destroy();
        }
    });

    it('does NOT remove {{Duplicated citations}} inside HTML comment or <nowiki> during Fix', async () => {
        const env = bootSpecialPage({
            pages: {
                'टिप्पणी साँचा सुरक्षित': {
                    wikitext: [
                        'अ<ref>https://example.com/x</ref> ब<ref>https://example.com/x</ref>',
                        '<!-- {{Duplicated citations}} -->',
                        '<nowiki>{{Duplicated citations}}</nowiki>',
                        '== सन्दर्भ ==',
                        '{{Duplicated citations}}',
                        '{{Reflist}}'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['टिप्पणी साँचा सुरक्षित'], opMode: 'autosave', removeTpl: true });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            assert.ok(out.includes('<!-- {{Duplicated citations}} -->'));
            assert.ok(out.includes('<nowiki>{{Duplicated citations}}</nowiki>'));
            assert.equal(out.split('{{Duplicated citations}}').length - 1, 2, 'Only active template removed; 2 protected copies remain');
        } finally {
            env.destroy();
        }
    });
});
