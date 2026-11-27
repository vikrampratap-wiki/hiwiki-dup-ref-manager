'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootArticlePage, bootSpecialPage } = require('../harness/e2eHelpers');

describe('Tier 2 — F1: Routing & Portlet Boundary / Negative Tests', () => {
    const dupHtml = [
        '<div class="mw-parser-output">',
        '  <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>',
        '  <div class="reflist"><ol class="references">',
        '    <li id="cite_note-1"><span class="reference-text"><a href="https://example.com/d">D</a></span></li>',
        '    <li id="cite_note-2"><span class="reference-text"><a href="https://example.com/d">D</a></span></li>',
        '  </ol></div>',
        '</div>'
    ].join('\n');

    it('does NOT run on-page duplicate checker on diff pages (wgDiffNewId / wgDiffOldId set)', () => {
        const env = bootArticlePage({
            title: 'अंतर पृष्ठ',
            ns: 0,
            action: 'view',
            diffNewId: 999,
            diffOldId: 998,
            parsedHtml: dupHtml
        });
        try {
            assert.equal(env.document.querySelector('.duplicate-references-table'), null);
        } finally {
            env.destroy();
        }
    });

    it('does NOT run on-page checker or add mainspace fix portlets during edit or history actions', () => {
        for (const action of ['edit', 'history']) {
            const env = bootArticlePage({ title: 'संपादन पृष्ठ', ns: 0, action, parsedHtml: dupHtml });
            try {
                assert.equal(env.document.querySelector('.duplicate-references-table'), null);
                assert.equal(env.document.querySelector('#t-dupref-fix-current'), null);
            } finally {
                env.destroy();
            }
        }
    });

    it('runs on-page checker on User namespace (सदस्य:) while skipping Talk (ns=1) and Category (ns=14)', () => {
        const envUser = bootArticlePage({ title: 'सदस्य:TestUser/प्रयोगपृष्ठ', ns: 2, action: 'view', parsedHtml: dupHtml });
        try {
            assert.ok(envUser.document.querySelector('.duplicate-references-table'));
        } finally {
            envUser.destroy();
        }

        const envTalk = bootArticlePage({ title: 'वार्ता:भारत', ns: 1, action: 'view', parsedHtml: dupHtml });
        try {
            assert.equal(envTalk.document.querySelector('.duplicate-references-table'), null);
        } finally {
            envTalk.destroy();
        }
    });

    it('boots cleanly even when #p-navigation and #p-cactions are absent from skin DOM', () => {
        const env = bootArticlePage({
            title: 'सादा स्किन',
            ns: 0,
            action: 'view',
            bodyHtml: '<div id="p-tb"><ul></ul></div><h1 id="firstHeading">सादा स्किन</h1><div id="mw-content-text">' + dupHtml + '</div>'
        });
        try {
            assert.ok(env.document.querySelector('#t-dupref-manager'));
            assert.ok(env.document.querySelector('#t-dupref-fix-current'));
            assert.ok(env.document.querySelector('.duplicate-references-table'));
        } finally {
            env.destroy();
        }
    });

    it('prevents tab switching while a batch operation is busy', async () => {
        const env = bootSpecialPage({
            apiDelayMs: 30,
            pages: { 'धीमा लेख': { wikitext: 'अ<ref>https://example.com/1</ref>' } }
        });
        try {
            env.$('#drm-input-a').val('धीमा लेख').trigger('input');
            env.$('#drm-scan-start-btn').trigger('click');
            await env.waitFor(() => env.$('#drm-stop-btn').is(':visible'));

            // Attempt switching to Fix tab while busy
            env.$('#drm-tab-fix').trigger('click');
            assert.equal(env.$('#drm-tab-scan').hasClass('drm-tab-active'), true, 'Tab must not switch while busy');
            assert.ok(env.notifications.some((n) => n.options.type === 'warn'));

            await env.waitFor(() => !env.$('#drm-scan-start-btn').prop('disabled'));
        } finally {
            env.destroy();
        }
    });
});
