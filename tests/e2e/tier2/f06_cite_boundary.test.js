'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootSpecialPage, runFix } = require('../harness/e2eHelpers');

describe('Tier 2 — F6: Cite Compliance Boundary & Corner Tests', () => {
    it('parses single-quoted and unquoted name/group attributes accurately', async () => {
        const env = bootSpecialPage({
            pages: {
                'उद्धरण चिह्न गुणधर्म': {
                    wikitext: [
                        "अ<ref name='singleQ' group=notes>https://example.com/q</ref>",
                        'ब<ref group="notes">https://example.com/q</ref>',
                        '== सन्दर्भ ==',
                        '{{Reflist|group=notes}}'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['उद्धरण चिह्न गुणधर्म'], opMode: 'autosave' });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            assert.match(out, /<ref name="singleQ" group="notes"\s*\/>/);
        } finally {
            env.destroy();
        }
    });

    it('keeps case-sensitive self-closing refs bound to exact matching case when consolidating other cluster', async () => {
        const env = bootSpecialPage({
            pages: {
                'मिश्रित केस क्लस्टर': {
                    wikitext: [
                        'क<ref name="News">https://example.com/upper</ref><ref name="News" />',
                        'ख<ref name="news">https://example.com/lower</ref>',
                        'ग<ref>https://example.com/lower</ref>',
                        '== सन्दर्भ ==',
                        '{{Reflist}}'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['मिश्रित केस क्लस्टर'], opMode: 'autosave' });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            assert.match(out, /<ref name="News">https:\/\/example\.com\/upper<\/ref>/);
            assert.match(out, /<ref name="news">https:\/\/example\.com\/lower<\/ref>/);
            assert.match(out, /ग<ref name="news"\s*\/>/);
        } finally {
            env.destroy();
        }
    });

    it('does not rewrite self-closing tag in group g1 when renaming cluster in group g2', async () => {
        const env = bootSpecialPage({
            pages: {
                'समूह पृथक्करण': {
                    wikitext: [
                        'अ<ref name="1" group="g1">https://example.com/one</ref> ब<ref name="1" group="g1" />',
                        'स<ref name="1" group="g2">https://example.com/two</ref> द<ref name="valid_two" group="g2">https://example.com/two</ref>',
                        '== सन्दर्भ =='
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['समूह पृथक्करण'], opMode: 'autosave' });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            // group g1 kept its own ref untouched (or if unnamed/numeric wasn't clustered, stayed g1)
            assert.match(out, /group="g1">https:\/\/example\.com\/one<\/ref>/);
            assert.match(out, /<ref name="valid_two" group="g2"\s*\/>/);
        } finally {
            env.destroy();
        }
    });

    it('handles > inside quoted attribute values without prematurely closing <ref> opening tag', async () => {
        const env = bootSpecialPage({
            pages: {
                'एंगल ब्रैकेट गुणधर्म': {
                    wikitext: [
                        'क<ref name="a>b">https://example.com/angle</ref>',
                        'ख<ref>https://example.com/angle</ref>',
                        '== सन्दर्भ =='
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['एंगल ब्रैकेट गुणधर्म'], opMode: 'autosave' });
            assert.equal(env.edits.length, 1);
            assert.match(env.edits[0].text, /<ref name="a>b"\s*\/>/);
        } finally {
            env.destroy();
        }
    });

    it('protects <ref follow="..."> even when paired with identical URL in normal <ref>', async () => {
        const env = bootSpecialPage({
            pages: {
                'फॉलो संरक्षण': {
                    wikitext: [
                        'क<ref name="p1">https://example.com/part</ref>',
                        'ख<ref>https://example.com/part</ref>',
                        'ग<ref follow="p1">https://example.com/part</ref>',
                        '== सन्दर्भ =='
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['फॉलो संरक्षण'], opMode: 'autosave' });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            assert.ok(out.includes('<ref follow="p1">https://example.com/part</ref>'), 'follow ref must never be rewritten');
            assert.match(out, /ख<ref name="p1"\s*\/>/);
        } finally {
            env.destroy();
        }
    });
});
