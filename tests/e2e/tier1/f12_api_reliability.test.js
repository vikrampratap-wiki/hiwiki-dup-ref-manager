'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootSpecialPage, runScan, runFix, assertAllApiCallsHaveUserAgent } = require('../harness/e2eHelpers');

describe('Tier 1 — F12: MediaWiki API Reliability', () => {
    it('sends Api-User-Agent header on every mw.Api request across fetch, scan, fix, compare, and edit', async () => {
        const env = bootSpecialPage({
            lists: {
                allpages: ['लेख १']
            },
            pages: {
                'लेख १': {
                    wikitext: 'अ<ref>https://example.com/ua</ref> ब<ref>https://example.com/ua</ref>\n== सन्दर्भ ==\n{{Reflist}}'
                }
            }
        });
        try {
            env.$('#drm-source-type').val('allpages').trigger('change');
            env.$('#drm-fetch-btn').trigger('click');
            await env.waitFor(() => env.$('#drm-count-a').text() === '1');

            await runScan(env, { opMode: 'scan' });
            await runFix(env, { opMode: 'review' });

            env.$('.drm-diff-preview-btn').trigger('click');
            await env.waitFor(() => env.$('tr.drm-diff-row').length === 1);

            env.$('.drm-single-save-btn').trigger('click');
            await env.waitFor(() => env.edits.length === 1);

            assertAllApiCallsHaveUserAgent(env);
        } finally {
            env.destroy();
        }
    });

    it('formats MediaWiki { error: { info } }, string error code, and Error cleanly without undefined or [object Object]', async () => {
        const env = bootSpecialPage({
            pages: {
                'त्रुटि लेख १': { wikitext: 'अ<ref>https://example.com/e</ref> ब<ref>https://example.com/e</ref>\n== सन्दर्भ ==\n{{Reflist}}' },
                'त्रुटि लेख २': { wikitext: 'अ<ref>https://example.com/e2</ref> ब<ref>https://example.com/e2</ref>\n== सन्दर्भ ==\n{{Reflist}}' }
            },
            apiFault: (method, params) => {
                if (params.action === 'edit' && params.title === 'त्रुटि लेख १') {
                    return { error: { code: 'protectedpage', info: 'यह पृष्ठ सुरक्षित है' } };
                }
                if (params.action === 'edit' && params.title === 'त्रुटि लेख २') {
                    return 'http';
                }
                return null;
            }
        });
        try {
            await runScan(env, { titles: ['त्रुटि लेख १', 'त्रुटि लेख २'], opMode: 'autotag' });
            const logText = env.$('#drm-log').text();
            assert.equal(logText.includes('undefined'), false, 'Error log must never display "undefined"');
            assert.equal(logText.includes('[object Object]'), false, 'Error log must never display "[object Object]"');
            assert.match(logText, /यह पृष्ठ सुरक्षित है/);
            assert.match(logText, /http/);
        } finally {
            env.destroy();
        }
    });

    it('preserves apprefix across Batch 2+ pagination when loading allpages', async () => {
        const env = bootSpecialPage({
            lists: {
                allpages: ['अंक', 'अजमेर', 'अनार', 'भारत']
            }
        });
        try {
            env.$('#drm-source-type').val('allpages').trigger('change');
            env.$('#drm-source-input').val('अ');
            env.$('#drm-limit').html('<option value="2" selected>2</option>').val('2');

            // Batch 1
            env.$('#drm-fetch-btn').trigger('click');
            await env.waitFor(() => env.$('#drm-count-a').text() === '2');

            // Batch 2
            env.$('#drm-fetch-btn').trigger('click');
            await env.waitFor(() => env.$('#drm-count-a').text() === '3');

            const allpagesCalls = env.apiCalls.filter((c) => c.params.list === 'allpages');
            assert.equal(allpagesCalls.length, 2);
            assert.equal(allpagesCalls[0].params.apprefix, 'अ');
            assert.equal(allpagesCalls[1].params.apprefix, 'अ', 'Batch 2 must preserve apprefix');
            assert.equal(env.$('#drm-input-a').val().includes('भारत'), false);
        } finally {
            env.destroy();
        }
    });

    it('guards against logged-out wgUserName=null on #drm-load-my-next without firing invalid API calls', async () => {
        const env = bootSpecialPage({
            config: { wgUserName: null }
        });
        try {
            env.$('#drm-load-my-next').trigger('click');
            await env.flush();

            const userContribsCalls = env.apiCalls.filter((c) => c.params.list === 'usercontribs');
            assert.equal(userContribsCalls.length, 0, 'Must not query usercontribs when wgUserName is null');
            assert.ok(env.notifications.some((n) => n.options.type === 'warn' || n.options.type === 'error'));
        } finally {
            env.destroy();
        }
    });

    it('rejects edits when MediaWiki returns edit.result !== "Success"', async () => {
        const env = bootSpecialPage({
            pages: {
                'असफल संपादन': {
                    wikitext: 'अ<ref>https://example.com/f</ref> ब<ref>https://example.com/f</ref>'
                }
            },
            editResponseOverride: {
                edit: { result: 'Failure', info: 'AbuseFilter blocked' }
            }
        });
        try {
            await runFix(env, { titles: ['असफल संपादन'], opMode: 'autosave' });
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row[data-done="1"]').length, 0, 'Failed edit must not mark row done');
            assert.equal(env.$('#drm-stat-saved').text(), '0');
        } finally {
            env.destroy();
        }
    });
});
