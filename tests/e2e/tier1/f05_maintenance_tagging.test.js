'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootSpecialPage, runScan, runFix } = require('../harness/e2eHelpers');

describe('Tier 1 — F5: Maintenance Tagging & Template Alias Support', () => {
    it('inserts {{Duplicated citations|reason=...|date=...}} below == सन्दर्भ ==', async () => {
        const env = bootSpecialPage({
            pages: {
                'साँचा परीक्षण': {
                    wikitext: 'वाक्य<ref>https://example.com/a</ref> दूसरा<ref>https://example.com/a</ref>\n\n== सन्दर्भ ==\n{{Reflist}}'
                }
            }
        });
        try {
            await runScan(env, { titles: ['साँचा परीक्षण'], opMode: 'autotag' });
            assert.equal(env.edits.length, 1);
            const edited = env.edits[0].text;
            assert.match(edited, /== सन्दर्भ ==\s*\n\{\{Duplicated citations\|reason=.*\|date=.*\}\}\n\{\{Reflist\}\}/s);
            assert.match(env.edits[0].summary, /Duplicated citations/);
        } finally {
            env.destroy();
        }
    });

    it('detects headings with trailing HTML comments like == सन्दर्भ == <!-- टिप्पणी -->', async () => {
        const env = bootSpecialPage({
            pages: {
                'टिप्पणी शीर्षक': {
                    wikitext: 'क<ref>https://example.com/c</ref> ख<ref>https://example.com/c</ref>\n\n== सन्दर्भ == <!-- यहाँ टिप्पणी -->\n{{Reflist}}'
                }
            }
        });
        try {
            await runScan(env, { titles: ['टिप्पणी शीर्षक'], opMode: 'autotag' });
            assert.equal(env.edits.length, 1);
            const edited = env.edits[0].text;
            assert.match(edited, /== सन्दर्भ == <!-- यहाँ टिप्पणी -->\s*\n\{\{Duplicated citations\|/);
        } finally {
            env.destroy();
        }
    });

    it('escapes template-breaking characters (|, {{, }}) inside duplicate URLs in |reason=', async () => {
        const trickyUrl = 'https://example.com/path?a=1|b={{x}}';
        const env = bootSpecialPage({
            pages: {
                'विशेष वर्ण URL': {
                    wikitext: `क<ref>${trickyUrl}</ref> ख<ref>${trickyUrl}</ref>\n== सन्दर्भ ==\n{{Reflist}}`,
                    parsedHtml: `<div class="mw-parser-output"><div class="mw-heading"><h2 id="सन्दर्भ">सन्दर्भ</h2></div><div class="reflist"><ol class="references">` +
                        `<li id="cite_note-1"><span class="reference-text"><a href="${trickyUrl}">Link 1</a></span></li>` +
                        `<li id="cite_note-2"><span class="reference-text"><a href="${trickyUrl}">Link 2</a></span></li>` +
                        `</ol></div></div>`
                }
            }
        });
        try {
            await runScan(env, { titles: ['विशेष वर्ण URL'], opMode: 'autotag' });
            assert.equal(env.edits.length, 1);
            const edited = env.edits[0].text;
            const tplStart = edited.indexOf('{{Duplicated citations|');
            assert.notEqual(tplStart, -1);
            const afterTpl = edited.slice(tplStart);
            // Raw unescaped {{x}} or |b= inside reason must be escaped so |date= remains a top-level param
            assert.equal(afterTpl.includes('|b={{x}}'), false, 'Raw unescaped | and {{}} must not appear inside |reason=');
            assert.match(afterTpl, /\|date=[^}]+\}\}/);
        } finally {
            env.destroy();
        }
    });

    it('removes underscore and namespace variants ({{Duplicated_citations}}, {{साँचा:Duplicated citations}}) when fixed', async () => {
        const env = bootSpecialPage({
            pages: {
                'साँचा विलोपन १': {
                    wikitext: 'अ<ref>https://example.com/1</ref> ब<ref>https://example.com/1</ref>\n== सन्दर्भ ==\n{{Duplicated_citations|date=नवम्बर 2026}}\n{{Reflist}}'
                },
                'साँचा विलोपन २': {
                    wikitext: 'अ<ref>https://example.com/2</ref> ब<ref>https://example.com/2</ref>\n== सन्दर्भ ==\n{{साँचा:Duplicated citations|reason=test}}\n{{Reflist}}'
                }
            }
        });
        try {
            await runFix(env, {
                titles: ['साँचा विलोपन १', 'साँचा विलोपन २'],
                opMode: 'autosave',
                removeTpl: true
            });
            assert.equal(env.edits.length, 2);
            assert.equal(/Duplicated_citations/i.test(env.edits[0].text), false);
            assert.equal(/Duplicated citations/i.test(env.edits[1].text), false);
        } finally {
            env.destroy();
        }
    });

    it('refuses to double-tag when {{Duplicated_citations}} or {{साँचा:Duplicated citations}} already exists in wikitext', async () => {
        const env = bootSpecialPage({
            pages: {
                'पूर्व टैग्ड': {
                    wikitext: 'अ<ref>https://example.com/z</ref> ब<ref>https://example.com/z</ref>\n== सन्दर्भ ==\n{{साँचा:Duplicated_citations}}\n{{Reflist}}',
                    categories: [] // Deliberately omit category to test wikitext template detection
                }
            }
        });
        try {
            await runScan(env, { titles: ['पूर्व टैग्ड'], opMode: 'autotag', skipTagged: false });
            assert.equal(env.edits.length, 0, 'Must not add a second maintenance template when alias already exists in wikitext');
        } finally {
            env.destroy();
        }
    });
});
