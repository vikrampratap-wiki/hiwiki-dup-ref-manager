'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootSpecialPage, runFix } = require('../harness/e2eHelpers');

describe('Tier 1 — F6: Cite Compliance (Case-Sensitivity, Valid Names, follow/extends)', () => {
    it('treats ref name="News" and ref name="news" as distinct case-sensitive names', async () => {
        const env = bootSpecialPage({
            pages: {
                'केस सेंसिटिव नाम': {
                    wikitext: [
                        'प्रथम<ref name="News">https://news.example.com/alpha</ref>',
                        'द्वितीय<ref name="news">https://news.example.com/beta</ref>',
                        'तृतीय<ref name="News" />',
                        'चतुर्थ<ref name="news" />',
                        '== सन्दर्भ ==',
                        '{{Reflist}}'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['केस सेंसिटिव नाम'], opMode: 'autosave' });
            assert.equal(env.edits.length, 0, 'Distinct URLs with News vs news must not collide or be renamed');
        } finally {
            env.destroy();
        }
    });

    it('keeps case-sensitive ref group="Note" and group="note" separate even with identical URLs', async () => {
        const env = bootSpecialPage({
            pages: {
                'समूह केस': {
                    wikitext: [
                        'अ<ref group="Note">https://example.com/shared</ref>',
                        'ब<ref group="note">https://example.com/shared</ref>',
                        '== सन्दर्भ ==',
                        '{{Reflist}}'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['समूह केस'], opMode: 'autosave' });
            assert.equal(env.edits.length, 0, 'Refs in group="Note" and group="note" must not merge across case-sensitive groups');
        } finally {
            env.destroy();
        }
    });

    it('prefers valid non-integer name over pure-integer name="1" during consolidation', async () => {
        const env = bootSpecialPage({
            pages: {
                'अमान्य नाम प्राथमिकता': {
                    wikitext: [
                        'अ<ref name="1">https://bbc.com/news/india</ref>',
                        'ब<ref name="bbc_india">https://bbc.com/news/india</ref>',
                        'स<ref name="1" />',
                        '== सन्दर्भ ==',
                        '{{Reflist}}'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['अमान्य नाम प्राथमिकता'], opMode: 'autosave' });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            assert.equal(/name="1"/.test(out), false, 'Pure-integer name="1" should be replaced by valid name="bbc_india"');
            assert.match(out, /<ref name="bbc_india">https:\/\/bbc\.com\/news\/india<\/ref>/);
            const selfClosingMatches = out.match(/<ref name="bbc_india"\s*\/>/g) || [];
            assert.equal(selfClosingMatches.length, 2);
        } finally {
            env.destroy();
        }
    });

    it('generates a valid non-numeric ref name when all duplicate refs use pure-integer names', async () => {
        const env = bootSpecialPage({
            pages: {
                'केवल पूर्णांक नाम': {
                    wikitext: [
                        'अ<ref name="1">https://example.org/story</ref>',
                        'ब<ref name="2">https://example.org/story</ref>',
                        '== सन्दर्भ ==',
                        '{{Reflist}}'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['केवल पूर्णांक नाम'], opMode: 'autosave' });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            assert.equal(/name="(?:1|2)"/.test(out), false, 'Pure-integer ref names must not remain');
            const nameMatch = out.match(/<ref name="([^"]+)">https:\/\/example\.org\/story<\/ref>/);
            assert.ok(nameMatch && !/^\d+$/.test(nameMatch[1]), 'Generated ref name must be non-numeric');
        } finally {
            env.destroy();
        }
    });

    it('preserves follow and extends attributes without merging or stripping them', async () => {
        const env = bootSpecialPage({
            pages: {
                'फॉलो एक्सटेंड्स': {
                    wikitext: [
                        'अ<ref name="base">https://example.org/book</ref>',
                        'ब<ref follow="base">https://example.org/book</ref>',
                        'स<ref extends="base">https://example.org/book</ref>',
                        '== सन्दर्भ ==',
                        '{{Reflist}}'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['फॉलो एक्सटेंड्स'], opMode: 'autosave' });
            assert.equal(env.edits.length, 0, 'follow/extends refs must remain protected and untouched');
        } finally {
            env.destroy();
        }
    });
});
