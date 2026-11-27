'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootSpecialPage, runFix, runScan } = require('../harness/e2eHelpers');

describe('Tier 1 — F9: Differentiation & Similarity', () => {
    it('treats Devanagari page numbers (पृ. १२ vs पृ. १५, पृष्ठ ४५ vs ४६) as distinct in Fix and Scan', async () => {
        const wikitext = [
            'क<ref>{{cite book|url=https://example.com/book|title=इतिहास|page=पृ. १२}}</ref>',
            'ख<ref>{{cite book|url=https://example.com/book|title=इतिहास|page=पृ. १५}}</ref>',
            '== सन्दर्भ ==',
            '{{Reflist}}'
        ].join('\n');
        const parsedHtml = '<div class="mw-parser-output"><div class="mw-heading"><h2 id="सन्दर्भ">सन्दर्भ</h2></div><div class="reflist"><ol class="references">' +
            '<li id="cite_note-1"><span class="reference-text"><a href="https://example.com/book">इतिहास</a> पृ. १२</span></li>' +
            '<li id="cite_note-2"><span class="reference-text"><a href="https://example.com/book">इतिहास</a> पृ. १५</span></li>' +
            '</ol></div></div>';

        const envFix = bootSpecialPage({ pages: { 'देवनागरी पृष्ठ': { wikitext, parsedHtml } } });
        try {
            await runFix(envFix, { titles: ['देवनागरी पृष्ठ'], opMode: 'autosave' });
            assert.equal(envFix.edits.length, 0, 'Different Devanagari page citations must NOT merge');
        } finally {
            envFix.destroy();
        }

        const envScan = bootSpecialPage({ pages: { 'देवनागरी पृष्ठ': { wikitext, parsedHtml } } });
        try {
            await runScan(envScan, { titles: ['देवनागरी पृष्ठ'], opMode: 'scan' });
            assert.equal(envScan.$('#drm-results-tbody tr.drm-result-row').length, 0, 'Different Devanagari page citations must NOT be flagged');
        } finally {
            envScan.destroy();
        }
    });

    it('does not falsely match "S&P 500" as a page mention so real duplicates are caught', async () => {
        const wikitext = [
            'क<ref>{{cite web|url=https://finance.example.com/sp|title=S&P 500 Report}}</ref>',
            'ख<ref>{{cite web|url=https://finance.example.com/sp|title=S&P 500 Report Q2}}</ref>',
            '== सन्दर्भ ==',
            '{{Reflist}}'
        ].join('\n');
        const parsedHtml = '<div class="mw-parser-output"><div class="mw-heading"><h2 id="सन्दर्भ">सन्दर्भ</h2></div><div class="reflist"><ol class="references">' +
            '<li id="cite_note-1"><span class="reference-text"><a href="https://finance.example.com/sp">S&amp;P 500 Report</a></span></li>' +
            '<li id="cite_note-2"><span class="reference-text"><a href="https://finance.example.com/sp">S&amp;P 500 Report Q2</a></span></li>' +
            '</ol></div></div>';

        const envFix = bootSpecialPage({ pages: { 'वित्त लेख': { wikitext, parsedHtml } } });
        try {
            await runFix(envFix, { titles: ['वित्त लेख'], opMode: 'autosave', minSim: 0 });
            assert.equal(envFix.edits.length, 1, 'S&P 500 must not trigger false page-number differentiation');
        } finally {
            envFix.destroy();
        }

        const envScan = bootSpecialPage({ pages: { 'वित्त लेख': { wikitext, parsedHtml } } });
        try {
            await runScan(envScan, { titles: ['वित्त लेख'], opMode: 'scan', minSim: 0 });
            assert.equal(envScan.$('#drm-results-tbody tr.drm-result-row').length, 1);
        } finally {
            envScan.destroy();
        }
    });

    it('parses balanced nested {{...}} and [[...]] inside |quote= and |pages= without breaking on inner pipes', async () => {
        const wikitext = [
            'क<ref>{{cite web|url=https://example.com/doc|quote=यह {{lang|en|First | Quote}} है}}</ref>',
            'ख<ref>{{cite web|url=https://example.com/doc|quote=यह {{lang|en|Second | Quote}} है}}</ref>',
            'ग<ref>{{cite book|url=https://example.com/bk|pages=[[पृष्ठ|10]]}}</ref>',
            'घ<ref>{{cite book|url=https://example.com/bk|pages=[[पृष्ठ|20]]}}</ref>',
            '== सन्दर्भ ==',
            '{{Reflist}}'
        ].join('\n');

        const env = bootSpecialPage({ pages: { 'नेस्टेड पैरामीटर': { wikitext } } });
        try {
            await runFix(env, { titles: ['नेस्टेड पैरामीटर'], opMode: 'autosave', minSim: 0 });
            assert.equal(env.edits.length, 0, 'Differing nested |quote= and |pages= values must prevent merging');
        } finally {
            env.destroy();
        }
    });

    it('never merges shorthand back-references like Ibid., वही, तदेव', async () => {
        const env = bootSpecialPage({
            pages: {
                'संक्षिप्त सन्दर्भ': {
                    wikitext: [
                        'अ<ref>Ibid.</ref> ब<ref>Ibid.</ref>',
                        'स<ref>वही</ref> द<ref>वही</ref>',
                        'य<ref>तदेव</ref> र<ref>तदेव</ref>',
                        '== सन्दर्भ ==',
                        '{{Reflist}}'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['संक्षिप्त सन्दर्भ'], opMode: 'autosave' });
            assert.equal(env.edits.length, 0, 'Shorthand back-refs must never be merged');
        } finally {
            env.destroy();
        }
    });

    it('enforces >= 80% similarity on generic root URLs even when minSim is 0', async () => {
        const env = bootSpecialPage({
            pages: {
                'रूट डोमेन': {
                    wikitext: [
                        'क<ref>{{cite web|url=https://example.com/|title=Completely Different First Article About History}}</ref>',
                        'ख<ref>{{cite web|url=https://example.com/|title=Second Unrelated Biology Reference Page}}</ref>',
                        '== सन्दर्भ ==',
                        '{{Reflist}}'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['रूट डोमेन'], opMode: 'autosave', minSim: 0 });
            assert.equal(env.edits.length, 0, 'Generic root URLs with low text similarity must not merge at minSim=0');
        } finally {
            env.destroy();
        }
    });
});
