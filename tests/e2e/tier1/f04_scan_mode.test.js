'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootSpecialPage, runScan } = require('../harness/e2eHelpers');

describe('Tier 1 — F4: Scan Mode, Cache Invalidation, Autotag & Report', () => {
    it('scans pages, renders duplicate rows, and exposes Tag All & Copy Report buttons', async () => {
        const env = bootSpecialPage({
            pages: {
                'परीक्षण लेख': {
                    wikitext: 'अ<ref>https://example.com/news</ref> ब<ref>https://example.com/news</ref>\n== सन्दर्भ ==\n{{Reflist}}'
                }
            }
        });
        try {
            await runScan(env, { titles: ['परीक्षण लेख'], opMode: 'scan' });

            const rows = env.$('#drm-results-tbody tr.drm-result-row');
            assert.equal(rows.length, 1);
            assert.equal(rows.attr('data-title'), 'परीक्षण लेख');
            assert.equal(rows.attr('data-done'), '0');
            assert.equal(env.$('#drm-tag-all-btn').is(':visible'), true);
            assert.equal(env.$('#drm-copy-report-btn').is(':visible'), true);
        } finally {
            env.destroy();
        }
    });

    it('invalidates scanResultsStore cache when #drm-min-sim changes', async () => {
        const env = bootSpecialPage({
            pages: {
                'समानता लेख': {
                    wikitext: 'dummy',
                    parsedHtml: '<div class="mw-parser-output"><div class="mw-heading"><h2 id="सन्दर्भ">सन्दर्भ</h2></div><div class="reflist"><ol class="references">' +
                        '<li id="cite_note-1"><span class="reference-text"><a href="https://example.com/report">Report</a> Alpha Beta Gamma Delta</span></li>' +
                        '<li id="cite_note-2"><span class="reference-text"><a href="https://example.com/report">Report</a> Completely Different Long Citation Text Here</span></li>' +
                        '</ol></div></div>'
                }
            }
        });
        try {
            // First scan at 0% similarity -> detected
            await runScan(env, { titles: ['समानता लेख'], minSim: 0, keepOnlyDups: false });
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').length, 1);

            const parseCallsAfterFirst = env.apiCalls.filter((c) => c.params.action === 'parse').length;
            assert.equal(parseCallsAfterFirst, 1);

            // Change minSim to 90% -> must invalidate cache and re-parse, finding 0 duplicates
            env.$('#drm-results-tbody').empty();
            await runScan(env, { titles: ['समानता लेख'], minSim: 90, keepOnlyDups: false });

            const parseCallsAfterSecond = env.apiCalls.filter((c) => c.params.action === 'parse').length;
            assert.equal(parseCallsAfterSecond, 2, 'Changing #drm-min-sim must invalidate scan cache and re-fetch');
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').length, 0);
        } finally {
            env.destroy();
        }
    });

    it('skips tagged and GA/FA articles when skipTagged is checked, and scans them when unchecked', async () => {
        const pages = {
            'निर्वाचित लेख १': {
                wikitext: 'अ<ref>https://example.com/a</ref> ब<ref>https://example.com/a</ref>',
                categories: ['श्रेणी:निर्वाचित लेख']
            }
        };

        const envSkip = bootSpecialPage({ pages });
        try {
            await runScan(envSkip, { titles: ['निर्वाचित लेख १'], skipTagged: true });
            assert.equal(envSkip.$('#drm-results-tbody tr.drm-result-row').length, 0);
            assert.match(envSkip.$('#drm-input-b').val(), /निर्वाचित लेख १/);
        } finally {
            envSkip.destroy();
        }

        const envInclude = bootSpecialPage({ pages });
        try {
            await runScan(envInclude, { titles: ['निर्वाचित लेख १'], skipTagged: false });
            const row = envInclude.$('#drm-results-tbody tr.drm-result-row[data-title="निर्वाचित लेख १"]');
            assert.equal(row.length, 1);
        } finally {
            envInclude.destroy();
        }
    });

    it('autotag mode automatically adds {{Duplicated citations}} via action=edit and moves page to Box 2B', async () => {
        const env = bootSpecialPage({
            pages: {
                'टैग योग्य लेख': {
                    wikitext: 'अ<ref>https://example.com/dup</ref> ब<ref>https://example.com/dup</ref>\n\n== सन्दर्भ ==\n{{Reflist}}'
                }
            }
        });
        try {
            await runScan(env, { titles: ['टैग योग्य लेख'], opMode: 'autotag' });

            assert.equal(env.edits.length, 1);
            assert.equal(env.edits[0].title, 'टैग योग्य लेख');
            assert.match(env.edits[0].text, /\{\{Duplicated citations\|/);
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row[data-title="टैग योग्य लेख"]').attr('data-done'), '1');
            assert.match(env.$('#drm-input-b').val(), /टैग योग्य लेख/);
            assert.equal(env.$('#drm-input-a').val().trim(), '');
        } finally {
            env.destroy();
        }
    });

    it('copies formatted wikitext report to clipboard via #drm-copy-report-btn', async () => {
        const env = bootSpecialPage({
            pages: {
                'प्रतिवेदन लेख': {
                    wikitext: 'अ<ref>https://example.com/r</ref> ब<ref>https://example.com/r</ref>\n== सन्दर्भ ==\n{{Reflist}}'
                }
            }
        });
        try {
            await runScan(env, { titles: ['प्रतिवेदन लेख'], opMode: 'scan' });
            env.$('#drm-copy-report-btn').trigger('click');
            await env.flush();

            assert.equal(env.clipboardWrites.length, 1);
            assert.match(env.clipboardWrites[0], /== द्विरुक्त सन्दर्भों वाले लेख ==/);
            assert.match(env.clipboardWrites[0], /\[\[प्रतिवेदन लेख\]\]/);
        } finally {
            env.destroy();
        }
    });

    it('tags all pending rows sequentially when #drm-tag-all-btn is clicked', async () => {
        const env = bootSpecialPage({
            pages: {
                'लेख क': { wikitext: 'अ<ref>https://example.com/1</ref> ब<ref>https://example.com/1</ref>\n== सन्दर्भ ==\n{{Reflist}}' },
                'लेख ख': { wikitext: 'अ<ref>https://example.com/2</ref> ब<ref>https://example.com/2</ref>\n== सन्दर्भ ==\n{{Reflist}}' }
            }
        });
        try {
            await runScan(env, { titles: ['लेख क', 'लेख ख'], opMode: 'scan' });
            assert.equal(env.$('#drm-results-tbody .drm-single-tag-btn').length, 2);

            env.$('#drm-tag-all-btn').trigger('click');
            await env.waitFor(() => env.edits.length === 2 && !env.$('#drm-stop-btn').is(':visible'));
            await env.flush();

            assert.deepEqual(env.edits.map((e) => e.title), ['लेख क', 'लेख ख']);
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row[data-done="1"]').length, 2);
        } finally {
            env.destroy();
        }
    });
});
