'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

const {
    findReferenceSections,
    initOnPageDuplicateChecker
} = require('../../../src/dom/onPageChecker');

test('findReferenceSections handles modern .mw-heading, legacy h2>span without climbing to .mw-parser-output, h3, and bare ol.references', () => {
    const dom = new JSDOM(`<!DOCTYPE html><html><body>
        <div class="mw-parser-output">
            <div class="mw-heading mw-heading2"><h2 id="टिप्पणियाँ">टिप्पणियाँ</h2></div>
            <div class="mw-references-wrap">
                <ol class="references">
                    <li id="n1"><span class="reference-text"><a href="https://a.example.com/1">Note 1</a></span></li>
                </ol>
            </div>

            <h2><span class="mw-headline" id="सन्दर्भ">सन्दर्भ</span></h2>
            <div class="reflist">
                <ol class="references">
                    <li id="r1"><span class="reference-text"><a href="https://b.example.com/2">Ref 1</a></span></li>
                </ol>
            </div>

            <div class="mw-heading mw-heading3"><h3 id="सन्दर्भ_सूची">सन्दर्भ सूची</h3></div>
            <ol class="references">
                <li id="b1"><span class="reference-text"><a href="https://c.example.com/3">Bare 1</a></span></li>
            </ol>
        </div>
    </body></html>`);

    const sections = findReferenceSections(dom.window.document);
    assert.equal(sections.length, 3);

    assert.equal(sections[0].headingEl.id, 'टिप्पणियाँ');
    assert.ok(sections[0].containerEl.classList.contains('mw-heading'));
    assert.ok(sections[0].reflistEl.classList.contains('mw-references-wrap'));

    assert.equal(sections[1].headingEl.tagName, 'H2');
    assert.equal(sections[1].containerEl.tagName, 'H2');
    assert.ok(!sections[1].containerEl.classList.contains('mw-parser-output'));
    assert.ok(sections[1].reflistEl.classList.contains('reflist'));

    assert.equal(sections[2].headingEl.id, 'सन्दर्भ_सूची');
    assert.ok(sections[2].containerEl.classList.contains('mw-heading3'));
    assert.equal(sections[2].reflistEl.tagName, 'OL');
});

test('initOnPageDuplicateChecker injects per-section tables, supports hover/toggle, and formats 2-arg mw.Api errors cleanly', async () => {
    const dom = new JSDOM(`<!DOCTYPE html><html><body>
        <div class="mw-parser-output">
            <div class="mw-heading mw-heading2"><h2 id="टिप्पणियाँ">टिप्पणियाँ</h2></div>
            <ol class="references">
                <li id="n1"><span class="reference-text"><a href="https://note.example.com/a">Note A</a></span></li>
                <li id="n2"><span class="reference-text"><a href="https://note.example.com/a">Note A</a></span></li>
            </ol>

            <h2><span class="mw-headline" id="सन्दर्भ">सन्दर्भ</span></h2>
            <div class="reflist">
                <ol class="references">
                    <li id="r1"><span class="reference-text"><a href="https://news.example.com/1">Story 1</a></span></li>
                    <li id="r2"><span class="reference-text"><a href="https://news.example.com/1">Story 1</a></span></li>
                </ol>
            </div>
        </div>
    </body></html>`);

    const doc = dom.window.document;
    const notifications = [];
    const cssInjected = [];

    const mockMw = {
        config: {
            get(key) {
                if (key === 'wgPageName') return 'भारत_परीक्षण';
                if (key === 'wgCategories') return [];
                return null;
            }
        },
        util: {
            addCSS(css) { cssInjected.push(css); },
            getUrl(title, params) {
                return '/wiki/' + title + '?' + new URLSearchParams(params || {}).toString();
            }
        },
        notify(msg, opts) {
            notifications.push({ msg, opts });
        },
        Api: function () {
            return {
                get() {
                    // Simulate jQuery Deferred 2-argument rejection
                    return {
                        then(_ok, fail) {
                            fail('editconflict', { error: { code: 'editconflict', info: 'संपादन टकराव।' } });
                        }
                    };
                }
            };
        }
    };

    await initOnPageDuplicateChecker(doc, mockMw);

    const tables = doc.querySelectorAll('.duplicate-references-table');
    assert.equal(tables.length, 2);
    assert.equal(cssInjected.length, 1);

    // Check section 1 table is inserted immediately before its bare <ol class="references">
    assert.ok(tables[0].nextElementSibling.matches('ol.references'));
    // Check section 2 table is inserted immediately before div.reflist
    assert.ok(tables[1].nextElementSibling.classList.contains('reflist'));

    // Verify hover highlight on ref link
    const refLink = tables[1].querySelector('a[href="#r1"]');
    assert.ok(refLink);
    refLink.dispatchEvent(new dom.window.Event('mouseover'));
    assert.ok(doc.getElementById('r1').classList.contains('duplicate-citation-hover'));
    assert.ok(doc.getElementById('r2').classList.contains('duplicate-citation-highlight'));
    refLink.dispatchEvent(new dom.window.Event('mouseout'));
    assert.ok(!doc.getElementById('r1').classList.contains('duplicate-citation-hover'));
    assert.ok(!doc.getElementById('r2').classList.contains('duplicate-citation-highlight'));

    // Verify collapse toggle
    const toggle = tables[0].querySelector('.drm-onpage-toggle a');
    const detailRow = tables[0].querySelectorAll('tr')[1];
    assert.equal(toggle.textContent, 'छुपाएँ');
    toggle.click();
    assert.equal(detailRow.style.display, 'none');
    assert.equal(toggle.textContent, 'दिखाएँ');

    // Verify [रखरखाव साँचा जोड़ें] error formatting never returns undefined or [object Object]
    const tagLink = Array.from(tables[0].querySelectorAll('a')).find((a) => a.textContent.includes('रखरखाव साँचा जोड़ें'));
    assert.ok(tagLink);
    tagLink.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(notifications.length, 1);
    assert.ok(notifications[0].msg.includes('संपादन टकराव'));
    assert.ok(!notifications[0].msg.includes('undefined'));
    assert.ok(!notifications[0].msg.includes('[object Object]'));
});

test('Tier 5: onPageChecker preserves heading across prose <ol> and injects separate tables for multiple ol.references inside one .reflist', async () => {
    const dom = new JSDOM(`<!DOCTYPE html><html><body>
        <div class="mw-parser-output">
            <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>
            <ol class="prose-list"><li>सामान्य सूची</li></ol>
            <div class="reflist">
                <ol class="references">
                    <li id="a1"><span class="reference-text"><a href="https://alpha.example.org/1">Alpha</a></span></li>
                    <li id="a2"><span class="reference-text"><a href="https://alpha.example.org/1">Alpha</a></span></li>
                </ol>
                <ol class="references">
                    <li id="b1"><span class="reference-text"><a href="https://beta.example.org/2">Beta</a></span></li>
                    <li id="b2"><span class="reference-text"><a href="https://beta.example.org/2">Beta</a></span></li>
                </ol>
            </div>
        </div>
    </body></html>`);

    const doc = dom.window.document;
    const sections = findReferenceSections(doc);
    assert.equal(sections.length, 2);
    assert.equal(sections[0].headingEl.id, 'सन्दर्भ');

    await initOnPageDuplicateChecker(doc, {
        config: { get: (k) => (k === 'wgCategories' ? [] : (k === 'wgPageName' ? 'Test_Page' : null)) },
        util: { addCSS() {}, getUrl: (t) => '/wiki/' + t },
        Api: function () { return {}; }
    });

    const tables = doc.querySelectorAll('.duplicate-references-table');
    assert.equal(tables.length, 2);
    assert.match(tables[0].textContent, /alpha\.example\.org/);
    assert.match(tables[1].textContent, /beta\.example\.org/);
    assert.ok(tables[0].nextElementSibling.matches('ol.references'));
    assert.ok(tables[1].nextElementSibling.matches('ol.references'));
});

test('Tier 5: re-running initOnPageDuplicateChecker twice on shared .reflist is idempotent (1 table per ol.references)', async () => {
    const dom = new JSDOM(`<!DOCTYPE html><html><body>
        <div class="mw-parser-output">
            <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>
            <div class="reflist">
                <ol class="references">
                    <li id="s1_1"><span class="reference-text"><a href="https://shared1.example.org/a">Shared 1</a></span></li>
                    <li id="s1_2"><span class="reference-text"><a href="https://shared1.example.org/a">Shared 1</a></span></li>
                </ol>
                <ol class="references">
                    <li id="s2_1"><span class="reference-text"><a href="https://shared2.example.org/b">Shared 2</a></span></li>
                    <li id="s2_2"><span class="reference-text"><a href="https://shared2.example.org/b">Shared 2</a></span></li>
                </ol>
            </div>
        </div>
    </body></html>`);

    const doc = dom.window.document;
    const mockMw = {
        config: { get: (k) => (k === 'wgCategories' ? [] : (k === 'wgPageName' ? 'Idempotent_Test' : null)) },
        util: { addCSS() {}, getUrl: (t) => '/wiki/' + t },
        Api: function () { return {}; }
    };

    await initOnPageDuplicateChecker(doc, mockMw);
    let tables = doc.querySelectorAll('.duplicate-references-table');
    assert.equal(tables.length, 2);

    await initOnPageDuplicateChecker(doc, mockMw);
    tables = doc.querySelectorAll('.duplicate-references-table');
    assert.equal(tables.length, 2);
    assert.ok(tables[0].nextElementSibling.matches('ol.references'));
    assert.ok(tables[1].nextElementSibling.matches('ol.references'));
    assert.match(tables[0].textContent, /shared1\.example\.org\/a/);
    assert.match(tables[1].textContent, /shared2\.example\.org\/b/);
});

test('v6.2: onPageChecker [यहीं प्रीव्यू एवं ठीक करें] opens diff modal and saves consolidated wikitext', async () => {
    const dom = new JSDOM(`<!DOCTYPE html><html><body>
        <div class="mw-parser-output">
            <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>
            <div class="reflist">
                <ol class="references">
                    <li id="q1"><span class="reference-text"><a href="https://quick.example.org/story">Story</a></span></li>
                    <li id="q2"><span class="reference-text"><a href="https://quick.example.org/story">Story</a></span></li>
                </ol>
            </div>
        </div>
    </body></html>`);

    const doc = dom.window.document;
    const notifications = [];
    const savedCalls = [];
    const loadedStyles = [];
    const pageWikitext = 'प्रथम<ref>{{cite web|url=https://quick.example.org/story|title=Story}}</ref> द्वितीय<ref>{{cite web|url=https://quick.example.org/story|title=Story}}</ref>\n== सन्दर्भ ==\n{{सन्दर्भसूची}}';

    const mockMw = {
        loader: {
            load(styleName) { loadedStyles.push(styleName); }
        },
        config: {
            get(k) {
                if (k === 'wgPageName') return 'तत्काल_सुधार_परीक्षण';
                if (k === 'wgCategories') return [];
                return null;
            }
        },
        util: {
            addCSS() {},
            getUrl(t, params) {
                return '/wiki/' + t + (params ? '?' + new URLSearchParams(params).toString() : '');
            }
        },
        notify(msg, opts) {
            notifications.push({ msg, opts });
        },
        Api: function () {
            return {
                get() {
                    return Promise.resolve({
                        query: {
                            pages: [{
                                title: 'तत्काल सुधार परीक्षण',
                                revisions: [{
                                    revid: 991,
                                    timestamp: '2026-11-27T00:00:00Z',
                                    slots: { main: { content: pageWikitext } }
                                }]
                            }]
                        }
                    });
                },
                post(params) {
                    if (params.action === 'compare') {
                        return Promise.resolve({
                            compare: { body: '<tr><td class="diff-addedline">merged ref diff</td></tr>' }
                        });
                    }
                    return Promise.resolve({});
                },
                postWithToken(tokenType, params) {
                    savedCalls.push({ tokenType, params });
                    return Promise.resolve({ edit: { result: 'Success' } });
                }
            };
        }
    };

    await initOnPageDuplicateChecker(doc, mockMw);
    const quickBtn = doc.querySelector('.drm-onpage-quickfix-btn');
    assert.ok(quickBtn);
    assert.ok(quickBtn.textContent.includes('यहीं प्रीव्यू एवं ठीक करें'));

    quickBtn.click();
    await new Promise((r) => setTimeout(r, 40));

    assert.ok(loadedStyles.includes('mediawiki.diff.styles'));
    const modal = doc.querySelector('.drm-quickfix-overlay');
    assert.ok(modal);
    assert.match(modal.textContent, /संपादन सारांश/);
    assert.match(modal.querySelector('.drm-quickfix-diff').innerHTML, /merged ref diff/);

    const saveBtn = modal.querySelector('.drm-quickfix-save-btn');
    assert.equal(saveBtn.disabled, false);
    saveBtn.click();
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(savedCalls.length, 1);
    assert.equal(savedCalls[0].tokenType, 'csrf');
    assert.equal(savedCalls[0].params.title, 'तत्काल सुधार परीक्षण');
    assert.match(savedCalls[0].params.text, /<ref name="/);
    assert.match(savedCalls[0].params.text, /\/>/);
    assert.equal(notifications.length, 1);
    assert.ok(notifications[0].msg.includes('सहेजा गया'));
});

test('v6.2: onPageChecker quick-fix modal .drm-quickfix-rp-chk toggles {{rp}} consolidation and saves', async () => {
    const dom = new JSDOM(`<!DOCTYPE html><html><body>
        <div class="mw-parser-output">
            <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>
            <div class="reflist">
                <ol class="references">
                    <li id="rp1"><span class="reference-text"><a href="https://rp.example.org/book">Book</a></span></li>
                    <li id="rp2"><span class="reference-text"><a href="https://rp.example.org/book">Book</a></span></li>
                </ol>
            </div>
        </div>
    </body></html>`);

    const doc = dom.window.document;
    const savedCalls = [];
    const pageWikitext = 'वाक्य १<ref>{{cite book|url=https://rp.example.org/book|title=Book|pages=47–49}}</ref> वाक्य २<ref>{{cite book|url=https://rp.example.org/book|title=Book|pages=54–74}}</ref>\n== सन्दर्भ ==\n{{सन्दर्भसूची}}';

    const mockMw = {
        loader: { load() {} },
        config: {
            get(k) {
                if (k === 'wgPageName') return 'Rp_Modal_Test';
                if (k === 'wgCategories') return [];
                return null;
            }
        },
        util: {
            addCSS() {},
            getUrl(t, params) { return '/wiki/' + t + (params ? '?' + new URLSearchParams(params).toString() : ''); }
        },
        notify() {},
        Api: function () {
            return {
                get() {
                    return Promise.resolve({
                        query: {
                            pages: [{
                                title: 'Rp Modal Test',
                                revisions: [{
                                    revid: 888,
                                    timestamp: '2026-11-27T02:00:00Z',
                                    slots: { main: { content: pageWikitext } }
                                }]
                            }]
                        }
                    });
                },
                post(params) {
                    if (params.action === 'compare') {
                        return Promise.resolve({ compare: { body: '<tr><td>{{rp|47–49}}</td></tr>' } });
                    }
                    return Promise.resolve({});
                },
                postWithToken(tokenType, params) {
                    savedCalls.push({ tokenType, params });
                    return Promise.resolve({ edit: { result: 'Success' } });
                }
            };
        }
    };

    await initOnPageDuplicateChecker(doc, mockMw);
    doc.querySelector('.drm-onpage-quickfix-btn').click();
    await new Promise((r) => setTimeout(r, 40));

    const modal = doc.querySelector('.drm-quickfix-overlay');
    const saveBtn = modal.querySelector('.drm-quickfix-save-btn');
    const rpChk = modal.querySelector('.drm-quickfix-rp-chk');
    assert.ok(rpChk);
    // Without {{rp}} checked, differing page citations stay separated -> Save remains disabled
    assert.equal(saveBtn.disabled, true);

    // Toggle {{rp}} checkbox ON -> modal re-computes diff and enables Save
    rpChk.checked = true;
    rpChk.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(saveBtn.disabled, false);
    assert.match(modal.querySelector('.drm-quickfix-diff').innerHTML, /\{\{rp\|47–49\}\}/);

    saveBtn.click();
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(savedCalls.length, 1);
    assert.ok(savedCalls[0].params.text.includes('{{rp|47–49}}'));
    assert.ok(savedCalls[0].params.text.includes('{{rp|54–74}}'));
});

test('v6.3: onPageChecker quick-fix modal switches between Wikitext Diff and Visual Diff + Full Preview', async () => {
    const dom = new JSDOM(`<!DOCTYPE html><html><body>
        <div class="mw-parser-output">
            <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>
            <div class="reflist">
                <ol class="references">
                    <li id="v1"><span class="reference-text"><a href="https://vis.example.org/p">VisRef</a></span></li>
                    <li id="v2"><span class="reference-text"><a href="https://vis.example.org/p">VisRef</a></span></li>
                </ol>
            </div>
        </div>
    </body></html>`);

    const doc = dom.window.document;
    const parseCalls = [];
    const pageWikitext = 'प्रथम वाक्य<ref>{{cite web|url=https://vis.example.org/p|title=VisRef}}</ref> द्वितीय वाक्य<ref>{{cite web|url=https://vis.example.org/p|title=VisRef}}</ref>\n== सन्दर्भ ==\n{{सन्दर्भसूची}}';

    const mockMw = {
        loader: { load() {} },
        config: {
            get(k) {
                if (k === 'wgPageName') return 'Visual_Modal_Test';
                if (k === 'wgCategories') return [];
                return null;
            }
        },
        util: {
            addCSS() {},
            getUrl(t, params) { return '/wiki/' + t + (params ? '?' + new URLSearchParams(params).toString() : ''); }
        },
        notify() {},
        Api: function () {
            return {
                get() {
                    return Promise.resolve({
                        query: {
                            pages: [{
                                title: 'Visual Modal Test',
                                revisions: [{
                                    revid: 901,
                                    timestamp: '2026-11-27T03:00:00Z',
                                    slots: { main: { content: pageWikitext } }
                                }]
                            }]
                        }
                    });
                },
                post(params) {
                    if (params.action === 'compare') {
                        return Promise.resolve({ compare: { body: '<tr><td class="diff-addedline">wikitext diff row</td></tr>' } });
                    }
                    if (params.action === 'parse') {
                        parseCalls.push(params.text);
                        const isNew = String(params.text || '').includes('name=');
                        const html = isNew
                            ? '<p>प्रथम वाक्य<sup class="reference">[1]</sup> द्वितीय वाक्य<sup class="reference">[1]</sup></p><ol class="references"><li><span class="mw-cite-backlink"><a>↑</a> <a>^</a></span> <span class="reference-text">VisRef</span></li></ol>'
                            : '<p>प्रथम वाक्य<sup class="reference">[1]</sup> द्वितीय वाक्य<sup class="reference">[2]</sup></p><ol class="references"><li><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text">VisRef</span></li><li><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text">VisRef</span></li></ol>';
                        return Promise.resolve({ parse: { text: html } });
                    }
                    return Promise.resolve({});
                },
                postWithToken() {
                    return Promise.resolve({ edit: { result: 'Success' } });
                }
            };
        }
    };

    await initOnPageDuplicateChecker(doc, mockMw);
    doc.querySelector('.drm-onpage-quickfix-btn').click();
    await new Promise((r) => setTimeout(r, 40));

    const modal = doc.querySelector('.drm-quickfix-overlay');
    assert.ok(modal.querySelector('.drm-quickfix-diff').innerHTML.includes('wikitext diff row'));

    // Switch to Visual Diff & Preview tab
    const visTab = modal.querySelector('.drm-quickfix-tab-visual');
    assert.ok(visTab);
    visTab.click();
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(parseCalls.length, 2);
    const vDiff = modal.querySelector('.drm-vdiff-container');
    assert.ok(vDiff);
    assert.match(vDiff.textContent, /सन्दर्भ क्रमांक:\s*2\s*→\s*1/);
    assert.ok(modal.querySelector('.drm-vdiff-ref-removed'));

    // Toggle full preview subtab
    modal.querySelector('.drm-vdiff-subtab-btn[data-vview="full"]').click();
    assert.equal(modal.querySelector('.drm-vdiff-diff-pane').style.display, 'none');
    assert.equal(modal.querySelector('.drm-vdiff-full-pane').style.display, '');

    // Switch back to Wikitext Diff tab
    modal.querySelector('.drm-quickfix-tab-wikitext').click();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(modal.querySelector('.drm-quickfix-diff').innerHTML.includes('wikitext diff row'));
});

test('onPageChecker duplicate-references-table wraps extremely long URLs with fixed layout without truncating them', async () => {
    const longUrl = 'https://archive.example.org/details/long-hindi-slug-' + 'abcde12345'.repeat(28) + '/page/77';
    assert.ok(longUrl.length > 300);

    const dom = new JSDOM(`<!DOCTYPE html><html><body>
        <div class="mw-parser-output">
            <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>
            <div class="reflist">
                <ol class="references">
                    <li id="lu1"><span class="reference-text"><a href="${longUrl}">${longUrl}</a></span></li>
                    <li id="lu2"><span class="reference-text"><a href="${longUrl}">${longUrl}</a></span></li>
                </ol>
            </div>
        </div>
    </body></html>`);

    const doc = dom.window.document;
    let capturedCss = '';
    const mockMw = {
        loader: { load() {} },
        config: { get: (k) => (k === 'wgPageName' ? 'Long_URL_OnPage_Test' : []) },
        util: {
            addCSS(css) { capturedCss += String(css || ''); },
            getUrl: (t) => '/wiki/' + t
        },
        notify() {},
        Api: function () {
            return { get: () => Promise.resolve({}), post: () => Promise.resolve({}) };
        }
    };

    await initOnPageDuplicateChecker(doc, mockMw);
    assert.ok(capturedCss.includes('.duplicate-references-table') && capturedCss.includes('table-layout: fixed'));
    assert.ok(capturedCss.includes('.drm-onpage-url') && capturedCss.includes('word-break: break-all'));
    const link = doc.querySelector('.duplicate-references-table a.drm-onpage-url');
    assert.ok(link, 'On-page details table must tag URL link with .drm-onpage-url');
    assert.equal(link.textContent, longUrl, 'Full URL must NOT be shortened in on-page table');
});

