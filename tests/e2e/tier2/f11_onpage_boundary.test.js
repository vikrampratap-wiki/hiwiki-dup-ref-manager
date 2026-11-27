'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootArticlePage } = require('../harness/e2eHelpers');

describe('Tier 2 — F11: On-Page Duplicate Checker Boundary & Negative Tests', () => {
    it('excludes Excerpt transclusion refs (including about-grouped nodes and special chars in id via CSS.escape)', () => {
        const dataMw = JSON.stringify({ parts: [{ template: { target: { wt: 'Excerpt', href: './साँचा:Excerpt' } } }] }).replace(/"/g, '&quot;');
        const parsedHtml = [
            '<div class="mw-parser-output">',
            `  <p typeof="mw:Transclusion" about="#mwt1" data-mw="${dataMw}"><sup id="cite_ref-foo:bar.baz_1-0"><a href="#cite_note-1">[1]</a></sup></p>`,
            '  <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>',
            '  <div class="reflist"><ol class="references">',
            '    <li id="cite_note-1"><span class="mw-cite-backlink"><a href="#cite_ref-foo:bar.baz_1-0">↑</a></span> <span class="reference-text"><a href="https://example.com/exc">Exc</a></span></li>',
            '    <li id="cite_note-2"><span class="reference-text"><a href="https://example.com/exc">Exc</a></span></li>',
            '  </ol></div>',
            '</div>'
        ].join('\n');

        const env = bootArticlePage({ title: 'उद्धरण अंश', parsedHtml });
        try {
            assert.equal(env.document.querySelector('.duplicate-references-table'), null, 'Excerpt refs must be excluded without CSS selector error');
        } finally {
            env.destroy();
        }
    });

    it('exits silently when article has no reference heading or no reflist', () => {
        const env = bootArticlePage({
            title: 'बिना सन्दर्भ',
            parsedHtml: '<div class="mw-parser-output"><p>केवल अनुच्छेद।</p></div>'
        });
        try {
            assert.equal(env.document.querySelector('.duplicate-references-table'), null);
        } finally {
            env.destroy();
        }
    });

    it('renders zero tables when all references on page are unique', () => {
        const parsedHtml = [
            '<div class="mw-parser-output">',
            '  <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>',
            '  <div class="reflist"><ol class="references">',
            '    <li id="cite_note-1"><span class="reference-text"><a href="https://example.com/u1">1</a></span></li>',
            '    <li id="cite_note-2"><span class="reference-text"><a href="https://example.com/u2">2</a></span></li>',
            '  </ol></div>',
            '</div>'
        ].join('\n');

        const env = bootArticlePage({ title: 'अद्वितीय पृष्ठ', parsedHtml });
        try {
            assert.equal(env.document.querySelector('.duplicate-references-table'), null);
        } finally {
            env.destroy();
        }
    });

    it('hides [रखरखाव साँचा जोड़ें] link when article is already tagged or is GA/FA', () => {
        const parsedHtml = [
            '<div class="mw-parser-output">',
            '  <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>',
            '  <div class="reflist"><ol class="references">',
            '    <li id="cite_note-1"><span class="reference-text"><a href="https://example.com/d">D</a></span></li>',
            '    <li id="cite_note-2"><span class="reference-text"><a href="https://example.com/d">D</a></span></li>',
            '  </ol></div>',
            '</div>'
        ].join('\n');

        const env = bootArticlePage({
            title: 'निर्वाचित द्विरुक्त',
            parsedHtml,
            categories: ['श्रेणी:निर्वाचित लेख']
        });
        try {
            const tbl = env.document.querySelector('.duplicate-references-table');
            assert.ok(tbl);
            assert.equal(tbl.textContent.includes('रखरखाव साँचा जोड़ें'), false);
            assert.equal(tbl.textContent.includes('सन्दर्भ एकीकृत करें'), true);
        } finally {
            env.destroy();
        }
    });

    it('surfaces readable notification without "undefined" if on-page [रखरखाव साँचा जोड़ें] API edit fails', async () => {
        const parsedHtml = [
            '<div class="mw-parser-output">',
            '  <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>',
            '  <div class="reflist"><ol class="references">',
            '    <li id="cite_note-1"><span class="reference-text"><a href="https://example.com/f">F</a></span></li>',
            '    <li id="cite_note-2"><span class="reference-text"><a href="https://example.com/f">F</a></span></li>',
            '  </ol></div>',
            '</div>'
        ].join('\n');

        const env = bootArticlePage({
            title: 'ऑनपेज त्रुटि',
            parsedHtml,
            wikitext: 'अ<ref>https://example.com/f</ref> ब<ref>https://example.com/f</ref>\n== सन्दर्भ ==\n{{Reflist}}',
            apiFault: (method, params) => {
                if (params.action === 'edit') {
                    return { error: { code: 'cantcreate', info: 'संपादन अवरुद्ध है' } };
                }
                return null;
            }
        });
        try {
            const tbl = env.document.querySelector('.duplicate-references-table');
            const tagLink = Array.from(tbl.querySelectorAll('a')).find((a) => a.textContent.includes('रखरखाव साँचा जोड़ें'));
            tagLink.click();
            await env.waitFor(() => env.notifications.length > 0);
            const msg = String(env.notifications[0].message);
            assert.equal(msg.includes('undefined'), false);
            assert.equal(msg.includes('[object Object]'), false);
            assert.match(msg, /संपादन अवरुद्ध है/);
        } finally {
            env.destroy();
        }
    });
});
