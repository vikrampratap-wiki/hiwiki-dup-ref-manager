'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootSpecialPage, runFix } = require('../harness/e2eHelpers');

describe('Tier 2 — F12: MediaWiki API Reliability Boundary & Negative Tests', () => {
    it('guards user source fetch when wgUserName is null and input is empty', async () => {
        const env = bootSpecialPage({ config: { wgUserName: null } });
        try {
            env.$('#drm-source-type').val('user').trigger('change');
            assert.equal(env.$('#drm-source-input').val(), '');
            env.$('#drm-fetch-btn').trigger('click');
            await env.flush();
            assert.equal(env.apiCalls.length, 0);
            assert.ok(env.notifications.some((n) => n.options.type === 'warn'));
        } finally {
            env.destroy();
        }
    });

    it('requires non-empty input for cat, transclude, and backlinks sources before calling API', async () => {
        const env = bootSpecialPage();
        try {
            for (const src of ['cat', 'transclude', 'backlinks']) {
                env.$('#drm-source-type').val(src).trigger('change');
                env.$('#drm-source-input').val('   ');
                env.$('#drm-fetch-btn').trigger('click');
                await env.flush();
            }
            assert.equal(env.apiCalls.length, 0);
        } finally {
            env.destroy();
        }
    });

    it('handles missing page during Fix Mode and continues fixing subsequent pages', async () => {
        const env = bootSpecialPage({
            pages: {
                'ग़ायब पृष्ठ': { missing: true },
                'वैध पृष्ठ': { wikitext: 'अ<ref>https://example.com/v</ref> ब<ref>https://example.com/v</ref>' }
            }
        });
        try {
            await runFix(env, { titles: ['ग़ायब पृष्ठ', 'वैध पृष्ठ'], opMode: 'autosave' });
            assert.equal(env.edits.length, 1);
            assert.equal(env.edits[0].title, 'वैध पृष्ठ');
            assert.match(env.$('#drm-input-b').val(), /ग़ायब पृष्ठ/);
        } finally {
            env.destroy();
        }
    });

    it('handles action=compare API failure cleanly, re-enables button, and formats error without undefined', async () => {
        const env = bootSpecialPage({
            pages: {
                'अंतर त्रुटि': { wikitext: 'अ<ref>https://example.com/cmp</ref> ब<ref>https://example.com/cmp</ref>' }
            },
            apiFault: (method, params) => {
                if (params.action === 'compare') {
                    return { error: { code: 'nosuchrevid', info: 'संशोधन अनुपलब्ध' } };
                }
                return null;
            }
        });
        try {
            await runFix(env, { titles: ['अंतर त्रुटि'], opMode: 'review' });
            const btn = env.$('.drm-diff-preview-btn');
            btn.trigger('click');
            await env.waitFor(() => env.notifications.some((n) => n.options.type === 'error'));
            await env.flush();

            assert.equal(btn.prop('disabled'), false, 'Preview button must re-enable after compare error');
            const errMsg = String(env.notifications.find((n) => n.options.type === 'error').message);
            assert.equal(errMsg.includes('undefined'), false);
            assert.equal(errMsg.includes('[object Object]'), false);
            assert.match(errMsg, /संशोधन अनुपलब्ध/);
        } finally {
            env.destroy();
        }
    });

    it('handles allpages pagination when no apprefix is provided and ends cleanly when continue is absent', async () => {
        const env = bootSpecialPage({
            lists: {
                allpages: ['क', 'ख', 'ग']
            }
        });
        try {
            env.$('#drm-source-type').val('allpages').trigger('change');
            env.$('#drm-source-input').val('');
            env.$('#drm-limit').html('<option value="2" selected>2</option>').val('2');

            env.$('#drm-fetch-btn').trigger('click');
            await env.waitFor(() => env.$('#drm-count-a').text() === '2');

            env.$('#drm-fetch-btn').trigger('click');
            await env.waitFor(() => env.$('#drm-count-a').text() === '3');

            const calls = env.apiCalls.filter((c) => c.params.list === 'allpages');
            assert.equal(calls.length, 2);
            assert.equal(calls[0].params.apprefix, undefined);
            assert.equal(calls[1].params.apprefix, undefined);
        } finally {
            env.destroy();
        }
    });
});
