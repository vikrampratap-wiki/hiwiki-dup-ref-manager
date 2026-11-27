'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootArticlePage } = require('../harness/e2eHelpers');

describe('Tier 1 — F11: On-Page Duplicate Checker', () => {
    it('renders .duplicate-references-table above .reflist under modern .mw-heading', () => {
        const parsedHtml = [
            '<div class="mw-parser-output">',
            '  <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>',
            '  <div class="reflist"><ol class="references">',
            '    <li id="cite_note-1"><span class="reference-text"><a href="https://example.com/a">Source A</a></span></li>',
            '    <li id="cite_note-2"><span class="reference-text"><a href="https://example.com/a">Source A</a></span></li>',
            '  </ol></div>',
            '</div>'
        ].join('\n');

        const env = bootArticlePage({ title: 'आधुनिक शीर्षक', parsedHtml });
        try {
            const tbl = env.document.querySelector('.duplicate-references-table');
            assert.ok(tbl, 'Expected .duplicate-references-table to be inserted');
            assert.equal(tbl.querySelectorAll('tr').length, 2, '1 header row + 1 duplicate group row');
            assert.ok(tbl.nextElementSibling.classList.contains('reflist'), 'Table should appear directly before .reflist');
        } finally {
            env.destroy();
        }
    });

    it('supports legacy <span class="mw-headline" id="सन्दर्भ"> headings and bare <ol class="references">', () => {
        const parsedHtml = [
            '<div class="mw-parser-output">',
            '  <h2><span class="mw-headline" id="सन्दर्भ">सन्दर्भ</span></h2>',
            '  <ol class="references">',
            '    <li id="cite_note-1"><span class="reference-text"><a href="https://example.com/leg">Legacy</a></span></li>',
            '    <li id="cite_note-2"><span class="reference-text"><a href="https://example.com/leg">Legacy</a></span></li>',
            '  </ol>',
            '</div>'
        ].join('\n');

        const env = bootArticlePage({ title: 'पुराना शीर्षक', parsedHtml });
        try {
            const tbl = env.document.querySelector('.duplicate-references-table');
            assert.ok(tbl, 'Expected table for legacy heading + bare ol.references');
            assert.match(tbl.textContent, /https:\/\/example\.com\/leg/);
        } finally {
            env.destroy();
        }
    });

    it('scans multiple ol.references sections on the same page and ignores nested <ol> inside <li>', () => {
        const parsedHtml = [
            '<div class="mw-parser-output">',
            '  <div class="mw-heading mw-heading2"><h2 id="टिप्पणियाँ">टिप्पणियाँ</h2></div>',
            '  <div class="reflist"><ol class="references">',
            '    <li id="cite_note-n1"><span class="reference-text"><a href="https://example.com/note">Note</a><ol><li><a href="https://example.com/nested">Nested</a></li><li><a href="https://example.com/nested">Nested</a></li></ol></span></li>',
            '    <li id="cite_note-n2"><span class="reference-text"><a href="https://example.com/note">Note</a></span></li>',
            '  </ol></div>',
            '  <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>',
            '  <div class="reflist"><ol class="references">',
            '    <li id="cite_note-r1"><span class="reference-text"><a href="https://example.com/ref">Ref</a></span></li>',
            '    <li id="cite_note-r2"><span class="reference-text"><a href="https://example.com/ref">Ref</a></span></li>',
            '  </ol></div>',
            '</div>'
        ].join('\n');

        const env = bootArticlePage({ title: 'बहु अनुभाग', parsedHtml });
        try {
            const tables = env.document.querySelectorAll('.duplicate-references-table');
            assert.equal(tables.length, 2, 'Expected one duplicate table per reference section');
            const reflists = env.document.querySelectorAll('.reflist');
            assert.equal(tables[0].nextElementSibling, reflists[0], 'First table must appear directly before first .reflist');
            assert.equal(tables[1].nextElementSibling, reflists[1], 'Second table must appear directly before second .reflist');
            assert.match(tables[0].textContent, /https:\/\/example\.com\/note/);
            assert.match(tables[1].textContent, /https:\/\/example\.com\/ref/);
            const combinedText = Array.from(tables).map((t) => t.textContent).join('\n');
            assert.equal(combinedText.includes('example.com/nested'), false, 'Nested <ol> inside <li> must be ignored');
        } finally {
            env.destroy();
        }
    });

    it('supports hover highlight classes and collapsible toggle link', () => {
        const parsedHtml = [
            '<div class="mw-parser-output">',
            '  <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>',
            '  <div class="reflist"><ol class="references">',
            '    <li id="cite_note-1"><span class="reference-text"><a href="https://example.com/h">H</a></span></li>',
            '    <li id="cite_note-2"><span class="reference-text"><a href="https://example.com/h">H</a></span></li>',
            '  </ol></div>',
            '</div>'
        ].join('\n');

        const env = bootArticlePage({ title: 'होवर लेख', parsedHtml });
        try {
            const tbl = env.document.querySelector('.duplicate-references-table');
            const refLink1 = tbl.querySelector('a[href="#cite_note-1"]');
            assert.ok(refLink1);

            refLink1.dispatchEvent(new env.window.MouseEvent('mouseover', { bubbles: true }));
            assert.equal(env.document.getElementById('cite_note-1').classList.contains('duplicate-citation-hover'), true);
            assert.equal(env.document.getElementById('cite_note-2').classList.contains('duplicate-citation-highlight'), true);

            refLink1.dispatchEvent(new env.window.MouseEvent('mouseout', { bubbles: true }));
            assert.equal(env.document.getElementById('cite_note-1').classList.contains('duplicate-citation-hover'), false);
            assert.equal(env.document.getElementById('cite_note-2').classList.contains('duplicate-citation-highlight'), false);

            const toggleLink = tbl.querySelector('.drm-onpage-toggle a');
            const detailRow = tbl.querySelectorAll('tr')[1];
            toggleLink.click();
            assert.equal(detailRow.style.display, 'none');
            toggleLink.click();
            assert.equal(detailRow.style.display, '');
        } finally {
            env.destroy();
        }
    });

    it('provides quick-fix link and functional tag link on untagged articles', async () => {
        const parsedHtml = [
            '<div class="mw-parser-output">',
            '  <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>',
            '  <div class="reflist"><ol class="references">',
            '    <li id="cite_note-1"><span class="reference-text"><a href="https://example.com/q">Q</a></span></li>',
            '    <li id="cite_note-2"><span class="reference-text"><a href="https://example.com/q">Q</a></span></li>',
            '  </ol></div>',
            '</div>'
        ].join('\n');
        const wikitext = 'अ<ref>https://example.com/q</ref> ब<ref>https://example.com/q</ref>\n== सन्दर्भ ==\n{{Reflist}}';

        const env = bootArticlePage({ title: 'त्वरित कड़ी', parsedHtml, wikitext });
        try {
            const tbl = env.document.querySelector('.duplicate-references-table');
            const links = Array.from(tbl.querySelectorAll('tr:first-child a'));
            const fixLink = links.find((a) => a.textContent.includes('सन्दर्भ एकीकृत करें'));
            const tagLink = links.find((a) => a.textContent.includes('रखरखाव साँचा जोड़ें'));
            assert.ok(fixLink);
            assert.ok(tagLink);
            assert.match(fixLink.getAttribute('href'), /mode=fix/);

            tagLink.click();
            await env.waitFor(() => env.edits.length === 1);
            assert.match(env.edits[0].text, /\{\{Duplicated citations\|/);
        } finally {
            env.destroy();
        }
    });
});
