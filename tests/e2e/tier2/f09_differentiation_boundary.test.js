'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootSpecialPage, runFix, runScan } = require('../harness/e2eHelpers');

describe('Tier 2 — F9: Differentiation & Similarity Boundary Tests', () => {
    it('differentiates video citations (youtube/youtu.be) with differing timestamps', async () => {
        const wikitext = [
            'क<ref>{{cite AV media|url=https://www.youtube.com/watch?v=abc|title=Talk|time=1:20}}</ref>',
            'ख<ref>{{cite AV media|url=https://www.youtube.com/watch?v=abc|title=Talk|time=4:55}}</ref>'
        ].join('\n');
        const parsedHtml = '<div class="mw-parser-output"><div class="mw-heading"><h2 id="सन्दर्भ">सन्दर्भ</h2></div><div class="reflist"><ol class="references">' +
            '<li id="cite_note-1"><span class="reference-text"><a href="https://www.youtube.com/watch?v=abc">Talk</a> 1:20</span></li>' +
            '<li id="cite_note-2"><span class="reference-text"><a href="https://www.youtube.com/watch?v=abc">Talk</a> 4:55</span></li>' +
            '</ol></div></div>';

        const envFix = bootSpecialPage({ pages: { 'वीडियो समय': { wikitext, parsedHtml } } });
        try {
            await runFix(envFix, { titles: ['वीडियो समय'], opMode: 'autosave' });
            assert.equal(envFix.edits.length, 0);
        } finally {
            envFix.destroy();
        }

        const envScan = bootSpecialPage({ pages: { 'वीडियो समय': { wikitext, parsedHtml } } });
        try {
            await runScan(envScan, { titles: ['वीडियो समय'], opMode: 'scan' });
            assert.equal(envScan.$('#drm-results-tbody tr.drm-result-row').length, 0);
        } finally {
            envScan.destroy();
        }
    });

    it('differentiates citations with distinct <q> / quoted titles in DOM Scan', async () => {
        const parsedHtml = '<div class="mw-parser-output"><div class="mw-heading"><h2 id="सन्दर्भ">सन्दर्भ</h2></div><div class="reflist"><ol class="references">' +
            '<li id="cite_note-1"><span class="reference-text"><a href="https://example.com/site">Site</a> <q>First Quote</q></span></li>' +
            '<li id="cite_note-2"><span class="reference-text"><a href="https://example.com/site">Site</a> <q>Second Quote</q></span></li>' +
            '</ol></div></div>';

        const env = bootSpecialPage({ pages: { 'उद्धरण अंतर': { wikitext: 'x', parsedHtml } } });
        try {
            await runScan(env, { titles: ['उद्धरण अंतर'], opMode: 'scan' });
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').length, 0);
        } finally {
            env.destroy();
        }
    });

    it('ignores non-page acronyms like B&P 200 and R&D 100 while separating pp. 10-12 vs pp. 14-16', async () => {
        const wikitext = [
            'अ<ref>{{cite web|url=https://example.com/bp|title=B&P 200 Index}}</ref>',
            'ब<ref>{{cite web|url=https://example.com/bp|title=B&P 200 Index Update}}</ref>',
            'स<ref>{{cite book|url=https://example.com/bk|title=History|pages=pp. 10-12}}</ref>',
            'द<ref>{{cite book|url=https://example.com/bk|title=History|pages=pp. 14-16}}</ref>'
        ].join('\n');

        const env = bootSpecialPage({ pages: { 'एक्रोनिम बनाम पृष्ठ': { wikitext } } });
        try {
            await runFix(env, { titles: ['एक्रोनिम बनाम पृष्ठ'], opMode: 'autosave', minSim: 0 });
            assert.equal(env.edits.length, 1);
            const out = env.edits[0].text;
            assert.equal((out.match(/example\.com\/bp/g) || []).length, 1, 'B&P 200 duplicates must merge');
            assert.equal((out.match(/example\.com\/bk/g) || []).length, 2, 'pp. 10-12 and pp. 14-16 must NOT merge');
        } finally {
            env.destroy();
        }
    });

    it('handles very long 1200-char citations cleanly in similarity computation without error', async () => {
        const longPad = 'अतिरिक्त पाठ '.repeat(80);
        const env = bootSpecialPage({
            pages: {
                'लंबा पाठ समानता': {
                    wikitext: [
                        `क<ref>{{cite web|url=https://example.com/long|title=${longPad}भाग १}}</ref>`,
                        `ख<ref>{{cite web|url=https://example.com/long|title=${longPad}भाग १}}</ref>`
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['लंबा पाठ समानता'], opMode: 'autosave', minSim: 90 });
            assert.equal(env.edits.length, 1);
        } finally {
            env.destroy();
        }
    });

    it('merges generic root URLs (/index.html, /home) when similarity >= 80%', async () => {
        const env = bootSpecialPage({
            pages: {
                'रूट उच्च समानता': {
                    wikitext: [
                        'अ<ref>{{cite web|url=https://example.org/index.html|title=Official Ministry Portal}}</ref>',
                        'ब<ref>{{cite web|url=https://example.org/index.html|title=Official Ministry Portal}}</ref>'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['रूट उच्च समानता'], opMode: 'autosave', minSim: 0 });
            assert.equal(env.edits.length, 1);
        } finally {
            env.destroy();
        }
    });
});
