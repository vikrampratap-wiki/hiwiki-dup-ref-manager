'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootSpecialPage, runPrefilter } = require('../harness/e2eHelpers');

describe('Tier 1 — F3: Prefilter (wikitext_fast & exact_parallel)', () => {
    it('wikitext_fast retains pages with repeated external URLs and moves clean pages to Box 2B', async () => {
        const env = bootSpecialPage({
            pages: {
                'द्विरुक्त लेख': {
                    wikitext: 'अ<ref>https://news.example.org/item1</ref> ब<ref>https://news.example.org/item1</ref>'
                },
                'स्वच्छ लेख': {
                    wikitext: 'अ<ref>https://news.example.org/a</ref> ब<ref>https://news.example.org/b</ref>'
                },
                'एक सन्दर्भ लेख': {
                    wikitext: 'अ<ref>https://news.example.org/only</ref>'
                }
            }
        });
        try {
            await runPrefilter(env, {
                titles: ['द्विरुक्त लेख', 'स्वच्छ लेख', 'एक सन्दर्भ लेख'],
                filterType: 'wikitext_fast'
            });

            assert.equal(env.$('#drm-input-a').val().trim(), 'द्विरुक्त लेख');
            const boxB = env.$('#drm-input-b').val();
            assert.match(boxB, /स्वच्छ लेख/);
            assert.match(boxB, /एक सन्दर्भ लेख/);
        } finally {
            env.destroy();
        }
    });

    it('exact_parallel performs Stage 1 batch query + Stage 2 parse and renders duplicate table rows', async () => {
        const env = bootSpecialPage({
            pages: {
                'सन्दर्भ दोहराव': {
                    wikitext: 'प<ref>https://example.com/dup</ref> फ<ref>https://example.com/dup</ref>\n== सन्दर्भ ==\n{{Reflist}}'
                },
                'साफ़ पृष्ठ': {
                    wikitext: 'प<ref>https://example.com/u1</ref> फ<ref>https://example.com/u2</ref>\n== सन्दर्भ ==\n{{Reflist}}'
                }
            }
        });
        try {
            await runPrefilter(env, {
                titles: ['सन्दर्भ दोहराव', 'साफ़ पृष्ठ'],
                filterType: 'exact_parallel'
            });

            assert.equal(env.$('#drm-input-a').val().trim(), 'सन्दर्भ दोहराव');
            assert.match(env.$('#drm-input-b').val(), /साफ़ पृष्ठ/);
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row[data-title="सन्दर्भ दोहराव"]').length, 1);
            assert.ok(env.apiCalls.some((c) => c.params.action === 'parse' && c.params.page === 'सन्दर्भ दोहराव'));
        } finally {
            env.destroy();
        }
    });

    it('exact_parallel sends pages with identifier params (doi/isbn) to Stage 2 verification', async () => {
        const env = bootSpecialPage({
            pages: {
                'डीओआई लेख': {
                    wikitext: 'अ<ref>{{cite journal|title=Study|doi=10.1000/abc}}</ref> ब<ref>{{cite journal|title=Study|doi=10.1000/abc}}</ref>',
                    parsedHtml: '<div class="mw-parser-output"><div class="mw-heading"><h2 id="सन्दर्भ">सन्दर्भ</h2></div><div class="reflist"><ol class="references"><li id="cite_note-1"><span class="reference-text">Study. doi:<a href="https://doi.org/10.1000/abc">10.1000/abc</a></span></li><li id="cite_note-2"><span class="reference-text">Study. doi:<a href="https://doi.org/10.1000/abc">10.1000/abc</a></span></li></ol></div></div>'
                }
            }
        });
        try {
            await runPrefilter(env, {
                titles: ['डीओआई लेख'],
                filterType: 'exact_parallel'
            });

            assert.equal(env.$('#drm-input-a').val().trim(), 'डीओआई लेख');
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row[data-title="डीओआई लेख"]').length, 1);
        } finally {
            env.destroy();
        }
    });

    it('preserves untested remaining pages in Box 2A when Stop is clicked mid-prefilter', async () => {
        const pages = {};
        const titles = [];
        // Create 30 pages so Stage 1 takes 2 batches (25 + 5)
        for (let i = 1; i <= 30; i++) {
            const t = `लेख ${String(i).padStart(2, '0')}`;
            titles.push(t);
            pages[t] = {
                wikitext: i === 1
                    ? 'अ<ref>https://example.com/same</ref> ब<ref>https://example.com/same</ref>'
                    : `अ<ref>https://example.com/u${i}</ref>`
            };
        }

        let batchCount = 0;
        const env = bootSpecialPage({
            pages,
            apiDelayMs: 15,
            apiFault: (method, params) => {
                if (params.action === 'query' && params.titles) {
                    batchCount++;
                }
                return null;
            }
        });
        try {
            env.$('#drm-input-a').val(titles.join('\n')).trigger('input');
            env.$('#drm-filter-type').val('wikitext_fast').trigger('change');
            env.$('#drm-prefilter-btn').trigger('click');

            // Wait until first batch finishes, then click Stop before second batch
            await env.waitFor(() => batchCount >= 1 && env.$('#drm-stop-btn').is(':visible'));
            env.$('#drm-stop-btn').trigger('click');
            await env.waitFor(() => !env.$('#drm-prefilter-btn').prop('disabled'));
            await env.flush();

            const remainingA = env.$('#drm-input-a').val().split('\n').filter(Boolean);
            assert.ok(remainingA.includes('लेख 01'), 'Confirmed duplicate from batch 1 must remain in Box 2A');
            assert.ok(remainingA.includes('लेख 30'), 'Untested page from batch 2 must be preserved in Box 2A after Stop');
        } finally {
            env.destroy();
        }
    });

    it('updates progress stats counters accurately during prefilter', async () => {
        const env = bootSpecialPage({
            pages: {
                'पृष्ठ ए': { wikitext: 'अ<ref>https://example.com/1</ref> ब<ref>https://example.com/1</ref>' },
                'पृष्ठ बी': { wikitext: 'अ<ref>https://example.com/2</ref>' }
            }
        });
        try {
            await runPrefilter(env, {
                titles: ['पृष्ठ ए', 'पृष्ठ बी'],
                filterType: 'wikitext_fast'
            });

            assert.equal(env.$('#drm-stat-total').text(), '2');
            assert.equal(env.$('#drm-stat-done').text(), '2');
            assert.equal(env.$('#drm-stat-found').text(), '1');
            assert.equal(env.$('#drm-stat-clean').text(), '1');
            assert.equal(env.$('#drm-stat-percent').text(), '100%');
        } finally {
            env.destroy();
        }
    });
});
