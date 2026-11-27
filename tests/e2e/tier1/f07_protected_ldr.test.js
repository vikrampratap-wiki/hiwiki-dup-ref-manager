'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootSpecialPage, runFix } = require('../harness/e2eHelpers');

describe('Tier 1 — F7: Protected Regions & LDR Boundaries', () => {
    it('ignores duplicate refs inside HTML comments and <nowiki> blocks', async () => {
        const commentBlock = '<!-- <ref>https://example.com/a</ref> <ref>https://example.com/a</ref> -->';
        const nowikiBlock = '<nowiki><ref>https://example.com/b</ref><ref>https://example.com/b</ref></nowiki>';
        const env = bootSpecialPage({
            pages: {
                'संरक्षित टिप्पणी': {
                    wikitext: [
                        commentBlock,
                        nowikiBlock,
                        'असली<ref>https://example.com/real</ref> और<ref>https://example.com/real</ref>',
                        '== सन्दर्भ ==',
                        '{{Reflist}}'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['संरक्षित टिप्पणी'], opMode: 'autosave' });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            assert.ok(out.includes(commentBlock), 'HTML comment content must remain byte-for-byte intact');
            assert.ok(out.includes(nowikiBlock), '<nowiki> content must remain byte-for-byte intact');
            assert.equal((out.match(/https:\/\/example\.com\/real/g) || []).length, 1);
        } finally {
            env.destroy();
        }
    });

    it('ignores duplicate refs inside <templatedata>, <noinclude>, <includeonly>, <pre>, <syntaxhighlight>', async () => {
        const td = '<templatedata>{"description":"<ref>https://example.com/td</ref><ref>https://example.com/td</ref>"}</templatedata>';
        const ni = '<noinclude><ref>https://example.com/ni</ref><ref>https://example.com/ni</ref></noinclude>';
        const io = '<includeonly><ref>https://example.com/io</ref><ref>https://example.com/io</ref></includeonly>';
        const pre = '<pre><ref>https://example.com/pre</ref><ref>https://example.com/pre</ref></pre>';
        const sh = '<syntaxhighlight lang="xml"><ref>https://example.com/sh</ref><ref>https://example.com/sh</ref></syntaxhighlight>';

        const env = bootSpecialPage({
            pages: {
                'साँचा दस्तावेज़': {
                    wikitext: [td, ni, io, pre, sh].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['साँचा दस्तावेज़'], opMode: 'autosave' });
            assert.equal(env.edits.length, 0, 'Protected tag regions must never be modified');
        } finally {
            env.destroy();
        }
    });

    it('preserves list-defined references inside <references>...</references>', async () => {
        const ldrBlock = '<references>\n<ref name="a">https://example.com/ldr</ref>\n<ref name="b">https://example.com/ldr</ref>\n</references>';
        const env = bootSpecialPage({
            pages: {
                'एलडीआर सन्दर्भ': {
                    wikitext: [
                        'प्रथम<ref name="a" /> द्वितीय<ref name="b" />',
                        '== सन्दर्भ ==',
                        ldrBlock
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['एलडीआर सन्दर्भ'], opMode: 'autosave' });
            assert.equal(env.edits.length, 0, 'LDR definitions inside <references>...</references> must not be merged or replaced');
        } finally {
            env.destroy();
        }
    });

    it('preserves LDR inside {{Reflist|refs=...}} and {{टिप्पणीसूची|refs=...}} while fixing inline duplicates', async () => {
        const reflistLdr = '{{Reflist|refs=\n<ref name="ldr1">https://example.com/ldr</ref>\n}}';
        const env = bootSpecialPage({
            pages: {
                'मिश्रित एलडीआर': {
                    wikitext: [
                        'अ<ref name="ldr1" /> ब<ref>https://example.com/in</ref> स<ref>https://example.com/in</ref>',
                        '== सन्दर्भ ==',
                        reflistLdr
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['मिश्रित एलडीआर'], opMode: 'autosave' });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            assert.ok(out.includes(reflistLdr), '{{Reflist|refs=...}} block must remain untouched');
            assert.equal((out.match(/https:\/\/example\.com\/in/g) || []).length, 1);
        } finally {
            env.destroy();
        }
    });

    it('prevents unclosed inline <ref> from swallowing across <references> LDR boundary', async () => {
        const wikitext = [
            'टूटा सन्दर्भ<ref>यह बंद नहीं है',
            'अगला सन्दर्भ<ref>https://example.com/ok</ref> और<ref>https://example.com/ok</ref>',
            '== सन्दर्भ ==',
            '<references>',
            '<ref name="ldr_item">https://example.com/ldr_safe</ref>',
            '</references>'
        ].join('\n');

        const env = bootSpecialPage({
            pages: {
                'अधूरा टैग सीमा': { wikitext }
            }
        });
        try {
            await runFix(env, { titles: ['अधूरा टैग सीमा'], opMode: 'autosave' });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            assert.ok(out.includes('<ref name="ldr_item">https://example.com/ldr_safe</ref>'));
            assert.equal((out.match(/https:\/\/example\.com\/ok/g) || []).length, 1);
        } finally {
            env.destroy();
        }
    });
});
