'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootSpecialPage, runScan } = require('../harness/e2eHelpers');

describe('Tier 2 — F2: Worklist Management Boundary & Corner Tests', () => {
    it('handles empty and whitespace-only Box 2A on #drm-clean-btn cleanly', () => {
        const env = bootSpecialPage();
        try {
            env.$('#drm-input-a').val('   \n  \t \n').trigger('input');
            env.$('#drm-clean-btn').trigger('click');
            assert.equal(env.$('#drm-input-a').val(), '');
            assert.equal(env.$('#drm-count-a').text(), '0');
        } finally {
            env.destroy();
        }
    });

    it('preserves numeric-start titles with parenthesized suffixes while stripping numbered list prefixes', () => {
        const env = bootSpecialPage();
        try {
            env.$('#drm-input-a').val([
                '1947 का भारत विभाजन (पुस्तक)',
                '1. [[1947 का भारत विभाजन (पुस्तक)]]',
                '2) 2024 के लोकसभा चुनाव',
                '* 100 साल'
            ].join('\n'));
            env.$('#drm-clean-btn').trigger('click');
            const lines = env.$('#drm-input-a').val().split('\n').filter(Boolean);
            assert.deepEqual(lines, [
                '1947 का भारत विभाजन (पुस्तक)',
                '2024 के लोकसभा चुनाव',
                '100 साल'
            ]);
        } finally {
            env.destroy();
        }
    });

    it('warns without mutating Box 2A when #drm-restore-b is clicked on empty Box 2B', () => {
        const env = bootSpecialPage();
        try {
            env.$('#drm-input-a').val('मौजूदा लेख').trigger('input');
            env.$('#drm-input-b').val('');
            env.$('#drm-restore-b').trigger('click');
            assert.equal(env.$('#drm-input-a').val(), 'मौजूदा लेख');
            assert.ok(env.notifications.some((n) => n.options.type === 'warn'));
        } finally {
            env.destroy();
        }
    });

    it('removes scanResultsStore entry when row remove button is clicked so re-scan re-fetches', async () => {
        const env = bootSpecialPage({
            pages: {
                'हटाया गया लेख': {
                    wikitext: 'अ<ref>https://example.com/rm</ref> ब<ref>https://example.com/rm</ref>\n== सन्दर्भ ==\n{{Reflist}}'
                }
            }
        });
        try {
            await runScan(env, { titles: ['हटाया गया लेख'], opMode: 'scan' });
            assert.equal(env.$('#drm-copy-report-btn').is(':visible'), true);
            const callsBefore = env.apiCalls.filter((c) => c.params.action === 'parse').length;

            env.$('#drm-results-tbody tr.drm-result-row .drm-remove-row-btn').trigger('click');
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').length, 0);
            assert.equal(env.$('#drm-copy-report-btn').is(':visible'), false);

            // Re-scanning must hit API again since store entry was removed
            await runScan(env, { titles: ['हटाया गया लेख'], opMode: 'scan' });
            const callsAfter = env.apiCalls.filter((c) => c.params.action === 'parse').length;
            assert.equal(callsAfter, callsBefore + 1);
        } finally {
            env.destroy();
        }
    });

    it('syncs store when #drm-clear-done-rows-btn removes done rows while keeping pending rows', async () => {
        const env = bootSpecialPage({
            pages: {
                'पूर्ण पंक्ति': { wikitext: 'अ<ref>https://example.com/d1</ref> ब<ref>https://example.com/d1</ref>\n== सन्दर्भ ==\n{{Reflist}}' },
                'लंबित पंक्ति': { wikitext: 'अ<ref>https://example.com/d2</ref> ब<ref>https://example.com/d2</ref>\n== सन्दर्भ ==\n{{Reflist}}' }
            }
        });
        try {
            await runScan(env, { titles: ['पूर्ण पंक्ति', 'लंबित पंक्ति'], opMode: 'scan' });
            env.$('tr.drm-result-row[data-title="पूर्ण पंक्ति"] .drm-single-tag-btn').trigger('click');
            await env.waitFor(() => env.$('tr.drm-result-row[data-title="पूर्ण पंक्ति"]').attr('data-done') === '1');

            env.$('#drm-clear-done-rows-btn').trigger('click');
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').length, 1);
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').attr('data-title'), 'लंबित पंक्ति');

            // Copy report should now only include pending row (or synced store)
            env.$('#drm-copy-report-btn').trigger('click');
            await env.flush();
            assert.equal(env.clipboardWrites[0].includes('लंबित पंक्ति'), true);
            assert.equal(env.clipboardWrites[0].includes('पूर्ण पंक्ति'), false);
        } finally {
            env.destroy();
        }
    });
});
