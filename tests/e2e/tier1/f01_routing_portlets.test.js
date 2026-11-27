'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootSpecialPage, bootArticlePage } = require('../harness/e2eHelpers');

describe('Tier 1 — F1: Routing, Portlets & Special:BlankPage/DupRef', () => {
    it('adds sidebar portlet links in p-tb and p-navigation', () => {
        const env = bootSpecialPage();
        try {
            const tbLink = env.document.querySelector('#t-dupref-manager a');
            const navLink = env.document.querySelector('#n-dupref-manager a');
            assert.ok(tbLink, 'Expected #t-dupref-manager link in #p-tb');
            assert.ok(navLink, 'Expected #n-dupref-manager link in #p-navigation');
            assert.match(tbLink.getAttribute('href'), /Special:BlankPage\/DupRef/);
            assert.match(navLink.getAttribute('href'), /Special:BlankPage\/DupRef/);
        } finally {
            env.destroy();
        }
    });

    it('adds quick-fix portlets on mainspace view pages with targetpage and mode=fix', () => {
        const env = bootArticlePage({
            title: 'भारत का इतिहास',
            ns: 0,
            action: 'view'
        });
        try {
            const tbFix = env.document.querySelector('#t-dupref-fix-current a');
            const caFix = env.document.querySelector('#ca-dupref-fix-current a');
            assert.ok(tbFix, 'Expected #t-dupref-fix-current in #p-tb');
            assert.ok(caFix, 'Expected #ca-dupref-fix-current in #p-cactions');
            const href = tbFix.getAttribute('href');
            assert.match(href, /mode=fix/);
            assert.match(decodeURIComponent(href), /targetpage=भारत(\+|%20| )का(\+|%20| )इतिहास/);
        } finally {
            env.destroy();
        }
    });

    it('renders unified UI on Special:BlankPage/DupRef in scan mode by default', () => {
        const env = bootSpecialPage({ slug: 'Special:BlankPage/DupRef' });
        try {
            assert.equal(env.$('#drm-tabs').length, 1);
            assert.equal(env.$('#drm-tab-scan').hasClass('drm-tab-active'), true);
            assert.equal(env.$('#drm-tab-fix').hasClass('drm-tab-active'), false);
            assert.equal(env.$('#drm-panel-scan').is(':visible'), true);
            assert.equal(env.$('#drm-panel-fix').is(':visible'), false);
        } finally {
            env.destroy();
        }
    });

    it('routes Hindi alias विशेष:खाली_पृष्ठ/DupRef and Special:BlankPage/RefResolver', () => {
        const envAlias = bootSpecialPage({ slug: 'विशेष:खाली_पृष्ठ/DupRef' });
        try {
            assert.equal(envAlias.$('#drm-tabs').length, 1);
            assert.equal(envAlias.$('#drm-tab-scan').hasClass('drm-tab-active'), true);
        } finally {
            envAlias.destroy();
        }

        const envResolver = bootSpecialPage({ slug: 'Special:BlankPage/RefResolver' });
        try {
            assert.equal(envResolver.$('#drm-tabs').length, 1);
            assert.equal(envResolver.$('#drm-tab-fix').hasClass('drm-tab-active'), true);
            assert.equal(envResolver.$('#drm-panel-fix').is(':visible'), true);
        } finally {
            envResolver.destroy();
        }
    });

    it('honors ?targetpage= and ?mode= query parameters', () => {
        const envFix = bootSpecialPage({ targetpage: 'दिल्ली', mode: 'fix' });
        try {
            assert.equal(envFix.$('#drm-input-a').val(), 'दिल्ली');
            assert.equal(envFix.$('#drm-count-a').text(), '1');
            assert.equal(envFix.$('#drm-tab-fix').hasClass('drm-tab-active'), true);
        } finally {
            envFix.destroy();
        }

        const envScan = bootSpecialPage({ targetpage: 'दिल्ली', mode: 'scan' });
        try {
            assert.equal(envScan.$('#drm-input-a').val(), 'दिल्ली');
            assert.equal(envScan.$('#drm-tab-scan').hasClass('drm-tab-active'), true);
        } finally {
            envScan.destroy();
        }
    });

    it('switches between Scan and Fix panels via tabs and switch button', () => {
        const env = bootSpecialPage();
        try {
            env.$('#drm-tab-fix').trigger('click');
            assert.equal(env.$('#drm-tab-fix').hasClass('drm-tab-active'), true);
            assert.equal(env.$('#drm-panel-fix').is(':visible'), true);
            assert.equal(env.$('#drm-panel-scan').is(':visible'), false);

            env.$('#drm-tab-scan').trigger('click');
            assert.equal(env.$('#drm-tab-scan').hasClass('drm-tab-active'), true);
            assert.equal(env.$('#drm-panel-scan').is(':visible'), true);

            env.$('#drm-switch-to-fix-btn').trigger('click');
            assert.equal(env.$('#drm-tab-fix').hasClass('drm-tab-active'), true);
        } finally {
            env.destroy();
        }
    });
});
