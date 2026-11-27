'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootSpecialPage, runScan } = require('../harness/e2eHelpers');

describe('Tier 2 — F4: Scan Mode Boundary & Negative Tests', () => {
    it('warns and makes zero API calls when Scan is started with empty Box 2A', async () => {
        const env = bootSpecialPage();
        try {
            env.$('#drm-input-a').val('   ').trigger('input');
            env.$('#drm-scan-start-btn').trigger('click');
            await env.flush();
            assert.equal(env.apiCalls.length, 0);
            assert.ok(env.notifications.some((n) => n.options.type === 'warn'));
        } finally {
            env.destroy();
        }
    });

    it('honors updated skipTagged=false on re-scan even if page was cached earlier', async () => {
        const env = bootSpecialPage({
            pages: {
                'मिश्रित टैग': {
                    wikitext: 'अ<ref>https://example.com/m</ref> ब<ref>https://example.com/m</ref>',
                    categories: ['श्रेणी:निर्वाचित लेख']
                }
            }
        });
        try {
            await runScan(env, { titles: ['मिश्रित टैग'], skipTagged: true, keepOnlyDups: false });
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').length, 0);

            await runScan(env, { titles: ['मिश्रित टैग'], skipTagged: false, keepOnlyDups: false });
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').length, 1);
        } finally {
            env.destroy();
        }
    });

    it('keeps clean pages in Box 2A when keepOnlyDups is unchecked', async () => {
        const env = bootSpecialPage({
            pages: {
                'स्वच्छ पृष्ठ': { wikitext: 'अ<ref>https://example.com/u1</ref> ब<ref>https://example.com/u2</ref>' }
            }
        });
        try {
            await runScan(env, { titles: ['स्वच्छ पृष्ठ'], keepOnlyDups: false });
            assert.equal(env.$('#drm-input-a').val().trim(), 'स्वच्छ पृष्ठ');
            assert.match(env.$('#drm-input-b').val(), /स्वच्छ पृष्ठ/);
        } finally {
            env.destroy();
        }
    });

    it('auto-clears done rows from results table during autotag when #drm-auto-clear-done is checked', async () => {
        const env = bootSpecialPage({
            pages: {
                'ऑटो क्लियर': {
                    wikitext: 'अ<ref>https://example.com/ac</ref> ब<ref>https://example.com/ac</ref>\n== सन्दर्भ ==\n{{Reflist}}'
                }
            }
        });
        try {
            env.$('#drm-auto-clear-done').prop('checked', true).trigger('change');
            await runScan(env, { titles: ['ऑटो क्लियर'], opMode: 'autotag' });
            assert.equal(env.edits.length, 1);
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').length, 0);
        } finally {
            env.destroy();
        }
    });

    it('handles missing or rejecting navigator.clipboard gracefully on #drm-copy-report-btn', async () => {
        const envNoClip = bootSpecialPage({
            clipboard: false,
            pages: {
                'क्लिपबोर्ड रहित': { wikitext: 'अ<ref>https://example.com/c</ref> ब<ref>https://example.com/c</ref>' }
            }
        });
        try {
            await runScan(envNoClip, { titles: ['क्लिपबोर्ड रहित'], opMode: 'scan' });
            envNoClip.$('#drm-copy-report-btn').trigger('click');
            await envNoClip.flush();
            assert.ok(envNoClip.notifications.length > 0, 'Should notify user via fallback when clipboard is unavailable');
        } finally {
            envNoClip.destroy();
        }

        const envRejectClip = bootSpecialPage({
            clipboardError: new Error('Permission denied'),
            pages: {
                'क्लिपबोर्ड अस्वीकृत': { wikitext: 'अ<ref>https://example.com/c2</ref> ब<ref>https://example.com/c2</ref>' }
            }
        });
        try {
            await runScan(envRejectClip, { titles: ['क्लिपबोर्ड अस्वीकृत'], opMode: 'scan' });
            envRejectClip.$('#drm-copy-report-btn').trigger('click');
            await envRejectClip.flush();
            assert.ok(envRejectClip.notifications.length > 0);
        } finally {
            envRejectClip.destroy();
        }
    });
});
