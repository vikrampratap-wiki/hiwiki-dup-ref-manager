'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootSpecialPage, runScan } = require('../harness/e2eHelpers');

describe('Tier 1 — F2: Worklist Management', () => {
    it('cleans list numbering, bullets, wikilinks, :hi: prefixes, and duplicates', () => {
        const env = bootSpecialPage();
        try {
            env.$('#drm-input-a').val([
                '1. [[भारत]]',
                '* :hi:दिल्ली',
                '- hi:[[मुम्बई]]',
                '2) भारत',
                '   ',
                '# [[कोलकाता]]'
            ].join('\n'));
            env.$('#drm-clean-btn').trigger('click');

            const lines = env.$('#drm-input-a').val().split('\n').filter(Boolean);
            assert.deepEqual(lines, ['भारत', 'दिल्ली', 'मुम्बई', 'कोलकाता']);
            assert.equal(env.$('#drm-count-a').text(), '4');
        } finally {
            env.destroy();
        }
    });

    it('preserves numeric-start Hindi article titles during clean', () => {
        const env = bootSpecialPage();
        try {
            env.$('#drm-input-a').val([
                '1857 का भारतीय विद्रोह',
                '2024 के ग्रीष्मकालीन ओलम्पिक',
                '1984 (उपन्यास)',
                '1. 1857 का भारतीय विद्रोह',
                '2. [[2020 के दशक की भारतीय हिन्दी फिल्में]]'
            ].join('\n'));
            env.$('#drm-clean-btn').trigger('click');

            const lines = env.$('#drm-input-a').val().split('\n').filter(Boolean);
            assert.deepEqual(lines, [
                '1857 का भारतीय विद्रोह',
                '2024 के ग्रीष्मकालीन ओलम्पिक',
                '1984 (उपन्यास)',
                '2020 के दशक की भारतीय हिन्दी फिल्में'
            ]);
        } finally {
            env.destroy();
        }
    });

    it('restores pages from Box 2B back to Box 2A stripping status notes', async () => {
        const env = bootSpecialPage({
            pages: {
                'स्वच्छ लेख': {
                    wikitext: 'पाठ<ref>https://example.com/1</ref>',
                    categories: []
                }
            }
        });
        try {
            await runScan(env, { titles: ['स्वच्छ लेख'], keepOnlyDups: true });
            assert.equal(env.$('#drm-input-a').val().trim(), '');
            assert.match(env.$('#drm-input-b').val(), /स्वच्छ लेख \[/);

            env.$('#drm-restore-b').trigger('click');
            assert.equal(env.$('#drm-input-a').val().trim(), 'स्वच्छ लेख');
            assert.equal(env.$('#drm-input-b').val().trim(), '');
            assert.equal(env.$('#drm-count-a').text(), '1');
            assert.equal(env.$('#drm-count-b').text(), '0');
        } finally {
            env.destroy();
        }
    });

    it('clears Box 2B only and both boxes via clear buttons', () => {
        const env = bootSpecialPage();
        try {
            env.$('#drm-input-a').val('क\nख').trigger('input');
            env.$('#drm-input-b').val('ग [नोट]');
            env.$('#drm-clear-b').trigger('click');
            assert.equal(env.$('#drm-input-b').val(), '');
            assert.equal(env.$('#drm-input-a').val(), 'क\nख');

            env.$('#drm-input-b').val('घ [नोट]');
            env.$('#drm-clear-both-btn').trigger('click');
            assert.equal(env.$('#drm-input-a').val(), '');
            assert.equal(env.$('#drm-input-b').val(), '');
            assert.equal(env.$('#drm-count-a').text(), '0');
            assert.equal(env.$('#drm-count-b').text(), '0');
        } finally {
            env.destroy();
        }
    });

    it('clears done rows while keeping pending rows and syncing control state', async () => {
        const env = bootSpecialPage({
            pages: {
                'पृष्ठ १': {
                    wikitext: 'अ<ref>https://example.com/x</ref> ब<ref>https://example.com/x</ref>\n== सन्दर्भ ==\n{{Reflist}}'
                },
                'पृष्ठ २': {
                    wikitext: 'स<ref>https://example.com/y</ref> द<ref>https://example.com/y</ref>\n== सन्दर्भ ==\n{{Reflist}}'
                }
            }
        });
        try {
            await runScan(env, { titles: ['पृष्ठ १', 'पृष्ठ २'], opMode: 'scan' });
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').length, 2);

            const firstTagBtn = env.$('#drm-results-tbody tr.drm-result-row[data-title="पृष्ठ १"] .drm-single-tag-btn');
            firstTagBtn.trigger('click');
            await env.waitFor(() => env.$('#drm-results-tbody tr.drm-result-row[data-title="पृष्ठ १"]').attr('data-done') === '1');

            assert.equal(env.$('#drm-clear-done-rows-btn').prop('disabled'), false);
            env.$('#drm-clear-done-rows-btn').trigger('click');

            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').length, 1);
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').attr('data-title'), 'पृष्ठ २');
            assert.equal(env.$('#drm-clear-done-rows-btn').prop('disabled'), true);
        } finally {
            env.destroy();
        }
    });

    it('loads pages via source fetcher and resets pagination & globalSeenPages', async () => {
        const env = bootSpecialPage({
            lists: {
                categorymembers: ['आगरा', 'जयपुर']
            }
        });
        try {
            env.$('#drm-source-type').val('dupcat1').trigger('change');
            env.$('#drm-fetch-btn').trigger('click');
            await env.waitFor(() => env.$('#drm-count-a').text() === '2');

            assert.equal(env.$('#drm-input-a').val(), 'आगरा\nजयपुर');
            assert.equal(env.$('#drm-seen-count').text(), '2');

            env.$('#drm-reset-pagination').trigger('click');
            assert.equal(env.$('#drm-seen-count').text(), '0');
        } finally {
            env.destroy();
        }
    });
});
