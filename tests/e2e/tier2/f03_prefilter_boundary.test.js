'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootSpecialPage, runPrefilter } = require('../harness/e2eHelpers');

describe('Tier 2 — F3: Prefilter Boundary, Fault & Negative Tests', () => {
    it('warns and makes zero API calls when prefilter is started with empty Box 2A', async () => {
        const env = bootSpecialPage();
        try {
            env.$('#drm-input-a').val('').trigger('input');
            env.$('#drm-prefilter-btn').trigger('click');
            await env.flush();
            assert.equal(env.apiCalls.length, 0);
            assert.ok(env.notifications.some((n) => n.options.type === 'warn'));
        } finally {
            env.destroy();
        }
    });

    it('does not silently drop pages when a Stage 1 batch query fails in wikitext_fast mode', async () => {
        const env = bootSpecialPage({
            pages: {
                'बैच विफल १': { wikitext: 'अ<ref>https://example.com/a</ref> ब<ref>https://example.com/a</ref>' },
                'बैच विफल २': { wikitext: 'अ<ref>https://example.com/b</ref>' }
            },
            apiFault: (method, params) => {
                if (params.action === 'query' && params.titles) {
                    return { error: { code: 'internal_api_error', info: 'Temporary DB error' } };
                }
                return null;
            }
        });
        try {
            await runPrefilter(env, {
                titles: ['बैच विफल १', 'बैच विफल २'],
                filterType: 'wikitext_fast'
            });
            const boxA = env.$('#drm-input-a').val().split('\n').filter(Boolean);
            assert.deepEqual(boxA, ['बैच विफल १', 'बैच विफल २'], 'Failed batch pages must remain preserved in Box 2A');
        } finally {
            env.destroy();
        }
    });

    it('falls back to Stage 2 parse when Stage 1 batch query fails in exact_parallel mode', async () => {
        const env = bootSpecialPage({
            pages: {
                'फॉलबैक लेख': { wikitext: 'अ<ref>https://example.com/fb</ref> ब<ref>https://example.com/fb</ref>' }
            },
            apiFault: (method, params) => {
                if (params.action === 'query' && params.titles) {
                    return 'http';
                }
                return null;
            }
        });
        try {
            await runPrefilter(env, {
                titles: ['फॉलबैक लेख'],
                filterType: 'exact_parallel'
            });
            assert.equal(env.$('#drm-input-a').val().trim(), 'फॉलबैक लेख');
            assert.ok(env.apiCalls.some((c) => c.params.action === 'parse' && c.params.page === 'फॉलबैक लेख'));
        } finally {
            env.destroy();
        }
    });

    it('moves missing pages to Box 2B during prefilter without throwing', async () => {
        const env = bootSpecialPage({
            pages: {
                'अनुपस्थित पृष्ठ': { missing: true },
                'उपस्थित द्विरुक्त': { wikitext: 'अ<ref>https://example.com/ok</ref> ब<ref>https://example.com/ok</ref>' }
            }
        });
        try {
            await runPrefilter(env, {
                titles: ['अनुपस्थित पृष्ठ', 'उपस्थित द्विरुक्त'],
                filterType: 'wikitext_fast'
            });
            assert.equal(env.$('#drm-input-a').val().trim(), 'उपस्थित द्विरुक्त');
            assert.match(env.$('#drm-input-b').val(), /अनुपस्थित पृष्ठ/);
        } finally {
            env.destroy();
        }
    });

    it('preserves candidate in Box 2A if Stage 2 parse rejects on that single candidate', async () => {
        const env = bootSpecialPage({
            pages: {
                'पार्स त्रुटि': { wikitext: 'अ<ref>https://example.com/p</ref> ब<ref>https://example.com/p</ref>' }
            },
            apiFault: (method, params) => {
                if (params.action === 'parse' && params.page === 'पार्स त्रुटि') {
                    return { error: { code: 'parseerror', info: 'Parsoid timeout' } };
                }
                return null;
            }
        });
        try {
            await runPrefilter(env, {
                titles: ['पार्स त्रुटि'],
                filterType: 'exact_parallel'
            });
            assert.equal(env.$('#drm-input-a').val().trim(), 'पार्स त्रुटि');
        } finally {
            env.destroy();
        }
    });
});
