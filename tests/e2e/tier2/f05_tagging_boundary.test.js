'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootSpecialPage, runScan, runFix } = require('../harness/e2eHelpers');

describe('Tier 2 — F5: Maintenance Tagging Boundary & Corner Tests', () => {
    it('fails gracefully when wikitext lacks a references section heading', async () => {
        const env = bootSpecialPage({
            pages: {
                'शीर्षक हीन': {
                    wikitext: 'अ<ref>https://example.com/nohead</ref> ब<ref>https://example.com/nohead</ref>\n{{Reflist}}'
                }
            }
        });
        try {
            await runScan(env, { titles: ['शीर्षक हीन'], opMode: 'autotag' });
            assert.equal(env.edits.length, 0);
            const log = env.$('#drm-log').text();
            assert.equal(log.includes('undefined'), false);
            assert.match(log, /शीर्षक|सन्दर्भ/);
        } finally {
            env.destroy();
        }
    });

    it('ignores {{Duplicated citations}} inside HTML comments and <nowiki> when checking if already tagged', async () => {
        const env = bootSpecialPage({
            pages: {
                'टिप्पणी में साँचा': {
                    wikitext: [
                        'अ<ref>https://example.com/t</ref> ब<ref>https://example.com/t</ref>',
                        '<!-- {{Duplicated citations}} -->',
                        '<nowiki>{{Duplicated citations}}</nowiki>',
                        '== सन्दर्भ ==',
                        '{{Reflist}}'
                    ].join('\n')
                }
            }
        });
        try {
            await runScan(env, { titles: ['टिप्पणी में साँचा'], opMode: 'autotag' });
            assert.equal(env.edits.length, 1, 'Commented/<nowiki> template must not block real maintenance tagging');
            assert.match(env.edits[0].text, /== सन्दर्भ ==\s*\n\{\{Duplicated citations\|/);
        } finally {
            env.destroy();
        }
    });

    it('preserves $&, $1, $$, $\' special dollar patterns in article text when inserting template', async () => {
        const dollarText = 'मूल्य $& और $1 तथा $$\' सुरक्षित हैं।';
        const env = bootSpecialPage({
            pages: {
                'डॉलर चिह्न': {
                    wikitext: `${dollarText}<ref>https://example.com/dl</ref> और<ref>https://example.com/dl</ref>\n== सन्दर्भ ==\n{{Reflist}}`
                }
            }
        });
        try {
            await runScan(env, { titles: ['डॉलर चिह्न'], opMode: 'autotag' });
            assert.equal(env.edits.length, 1);
            assert.ok(env.edits[0].text.includes(dollarText), 'Special $ sequences must not be corrupted');
        } finally {
            env.destroy();
        }
    });

    it('escapes pipes and braces across multiple duplicate URLs in |reason=', async () => {
        const u1 = 'https://example.com/a|1';
        const u2 = 'https://example.com/b={{2}}';
        const env = bootSpecialPage({
            pages: {
                'बहु विशेष URL': {
                    wikitext: 'dummy',
                    parsedHtml: '<div class="mw-parser-output"><div class="mw-heading"><h2 id="सन्दर्भ">सन्दर्भ</h2></div><div class="reflist"><ol class="references">' +
                        `<li id="cite_note-1"><span class="reference-text"><a href="${u1}">U1</a></span></li>` +
                        `<li id="cite_note-2"><span class="reference-text"><a href="${u1}">U1</a></span></li>` +
                        `<li id="cite_note-3"><span class="reference-text"><a href="${u2}">U2</a></span></li>` +
                        `<li id="cite_note-4"><span class="reference-text"><a href="${u2}">U2</a></span></li>` +
                        '</ol></div></div>'
                }
            }
        });
        // Add valid wikitext with heading so tag edit succeeds
        env.pages.get('बहु विशेष URL').wikitext = 'अ\n== सन्दर्भ ==\n{{Reflist}}';
        try {
            await runScan(env, { titles: ['बहु विशेष URL'], opMode: 'autotag' });
            assert.equal(env.edits.length, 1);
            const edited = env.edits[0].text;
            assert.equal(edited.includes('|1'), false);
            assert.equal(edited.includes('{{2}}'), false);
        } finally {
            env.destroy();
        }
    });

    it('removes Hindi and Template-namespace alias templates ({{dupiref}}, {{डुप्लिकेट सन्दर्भ}}, {{Template:Duplicated_citations}})', async () => {
        const env = bootSpecialPage({
            pages: {
                'उपनाम १': { wikitext: 'अ<ref>https://example.com/1</ref> ब<ref>https://example.com/1</ref>\n== सन्दर्भ ==\n{{dupiref}}\n{{Reflist}}' },
                'उपनाम २': { wikitext: 'अ<ref>https://example.com/2</ref> ब<ref>https://example.com/2</ref>\n== सन्दर्भ ==\n{{डुप्लिकेट सन्दर्भ|date=2025}}\n{{Reflist}}' },
                'उपनाम ३': { wikitext: 'अ<ref>https://example.com/3</ref> ब<ref>https://example.com/3</ref>\n== सन्दर्भ ==\n{{Template:Duplicated_citations}}\n{{Reflist}}' }
            }
        });
        try {
            await runFix(env, { titles: ['उपनाम १', 'उपनाम २', 'उपनाम ३'], opMode: 'autosave', removeTpl: true });
            assert.equal(env.edits.length, 3);
            assert.equal(/dupiref/i.test(env.edits[0].text), false);
            assert.equal(/डुप्लिकेट सन्दर्भ/.test(env.edits[1].text), false);
            assert.equal(/Duplicated_citations/i.test(env.edits[2].text), false);
        } finally {
            env.destroy();
        }
    });
});
