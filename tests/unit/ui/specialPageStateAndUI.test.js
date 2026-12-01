'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

const { createSpecialPageState } = require('../../../src/ui/specialPageState');
const { initUnifiedDupRefUI } = require('../../../src/ui/specialPageUI');
const { bootstrapDupRefFixer } = require('../../../src/ui/bootstrap');
const { buildVisualDiffAndPreviewHtml, VISUAL_PREVIEW_CSS } = require('../../../src/dom/visualPreview');

function createMiniJQuery(doc) {
    function wrap(input) {
        let els = [];
        if (!input) {
            els = [];
        } else if (typeof input === 'string') {
            const trimmed = input.trim();
            if (trimmed.charAt(0) === '<') {
                const tpl = doc.createElement('template');
                tpl.innerHTML = trimmed;
                els = Array.from(tpl.content.childNodes).filter((n) => n.nodeType === 1);
            } else {
                els = queryWithPseudo(doc, trimmed);
            }
        } else if (input._isMiniJq) {
            return input;
        } else if (Array.isArray(input)) {
            els = input.filter(Boolean);
        } else if (input.nodeType) {
            els = [input];
        }

        const api = {
            _isMiniJq: true,
            length: els.length,
            0: els[0],
            html(val) {
                if (val === undefined) return els[0] ? els[0].innerHTML : '';
                els.forEach((el) => { el.innerHTML = val; });
                return api;
            },
            text(val) {
                if (val === undefined) return els[0] ? els[0].textContent : '';
                els.forEach((el) => { el.textContent = val; });
                return api;
            },
            val(val) {
                if (val === undefined) return els[0] ? els[0].value : '';
                els.forEach((el) => { el.value = val; });
                return api;
            },
            attr(name, val) {
                if (val === undefined) return els[0] ? els[0].getAttribute(name) : undefined;
                els.forEach((el) => { el.setAttribute(name, val); });
                return api;
            },
            prop(name, val) {
                if (val === undefined) return els[0] ? Boolean(els[0][name]) : false;
                els.forEach((el) => { el[name] = val; });
                return api;
            },
            css(propOrObj, val) {
                els.forEach((el) => {
                    if (typeof propOrObj === 'string') {
                        el.style[propOrObj] = val;
                    } else if (propOrObj && typeof propOrObj === 'object') {
                        Object.assign(el.style, propOrObj);
                    }
                });
                return api;
            },
            show() {
                els.forEach((el) => { el.style.display = ''; });
                return api;
            },
            hide() {
                els.forEach((el) => { el.style.display = 'none'; });
                return api;
            },
            toggle(flag) {
                if (flag === undefined) {
                    els.forEach((el) => {
                        el.style.display = el.style.display === 'none' ? '' : 'none';
                    });
                } else {
                    els.forEach((el) => { el.style.display = flag ? '' : 'none'; });
                }
                return api;
            },
            is(sel) {
                if (!els[0]) return false;
                if (sel === ':checked') return Boolean(els[0].checked);
                if (sel === ':visible') return els[0].style.display !== 'none';
                return els[0].matches ? els[0].matches(sel) : false;
            },
            addClass(cls) {
                els.forEach((el) => el.classList.add(...cls.split(/\s+/).filter(Boolean)));
                return api;
            },
            removeClass(cls) {
                els.forEach((el) => el.classList.remove(...cls.split(/\s+/).filter(Boolean)));
                return api;
            },
            find(sel) {
                const found = [];
                els.forEach((el) => {
                    found.push(...queryWithPseudo(el, sel));
                });
                return wrap(found);
            },
            closest(sel) {
                if (!els[0] || !els[0].closest) return wrap([]);
                return wrap(els[0].closest(sel));
            },
            next(sel) {
                if (!els[0]) return wrap([]);
                const nx = els[0].nextElementSibling;
                if (!nx) return wrap([]);
                if (sel && !(nx.matches && nx.matches(sel))) return wrap([]);
                return wrap([nx]);
            },
            prev(sel) {
                if (!els[0]) return wrap([]);
                const pv = els[0].previousElementSibling;
                if (!pv) return wrap([]);
                if (sel && !(pv.matches && pv.matches(sel))) return wrap([]);
                return wrap([pv]);
            },
            after(content) {
                if (!els[0] || !els[0].parentNode) return api;
                const nodes = wrap(content);
                for (let i = 0; i < nodes.length; i++) {
                    els[0].parentNode.insertBefore(nodes[i], els[0].nextSibling);
                }
                return api;
            },
            append(...args) {
                if (!els[0]) return api;
                args.forEach((arg) => {
                    const items = wrap(arg);
                    for (let i = 0; i < items.length; i++) {
                        els[0].appendChild(items[i]);
                    }
                });
                return api;
            },
            empty() {
                els.forEach((el) => { el.innerHTML = ''; });
                return api;
            },
            remove() {
                els.forEach((el) => { if (el.parentNode) el.parentNode.removeChild(el); });
                return api;
            },
            each(fn) {
                els.forEach((el, idx) => fn.call(el, idx, el));
                return api;
            },
            eq(idx) {
                return wrap(els[idx] ? [els[idx]] : []);
            },
            last() {
                return wrap(els.length ? [els[els.length - 1]] : []);
            },
            filter(fn) {
                return wrap(els.filter((el, idx) => fn.call(el, idx, el)));
            },
            scrollTop(v) {
                if (els[0] && v !== undefined) els[0].scrollTop = v;
                return api;
            },
            focus() {
                if (els[0] && els[0].focus) els[0].focus();
                return api;
            },
            on(ev, selOrFn, maybeFn) {
                if (typeof selOrFn === 'function') {
                    els.forEach((el) => el.addEventListener(ev, selOrFn));
                } else if (typeof maybeFn === 'function') {
                    els.forEach((el) => {
                        el.addEventListener(ev, function (e) {
                            const target = e.target && e.target.closest ? e.target.closest(selOrFn) : null;
                            if (target && el.contains(target)) {
                                maybeFn.call(target, e);
                            }
                        });
                    });
                }
                return api;
            },
            trigger(ev) {
                els.forEach((el) => {
                    el.dispatchEvent(new doc.defaultView.Event(ev, { bubbles: true }));
                });
                return api;
            }
        };

        els.forEach((el, idx) => { api[idx] = el; });
        return api;
    }

    function queryWithPseudo(root, selector) {
        if (selector.includes(':not(:disabled)')) {
            const cleanSel = selector.replace(':not(:disabled)', '');
            return Array.from(root.querySelectorAll(cleanSel)).filter((el) => !el.disabled);
        }
        return Array.from(root.querySelectorAll(selector));
    }

    const jq = function (arg) {
        if (typeof arg === 'function') {
            arg();
            return;
        }
        return wrap(arg);
    };
    return jq;
}

function flushAsync() {
    return new Promise((r) => setTimeout(r, 30));
}

test('createSpecialPageState tracks minSimPct cache versioning, store sync, and prefilter preservation', () => {
    const state = createSpecialPageState();
    state.setScanResult('PageA', { duplicateInfo: [{ url: 'https://a.com' }], alreadyTagged: false, isGAFA: false }, 0);
    assert.ok(state.getCachedScanResult('PageA', 0, true));

    // Changing minSimPct invalidates cache
    assert.equal(state.setMinSimPct(75), true);
    assert.equal(state.getCachedScanResult('PageA', 75, true), null);

    // skipTagged respected on cache hit
    state.setScanResult('TaggedPage', { duplicateInfo: [{ url: 'https://b.com' }], alreadyTagged: true, isGAFA: false }, 75);
    const hitSkip = state.getCachedScanResult('TaggedPage', 75, true);
    assert.equal(hitSkip.shouldSkip, true);
    const hitNoSkip = state.getCachedScanResult('TaggedPage', 75, false);
    assert.equal(hitNoSkip.shouldSkip, false);

    // removeDoneResultEntries syncs stores
    state.fixResultsStore.DonePage = { changed: true };
    state.scanResultsStore.DonePage = { duplicateInfo: [] };
    state.removeDoneResultEntries(['DonePage']);
    assert.equal(state.fixResultsStore.DonePage, undefined);
    assert.equal(state.scanResultsStore.DonePage, undefined);

    // buildPrefilterRemainingBoxA deduplicates and preserves untested titles
    const remaining = state.buildPrefilterRemainingBoxA(['Confirmed1'], ['UntestedS2', 'Confirmed1'], ['UntestedS1']);
    assert.deepEqual(remaining, ['Confirmed1', 'UntestedS2', 'UntestedS1']);

    // Tier 5: underscore vs space title normalization in scanResultsStore & fixResultsStore
    state.setScanResult('कैश परीक्षण', { duplicateInfo: [{ url: 'https://c.com' }], alreadyTagged: false, isGAFA: false }, 75);
    assert.ok(state.getCachedScanResult('कैश_परीक्षण', 75, true));
    state.markScanResultTagged('कैश_परीक्षण');
    assert.equal(state.getCachedScanResult('कैश परीक्षण', 75, true).shouldSkip, true);

    state.setFixResult('सुधार परीक्षण', { changed: true });
    assert.deepEqual(state.getFixResult('सुधार_परीक्षण'), { changed: true });
    state.removeDoneResultEntries(['कैश_परीक्षण', 'सुधार_परीक्षण']);
    assert.equal(state.getCachedScanResult('कैश परीक्षण', 75, false), null);
    assert.equal(state.getFixResult('सुधार परीक्षण'), undefined);
});

test('SpecialPageUI fixes clean-btn numeric titles, min-sim cache, prefilter Stop, logged-out guard, clear-done sync, clipboard fallback, and safe template removal', async () => {
    const dom = new JSDOM('<!DOCTYPE html><html><body><h1 id="firstHeading"></h1><div id="mw-content-text"></div></body></html>', {
        url: 'https://hi.wikipedia.org/wiki/Special:BlankPage/DupRef'
    });
    const doc = dom.window.document;
    const $j = createMiniJQuery(doc);

    const notifications = [];
    let parseCallCount = 0;
    let execCommandCalled = false;
    doc.execCommand = (cmd) => {
        if (cmd === 'copy') execCommandCalled = true;
        return true;
    };

    const mockMw = {
        config: {
            get(k) {
                if (k === 'wgUserName') return null; // logged-out user
                return null;
            }
        },
        util: {
            addCSS() {},
            getUrl(title, params) {
                return '/wiki/' + encodeURIComponent(title) + (params ? '?' + new URLSearchParams(params).toString() : '');
            },
            getParamValue() { return null; }
        },
        html: {
            escape(s) {
                return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
            }
        },
        loader: { load() {} },
        notify(msg, opts) { notifications.push({ msg, opts }); },
        Api: function () {
            return {
                get(params) {
                    if (params.action === 'parse') {
                        parseCallCount++;
                        return Promise.resolve({
                            parse: {
                                title: params.page,
                                categories: [],
                                text: '<ol class="references">' +
                                    '<li id="r1"><span class="reference-text"><a href="https://example.com/dup">Long citation text alpha beta gamma</a></span></li>' +
                                    '<li id="r2"><span class="reference-text"><a href="https://example.com/dup">Short</a></span></li>' +
                                    '</ol>'
                            }
                        });
                    }
                    if (params.action === 'query' && params.prop === 'revisions') {
                        return Promise.resolve({
                            query: {
                                pages: [{
                                    title: params.titles,
                                    revisions: [{
                                        revid: 101,
                                        timestamp: '2026-11-26T00:00:00Z',
                                        slots: {
                                            main: {
                                                // Two DOI duplicates that exact_only CANNOT merge -> template must NOT be removed!
                                                content: 'A<ref>{{cite journal|doi=10.1000/x|title=Long Title}}</ref> ' +
                                                    'B<ref>{{cite journal|doi=10.1000/x|title=Short}}</ref>\n' +
                                                    '== सन्दर्भ ==\n{{Duplicated citations|date=नवम्बर 2026}}\n{{reflist}}'
                                            }
                                        }
                                    }]
                                }]
                            }
                        });
                    }
                    return Promise.resolve({});
                },
                post(params) {
                    if (params.action === 'query') {
                        const titles = Array.isArray(params.titles) ? params.titles : [params.titles];
                        return new Promise((resolve) => {
                            setTimeout(() => {
                                resolve({
                                    query: {
                                        pages: titles.map((t) => ({
                                            title: t,
                                            categories: [],
                                            revisions: [{
                                                slots: {
                                                    main: {
                                                        content: '<ref>https://example.com/a</ref><ref>https://example.com/a</ref>'
                                                    }
                                                }
                                            }]
                                        }))
                                    }
                                });
                            }, 20);
                        });
                    }
                    return Promise.resolve({});
                },
                postWithToken() {
                    return Promise.resolve({ edit: { result: 'Success' } });
                }
            };
        }
    };

    initUnifiedDupRefUI('scan', {
        window: dom.window,
        document: doc,
        mw: mockMw,
        jQuery: $j
    });

    // 1. #drm-clean-btn preserves numeric-prefix titles
    $j('#drm-input-a').val('1. [[1857 का भारतीय स्वतंत्रता संग्राम]]\n* 2024 के भारतीय आम चुनाव');
    $j('#drm-clean-btn').trigger('click');
    assert.equal($j('#drm-input-a').val(), '1857 का भारतीय स्वतंत्रता संग्राम\n2024 के भारतीय आम चुनाव');

    // 2. #drm-load-my-next guards logged-out wgUserName === null
    $j('#drm-load-my-next').trigger('click');
    await flushAsync();
    assert.ok(notifications.some((n) => n.msg.includes('लॉग-इन')));

    // 3. Tab switch does not clobber user-selected #drm-source-type
    $j('#drm-source-type').val('cat').trigger('change');
    $j('#drm-tab-fix').trigger('click');
    assert.equal($j('#drm-source-type').val(), 'cat');
    $j('#drm-tab-scan').trigger('click');
    assert.equal($j('#drm-source-type').val(), 'cat');

    // 4. Changing #drm-min-sim invalidates scanResultsStore
    $j('#drm-input-a').val('PageOne');
    $j('#drm-min-sim').val('0').trigger('change');
    $j('#drm-scan-start-btn').trigger('click');
    await flushAsync();
    assert.equal(parseCallCount, 1);
    assert.equal($j('#drm-results-tbody tr.drm-result-row').length, 1);

    // Re-scan at same min-sim=0 hits cache (parseCallCount stays 1)
    $j('#drm-scan-start-btn').trigger('click');
    await flushAsync();
    assert.equal(parseCallCount, 1);

    // Change min-sim to 90 -> cache invalidated -> re-scan calls parse again (parseCallCount becomes 2) and finds 0 dups
    $j('#drm-min-sim').val('90').trigger('change');
    $j('#drm-input-a').val('PageOne');
    $j('#drm-scan-start-btn').trigger('click');
    await flushAsync();
    assert.equal(parseCallCount, 2);

    // 5. #drm-copy-report-btn fallback when navigator.clipboard is absent
    $j('#drm-min-sim').val('0').trigger('change');
    $j('#drm-input-a').val('ReportPage');
    $j('#drm-scan-start-btn').trigger('click');
    await flushAsync();
    $j('#drm-copy-report-btn').trigger('click');
    await flushAsync();
    assert.equal(execCommandCalled, true);

    // 6. #drm-clear-done-rows-btn purges done rows from scanResultsStore too
    $j('#drm-results-tbody tr.drm-result-row').attr('data-done', '1');
    $j('#drm-clear-done-rows-btn').prop('disabled', false).trigger('click');
    assert.equal($j('#drm-results-tbody tr.drm-result-row').length, 0);
    assert.equal($j('#drm-copy-report-btn').is(':visible'), false);

    // 7. Prefilter Stop mid-Stage 1 preserves untested Box 2A titles
    const bigList = [];
    for (let i = 1; i <= 30; i++) bigList.push('Article_' + i);
    $j('#drm-input-a').val(bigList.join('\n'));
    $j('#drm-filter-type').val('wikitext_fast');
    $j('#drm-prefilter-btn').trigger('click');
    // Stop immediately while batch 1 is in flight (batch 2 = Article_26..30 untouched)
    setTimeout(() => { $j('#drm-stop-btn').trigger('click'); }, 5);
    await new Promise((r) => setTimeout(r, 80));
    const remainingAfterStop = $j('#drm-input-a').val().split('\n').filter(Boolean);
    assert.ok(remainingAfterStop.includes('Article_26'));
    assert.ok(remainingAfterStop.includes('Article_30'));

    // 8. #drm-remove-tpl-if-clean does NOT strip {{Duplicated citations}} when unresolved duplicates remain under exact_only
    $j('#drm-tab-fix').trigger('click');
    $j('#drm-input-a').val('UnresolvedDoiPage');
    $j('#drm-match-rule').val('exact_only');
    $j('#drm-remove-tpl-if-clean').prop('checked', true);
    $j('#drm-fix-start-btn').trigger('click');
    await flushAsync();
    assert.ok($j('#drm-input-b').val().includes('UnresolvedDoiPage [कोई बदलाव अपेक्षित नहीं]'));
});

test('bootstrapDupRefFixer routes Special:BlankPage/DupRef, RefResolver, portlets, and on-page checker', async () => {
    // 1. Special:BlankPage/DupRef?targetpage=भारत&mode=fix
    const dom1 = new JSDOM('<!DOCTYPE html><html><body><div id="p-tb"><ul></ul></div><div id="p-navigation"><ul></ul></div><h1 id="firstHeading"></h1><div id="mw-content-text"></div></body></html>', {
        url: 'https://hi.wikipedia.org/wiki/Special:BlankPage/DupRef?targetpage=%E0%A4%AD%E0%A4%BE%E0%A4%B0%E0%A4%A4&mode=fix'
    });
    const jq1 = createMiniJQuery(dom1.window.document);
    const portlets1 = [];
    const mw1 = {
        loader: { using(_mods, cb) { cb(); }, load() {} },
        util: {
            getUrl(t, p) { return '/wiki/' + t + (p ? '?' + new URLSearchParams(p).toString() : ''); },
            addPortletLink(p, href, text, id) { portlets1.push({ p, href, text, id }); },
            addCSS() {},
            getParamValue(k) {
                return new URLSearchParams(dom1.window.location.search).get(k);
            }
        },
        config: {
            get(k) {
                if (k === 'wgCanonicalSpecialPageName') return 'Blankpage';
                if (k === 'wgPageName') return 'विशेष:खाली_पृष्ठ/DupRef';
                if (k === 'wgTitle') return 'खाली पृष्ठ/DupRef';
                if (k === 'wgNamespaceNumber') return -1;
                if (k === 'wgAction') return 'view';
                return null;
            }
        },
        html: { escape: (s) => String(s) },
        notify() {},
        Api: function () { return {}; }
    };

    bootstrapDupRefFixer(dom1.window, dom1.window.document, mw1, jq1);
    assert.ok(portlets1.some((p) => p.id === 't-dupref-manager'));
    assert.ok(portlets1.some((p) => p.id === 'n-dupref-manager'));
    assert.equal(jq1('#drm-input-a').val(), 'भारत');
    assert.ok(jq1('#drm-tab-fix')[0].classList.contains('drm-tab-active'));

    // 2. Mainspace view page triggers on-page checker and adds p-cactions link
    const dom2 = new JSDOM(`<!DOCTYPE html><html><body>
        <div id="p-tb"><ul></ul></div>
        <div id="p-cactions"><ul></ul></div>
        <div class="mw-parser-output">
            <div class="mw-heading mw-heading2"><h2 id="सन्दर्भ">सन्दर्भ</h2></div>
            <ol class="references">
                <li id="r1"><span class="reference-text"><a href="https://example.com/1">Ref 1</a></span></li>
                <li id="r2"><span class="reference-text"><a href="https://example.com/1">Ref 1</a></span></li>
            </ol>
        </div>
    </body></html>`, { url: 'https://hi.wikipedia.org/wiki/भारत' });
    const jq2 = createMiniJQuery(dom2.window.document);
    const portlets2 = [];
    const mw2 = {
        loader: { using(_mods, cb) { cb(); }, load() {} },
        util: {
            getUrl(t, p) { return '/wiki/' + t + (p ? '?' + new URLSearchParams(p).toString() : ''); },
            addPortletLink(p, href, text, id) { portlets2.push({ p, href, text, id }); },
            addCSS() {},
            getParamValue() { return null; }
        },
        config: {
            get(k) {
                if (k === 'wgNamespaceNumber') return 0;
                if (k === 'wgAction') return 'view';
                if (k === 'wgPageName') return 'भारत';
                if (k === 'wgCategories') return [];
                return null;
            }
        },
        notify() {},
        Api: function () { return {}; }
    };

    bootstrapDupRefFixer(dom2.window, dom2.window.document, mw2, jq2);
    await flushAsync();
    assert.ok(portlets2.some((p) => p.id === 'ca-dupref-fix-current'));
    assert.equal(dom2.window.document.querySelectorAll('.duplicate-references-table').length, 1);
});

test('v6.5 VisualPreview & SpecialPageUI: highlights shifted-up refs in purple with ^ badge, tooltip & legend while preserving red/green and canonical badges', async () => {
    const visDom = new JSDOM('<!DOCTYPE html><html><body><div id="vis"></div></body></html>');
    const visDoc = visDom.window.document;

    // 5 refs initially: [1] SrcA, [2] SrcB, [3] SrcA (dup of [1] -> merges to [1]), [4] SrcC (-> shifts up to ^[3]), [5] SrcD (-> shifts up to ^[4])
    const oldHtml = [
        '<div class="mw-parser-output">',
        '<p>पहला तथ्य<sup id="cite_ref-1" class="reference"><a href="#cite_note-1">[1]</a></sup> और दूसरा<sup id="cite_ref-2" class="reference"><a href="#cite_note-2">[2]</a></sup>।</p>',
        '<p>दोहराया तथ्य<sup id="cite_ref-3" class="reference"><a href="#cite_note-3">[3]</a></sup>।</p>',
        '<p>अन्य चौथा तथ्य<sup id="cite_ref-4" class="reference"><a href="#cite_note-4">[4]</a></sup> और पांचवा<sup id="cite_ref-5" class="reference"><a href="#cite_note-5">[5]</a></sup>।</p>',
        '<ol class="references">',
        '<li id="cite_note-1"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://a.example/1">स्रोत क</a></span></li>',
        '<li id="cite_note-2"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://b.example/2">स्रोत ख</a></span></li>',
        '<li id="cite_note-3"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://a.example/1">स्रोत क</a></span></li>',
        '<li id="cite_note-4"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://c.example/4">स्रोत ग</a></span></li>',
        '<li id="cite_note-5"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://d.example/5">स्रोत घ</a></span></li>',
        '</ol>',
        '</div>'
    ].join('');

    const newHtml = [
        '<div class="mw-parser-output">',
        '<p>पहला तथ्य<sup id="cite_ref-a_1-0" class="reference"><a href="#cite_note-a-1">[1]</a></sup> और दूसरा<sup id="cite_ref-2" class="reference"><a href="#cite_note-2">[2]</a></sup>।</p>',
        '<p>दोहराया तथ्य<sup id="cite_ref-a_1-1" class="reference"><a href="#cite_note-a-1">[1]</a></sup>।</p>',
        '<p>अन्य चौथा तथ्य<sup id="cite_ref-4" class="reference"><a href="#cite_note-4">[3]</a></sup> और पांचवा<sup id="cite_ref-5" class="reference"><a href="#cite_note-5">[4]</a></sup>।</p>',
        '<ol class="references">',
        '<li id="cite_note-a-1"><span class="mw-cite-backlink"><a>↑</a> <a>^</a></span> <span class="reference-text"><a href="https://a.example/1">स्रोत क</a></span></li>',
        '<li id="cite_note-2"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://b.example/2">स्रोत ख</a></span></li>',
        '<li id="cite_note-4"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://c.example/4">स्रोत ग</a></span></li>',
        '<li id="cite_note-5"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://d.example/5">स्रोत घ</a></span></li>',
        '</ol>',
        '</div>'
    ].join('');

    const rendered = buildVisualDiffAndPreviewHtml(visDoc, oldHtml, newHtml, {});
    const host = visDoc.getElementById('vis');
    host.innerHTML = rendered;

    // Legend explains purple + ^ and VISUAL_PREVIEW_CSS defines distinct purple styling
    const legend = host.querySelector('.drm-vdiff-legend');
    assert.ok(legend, 'Legend bar must be present');
    assert.match(legend.textContent, /नीचे से ऊपर खिसका/);
    assert.ok(VISUAL_PREVIEW_CSS.includes('.drm-vdiff-ref-shifted') && VISUAL_PREVIEW_CSS.includes('#f3e8ff') && VISUAL_PREVIEW_CSS.includes('#5b21b6'));

    // Direct merge [3] -> [1] keeps red strikethrough + green in inline diff
    const delInline = host.querySelector('.drm-vdiff-inline-del');
    const addInline = host.querySelector('.drm-vdiff-inline-add');
    assert.ok(delInline && delInline.textContent.includes('[3]'));
    assert.ok(addInline && addInline.textContent.includes('[1]'));

    // Frontier shift [4]->[3] is visible inline with purple class, ^ badge, and tooltip,
    // while contiguous uniform cascade [5]->[4] stays normal with hover tooltip (not purple or fake red/green).
    const inlineShifts = Array.from(host.querySelectorAll('.drm-vdiff-inline-shifted'));
    assert.equal(inlineShifts.length, 1);
    assert.equal(inlineShifts[0].textContent, '^[3]');
    assert.equal(inlineShifts[0].getAttribute('title'), 'नीचे से ऊपर खिसका: [4] → [3]');

    const inlineCascades = Array.from(host.querySelectorAll('.drm-vdiff-inline-cascade'));
    assert.equal(inlineCascades.length, 1);
    assert.equal(inlineCascades[0].textContent, '[4]');
    assert.match(inlineCascades[0].getAttribute('title'), /\[5\] → \[4\]/);

    // Section 2 Left (original) list shows ONLY purple `(खिसका: [4] → [3])` badge (NOT whole-row purple),
    // while Section 2 Right (new) list makes the entire [4]->[3] reference purple with `(नीचे से ऊपर खिसका: [4] → [3])`.
    const origShiftBadges = Array.from(host.querySelectorAll('.drm-vdiff-badge-orig-shift'));
    assert.equal(origShiftBadges.length, 1);
    assert.equal(origShiftBadges[0].textContent, '(खिसका: [4] → [3])');
    const origShiftRow = origShiftBadges[0].closest('li');
    assert.ok(origShiftRow && origShiftRow.classList.contains('drm-vdiff-ref-orig-shifted'));
    assert.equal(origShiftRow.classList.contains('drm-vdiff-ref-shifted-item'), false);
    assert.ok(VISUAL_PREVIEW_CSS.includes('.drm-vdiff-badge-orig-shift') && VISUAL_PREVIEW_CSS.includes('.drm-vdiff-ref-orig-shifted { background:transparent;'));

    const listShifts = Array.from(host.querySelectorAll('.drm-vdiff-ref-shifted-item'));
    assert.equal(listShifts.length, 1);
    assert.equal(listShifts[0].getAttribute('title'), 'नीचे से ऊपर खिसका: [4] → [3]');
    assert.ok(listShifts[0].querySelector('.drm-vdiff-badge-shifted').textContent.includes('^[3]'));
    assert.ok(listShifts[0].textContent.includes('(नीचे से ऊपर खिसका: [4] → [3])'));

    const listCascades = Array.from(host.querySelectorAll('.drm-vdiff-ref-cascade-item'));
    assert.equal(listCascades.length, 2);
    for (const li of listCascades) {
        assert.match(li.getAttribute('title'), /\[5\] → \[4\]/);
        assert.equal(li.querySelector('.drm-vdiff-badge-shifted'), null);
        assert.equal(li.querySelector('.drm-vdiff-badge-orig-shift'), null);
    }

    // SpecialPageUI Fix Mode shows canonical upgrade & enriched field badges
    const uiDom = new JSDOM('<!DOCTYPE html><html><body><h1 id="firstHeading"></h1><div id="mw-content-text"></div></body></html>', {
        url: 'https://hi.wikipedia.org/wiki/Special:BlankPage/DupRef'
    });
    const uiDoc = uiDom.window.document;
    const $ui = createMiniJQuery(uiDoc);
    const uiMw = {
        config: { get: (k) => (k === 'wgUserName' ? 'Vikram' : null) },
        util: { addCSS() {}, getUrl: (t) => '/wiki/' + t, getParamValue: () => null },
        html: { escape: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') },
        loader: { load() {} },
        notify() {},
        Api: function () {
            return {
                get() {
                    return Promise.resolve({
                        query: {
                            pages: [{
                                title: 'CanonicalUIPage',
                                revisions: [{
                                    revid: 300,
                                    timestamp: '2026-11-29T00:00:00Z',
                                    slots: {
                                        main: {
                                            content: [
                                                'अ<ref>https://canon.example.org/p</ref>',
                                                'ब<ref name="CanonRef">{{cite news|url=https://canon.example.org/p|title=मुख्य समाचार|author=राजीव शर्मा|publisher=पत्रिका}}</ref>',
                                                'स<ref>{{cite web|url=https://canon.example.org/p|title=मुख्य समाचार|archive-url=https://web.archive.org/web/2025/https://canon.example.org/p|date=2025-01-01}}</ref>'
                                            ].join(' ')
                                        }
                                    }
                                }]
                            }]
                        }
                    });
                },
                postWithToken: () => Promise.resolve({ edit: { result: 'Success' } })
            };
        }
    };
    initUnifiedDupRefUI('fix', { window: uiDom.window, document: uiDoc, mw: uiMw, jQuery: $ui });
    $ui('#drm-input-a').val('CanonicalUIPage');
    $ui('#drm-fix-op-mode').val('review');
    $ui('#drm-fix-start-btn').trigger('click');
    await flushAsync();

    assert.ok(uiDoc.querySelector('.drm-canonical-badge'), 'Must display canonical selection badge in Fix Mode details');
    assert.ok(uiDoc.querySelector('.drm-enriched-badge'), 'Must display metadata enrichment badge in Fix Mode details');
    assert.match(uiDoc.querySelector('.drm-enriched-badge').textContent, /date.*archive-url/);
});

test('v6.6 VisualPreview: highlights only step-change frontiers and direct-edited shifts in purple while keeping cascades normal with tooltips & isolating multi-list numbering', () => {
    const dom = new JSDOM('<!DOCTYPE html><html><body><div id="host"></div></body></html>');
    const doc = dom.window.document;

    const oldHtml = [
        '<div class="mw-parser-output">',
        '<p>अ<sup class="reference"><a href="#cite_note-1">[1]</a></sup> ब<sup class="reference"><a href="#cite_note-2">[2]</a></sup></p>',
        '<p>स<sup class="reference"><a href="#cite_note-3">[3]</a></sup></p>',
        '<p>द<sup class="reference"><a href="#cite_note-4">[4]</a></sup></p>',
        '<p>ई<sup class="reference"><a href="#cite_note-5">[5]</a></sup></p>',
        '<p>फ<sup class="reference"><a href="#cite_note-6">[6]</a></sup></p>',
        '<p>ग<sup class="reference"><a href="#cite_note-7">[7]</a></sup></p>',
        '<p>ह<sup class="reference"><a href="#cite_note-8">[8]</a></sup></p>',
        '<p>ज<sup class="reference"><a href="#cite_note-9">[9]</a></sup></p>',
        '<p>क<sup class="reference"><a href="#cite_note-10">[10]</a></sup></p>',
        '<p>ल<sup class="reference"><a href="#cite_note-11">[11]</a></sup></p>',
        '<p>म<sup class="reference"><a href="#cite_note-12">[12]</a></sup></p>',
        '<p>न<sup class="reference"><a href="#cite_note-13">[13]</a></sup></p>',
        '<ol class="references">',
        '<li id="cite_note-1"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://a.example/1">स्रोत अ</a></span></li>',
        '<li id="cite_note-2"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://a.example/1">स्रोत अ</a></span></li>',
        '<li id="cite_note-3"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://b.example/3">स्रोत ब</a></span></li>',
        '<li id="cite_note-4"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://c.example/4">स्रोत स</a></span></li>',
        '<li id="cite_note-5"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://d.example/5">https://d.example/5</a></span></li>',
        '<li id="cite_note-6"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://e.example/6">स्रोत ई</a></span></li>',
        '<li id="cite_note-7"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://f.example/7">स्रोत फ</a></span></li>',
        '<li id="cite_note-8"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://g.example/8">स्रोत ग</a></span></li>',
        '<li id="cite_note-9"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://h.example/9">स्रोत ह</a></span></li>',
        '<li id="cite_note-10"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://d.example/5">स्रोत द पूर्ण विवरण व तिथि</a></span></li>',
        '<li id="cite_note-11"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://i.example/11">स्रोत ल</a></span></li>',
        '<li id="cite_note-12"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://j.example/12">स्रोत म</a></span></li>',
        '<li id="cite_note-13"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://k.example/13">स्रोत न</a></span></li>',
        '</ol></div>'
    ].join('');

    const newHtml = [
        '<div class="mw-parser-output">',
        '<p>अ<sup class="reference"><a href="#cite_note-a">[1]</a></sup> ब<sup class="reference"><a href="#cite_note-a">[1]</a></sup></p>',
        '<p>स<sup class="reference"><a href="#cite_note-3">[2]</a></sup></p>',
        '<p>द<sup class="reference"><a href="#cite_note-4">[3]</a></sup></p>',
        '<p>ई<sup class="reference"><a href="#cite_note-d">[4]</a></sup></p>',
        '<p>फ<sup class="reference"><a href="#cite_note-6">[5]</a></sup></p>',
        '<p>ग<sup class="reference"><a href="#cite_note-7">[6]</a></sup></p>',
        '<p>ह<sup class="reference"><a href="#cite_note-8">[7]</a></sup></p>',
        '<p>ज<sup class="reference"><a href="#cite_note-9">[8]</a></sup></p>',
        '<p>क<sup class="reference"><a href="#cite_note-d">[4]</a></sup></p>',
        '<p>ल<sup class="reference"><a href="#cite_note-11">[9]</a></sup></p>',
        '<p>म<sup class="reference"><a href="#cite_note-12">[10]</a></sup></p>',
        '<p>न<sup class="reference"><a href="#cite_note-13">[11]</a></sup></p>',
        '<ol class="references">',
        '<li id="cite_note-a"><span class="mw-cite-backlink"><a>↑</a> <a>^</a></span> <span class="reference-text"><a href="https://a.example/1">स्रोत अ</a></span></li>',
        '<li id="cite_note-3"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://b.example/3">स्रोत ब</a></span></li>',
        '<li id="cite_note-4"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://c.example/4">स्रोत स</a></span></li>',
        '<li id="cite_note-d"><span class="mw-cite-backlink"><a>↑</a> <a>^</a></span> <span class="reference-text"><a href="https://d.example/5">स्रोत द पूर्ण विवरण व तिथि</a></span></li>',
        '<li id="cite_note-6"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://e.example/6">स्रोत ई</a></span></li>',
        '<li id="cite_note-7"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://f.example/7">स्रोत फ</a></span></li>',
        '<li id="cite_note-8"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://g.example/8">स्रोत ग</a></span></li>',
        '<li id="cite_note-9"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://h.example/9">स्रोत ह</a></span></li>',
        '<li id="cite_note-11"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://i.example/11">स्रोत ल</a></span></li>',
        '<li id="cite_note-12"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://j.example/12">स्रोत म</a></span></li>',
        '<li id="cite_note-13"><span class="mw-cite-backlink"><a>↑</a></span> <span class="reference-text"><a href="https://k.example/13">स्रोत न</a></span></li>',
        '</ol></div>'
    ].join('');

    const host = doc.getElementById('host');
    host.innerHTML = buildVisualDiffAndPreviewHtml(doc, oldHtml, newHtml, {});

    // Out of 11 surviving refs: only [3]->[2] (Frontier #1), [5]->[4] (Direct-edited/canonical),
    // and [11]->[9] (Frontier #2) are purple; the 7 uniform cascade refs stay normal.
    const inlineShifts = Array.from(host.querySelectorAll('.drm-vdiff-inline-shifted')).map((el) => el.textContent);
    assert.deepEqual(inlineShifts, ['^[2]', '^[4]', '^[9]']);

    const origShiftBadges = Array.from(host.querySelectorAll('.drm-vdiff-badge-orig-shift')).map((el) => el.textContent);
    assert.deepEqual(origShiftBadges, ['(खिसका: [3] → [2])', '(खिसका: [5] → [4])', '(खिसका: [11] → [9])']);
    const origShiftRows = Array.from(host.querySelectorAll('.drm-vdiff-ref-orig-shifted'));
    assert.equal(origShiftRows.length, 3);
    for (const li of origShiftRows) {
        assert.equal(li.classList.contains('drm-vdiff-ref-shifted-item'), false);
    }

    const listShifts = Array.from(host.querySelectorAll('.drm-vdiff-ref-shifted-item'));
    assert.equal(listShifts.length, 3);
    assert.ok(listShifts[0].textContent.includes('(नीचे से ऊपर खिसका: [3] → [2])'));
    assert.ok(listShifts[1].textContent.includes('(नीचे से ऊपर खिसका: [5] → [4])'));
    assert.ok(listShifts[1].textContent.includes('[अद्यतन]') && listShifts[1].textContent.includes('[एकीकृत]'));
    assert.ok(listShifts[2].textContent.includes('(नीचे से ऊपर खिसका: [11] → [9])'));

    const listCascades = Array.from(host.querySelectorAll('.drm-vdiff-ref-cascade-item'));
    assert.equal(listCascades.length, 14);
    for (const li of listCascades) {
        assert.match(li.getAttribute('title'), /→/);
        assert.equal(li.querySelector('.drm-vdiff-badge-shifted'), null);
        assert.equal(li.querySelector('.drm-vdiff-badge-orig-shift'), null);
    }

    // Cascade-only paragraphs collapse inside <details> instead of turning into red/green or purple rows
    const inlineCascades = Array.from(host.querySelectorAll('.drm-vdiff-inline-cascade'));
    assert.equal(inlineCascades.length, 7);
    assert.equal(host.querySelectorAll('.drm-vdiff-inline-del').length, 2, 'Only merged [2] and [10] should be red');
    assert.equal(host.querySelectorAll('.drm-vdiff-inline-add').length, 2, 'Only merged replacements should be green');
    assert.match(host.querySelector('.drm-vdiff-stats').textContent, /ऊपर खिसके \(\^\):\s*3.*क्रम-समायोजित:\s*7/);

    // Multi-list isolation: shrinking list 0 (notes) must not paint list 1 (references) purple
    const multiOld = [
        '<div class="mw-parser-output">',
        '<p>टिप्पणी क<sup class="reference"><a href="#cite_note-n1">[1]</a></sup> व ख<sup class="reference"><a href="#cite_note-n2">[2]</a></sup> व सन्दर्भ<sup class="reference"><a href="#cite_note-r1">[1]</a></sup><sup class="reference"><a href="#cite_note-r2">[2]</a></sup></p>',
        '<ol class="references">',
        '<li id="cite_note-n1"><span class="reference-text"><a href="https://n.example/1">टिप्पणी स्रोत</a></span></li>',
        '<li id="cite_note-n2"><span class="reference-text"><a href="https://n.example/1">टिप्पणी स्रोत</a></span></li>',
        '</ol>',
        '<ol class="references">',
        '<li id="cite_note-r1"><span class="reference-text"><a href="https://r.example/1">मुख्य स्रोत १</a></span></li>',
        '<li id="cite_note-r2"><span class="reference-text"><a href="https://r.example/2">मुख्य स्रोत २</a></span></li>',
        '</ol></div>'
    ].join('');
    const multiNew = [
        '<div class="mw-parser-output">',
        '<p>टिप्पणी क<sup class="reference"><a href="#cite_note-n1">[1]</a></sup> व ख<sup class="reference"><a href="#cite_note-n1">[1]</a></sup> व सन्दर्भ<sup class="reference"><a href="#cite_note-r1">[1]</a></sup><sup class="reference"><a href="#cite_note-r2">[2]</a></sup></p>',
        '<ol class="references">',
        '<li id="cite_note-n1"><span class="reference-text"><a href="https://n.example/1">टिप्पणी स्रोत</a></span></li>',
        '</ol>',
        '<ol class="references">',
        '<li id="cite_note-r1"><span class="reference-text"><a href="https://r.example/1">मुख्य स्रोत १</a></span></li>',
        '<li id="cite_note-r2"><span class="reference-text"><a href="https://r.example/2">मुख्य स्रोत २</a></span></li>',
        '</ol></div>'
    ].join('');
    host.innerHTML = buildVisualDiffAndPreviewHtml(doc, multiOld, multiNew, {});
    assert.equal(host.querySelectorAll('.drm-vdiff-ref-shifted-item').length, 0);
    assert.equal(host.querySelectorAll('.drm-vdiff-inline-shifted').length, 0);
});

test('SpecialPageUI details table wraps very long unbroken URLs without truncating them or widening the table', async () => {
    const longUrl = 'https://archive.example.org/details/dr-bhimrao-ramji-ambedkar-untouchables-long-archive-slug-' +
        'segment-'.repeat(28) + 'end/page/n76/mode/2up?view=theater&q=longqueryparameterwithoutanyspacesatall';
    assert.ok(longUrl.length > 300);

    const dom = new JSDOM('<!DOCTYPE html><html><body><h1 id="firstHeading"></h1><div id="mw-content-text"></div></body></html>', {
        url: 'https://hi.wikipedia.org/wiki/Special:BlankPage/DupRef'
    });
    const doc = dom.window.document;
    const $j = createMiniJQuery(doc);
    let capturedCss = '';

    const mockMw = {
        config: { get: (k) => (k === 'wgUserName' ? 'Vikram' : null) },
        util: {
            addCSS(css) { capturedCss += String(css || ''); },
            getUrl: (t) => '/wiki/' + encodeURIComponent(t),
            getParamValue: () => null
        },
        html: { escape: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') },
        loader: { load() {} },
        notify() {},
        Api: function () {
            return {
                get(params) {
                    if (params.action === 'parse') {
                        return Promise.resolve({
                            parse: {
                                title: params.page,
                                categories: [],
                                text: '<ol class="references">' +
                                    '<li id="l1"><span class="reference-text"><a href="' + longUrl + '">' + longUrl + '</a></span></li>' +
                                    '<li id="l2"><span class="reference-text"><a href="' + longUrl + '">' + longUrl + '</a></span></li>' +
                                    '</ol>'
                            }
                        });
                    }
                    return Promise.resolve({
                        query: {
                            pages: [{
                                title: 'LongUrlFixPage',
                                revisions: [{
                                    revid: 400,
                                    timestamp: '2026-11-29T14:00:00Z',
                                    slots: {
                                        main: {
                                            content: 'वाक्य १<ref>{{cite web|url=' + longUrl + '|title=Long Title}}</ref> ' +
                                                'वाक्य २<ref>{{cite web|url=' + longUrl + '|title=Long Title}}</ref>'
                                        }
                                    }
                                }]
                            }]
                        }
                    });
                },
                postWithToken: () => Promise.resolve({ edit: { result: 'Success' } })
            };
        }
    };

    initUnifiedDupRefUI('scan', { window: dom.window, document: doc, mw: mockMw, jQuery: $j });

    // Verify fixed table layout & non-truncating URL wrap CSS
    assert.ok(capturedCss.includes('.drm-results-table-wrap'), 'Table must have an overflow-safe wrapper');
    assert.ok(capturedCss.includes('.drm-results-table') && capturedCss.includes('table-layout:fixed'), 'Details table must enforce fixed layout');
    assert.ok(capturedCss.includes('.drm-detail-url') && capturedCss.includes('word-break:break-all') && capturedCss.includes('overflow-wrap:anywhere'));
    const tbl = doc.querySelector('table.drm-results-table');
    assert.ok(tbl && tbl.closest('.drm-results-table-wrap'), 'Results table must be inside .drm-results-table-wrap');
    assert.equal(tbl.style.tableLayout, 'fixed');

    // Scan mode renders 100% full unbroken URL inside wrapping .drm-detail-url link
    $j('#drm-input-a').val('LongUrlScanPage');
    $j('#drm-scan-start-btn').trigger('click');
    await flushAsync();
    const scanUrlEl = doc.querySelector('.drm-results-details-cell a.drm-detail-url');
    assert.ok(scanUrlEl, 'Scan mode details cell must render .drm-detail-url');
    assert.equal(scanUrlEl.textContent, longUrl, 'Full URL must NOT be truncated in Scan mode');

    // Fix mode renders 100% full unbroken URL inside wrapping .drm-detail-url span
    $j('#drm-tab-fix').trigger('click');
    $j('#drm-input-a').val('LongUrlFixPage');
    $j('#drm-fix-op-mode').val('review');
    $j('#drm-fix-start-btn').trigger('click');
    await flushAsync();
    const fixUrlEl = doc.querySelector('.drm-results-details-cell span.drm-detail-url');
    assert.ok(fixUrlEl, 'Fix mode details cell must wrap URL in span.drm-detail-url');
    assert.equal(fixUrlEl.textContent, longUrl, 'Full URL must NOT be truncated in Fix mode');
});

test('v6.7 VisualPreview: resolves exact [विलय → N] target across 50+ references without false low-index collisions or bare-to-canonical inversions', () => {
    const dom = new JSDOM('<!DOCTYPE html><html><body><div id="host"></div></body></html>');
    const doc = dom.window.document;

    // Construct 52-ref HTML + wikitext where ref #4 is a series book sharing boilerplate/Wikipedia/Books links,
    // ref #18 is another book enriched by ref #50 (which merges into #18, NOT #4!),
    // and bare ref #51 is canonicalized by rich ref #52 at the tail (so #52 merges -> #50, NOT backwards!).
    const oldParas = [];
    const newParas = [];
    const oldLis = [];
    const newLis = [];
    const oldWtParts = [];
    const newWtParts = [];

    for (let k = 1; k <= 52; k++) {
        if (k === 4) {
            oldParas.push(`<p>अनुच्छेद ${k}<sup class="reference"><a href="#cite_note-${k}">[${k}]</a></sup></p>`);
            newParas.push(`<p>अनुच्छेद ${k}<sup class="reference"><a href="#cite_note-n4">[4]</a></sup></p>`);
            const c4 = `Ambedkar (1990). Collected Works Series Vol 1. Govt Press. <a href="https://en.wikipedia.org/wiki/B._R._Ambedkar">Wiki</a> <a href="https://books.google.com/books?id=sharedbook&pg=PA1">GB</a> <a href="https://example.org/series/vol1">vol1</a>`;
            oldLis.push(`<li id="cite_note-4"><span class="reference-text">${c4}</span></li>`);
            newLis.push(`<li id="cite_note-n4"><span class="reference-text">${c4}</span></li>`);
            oldWtParts.push(`अनुच्छेद 4<ref>https://example.org/series/vol1</ref>`);
            newWtParts.push(`अनुच्छेद 4<ref>https://example.org/series/vol1</ref>`);
        } else if (k === 18) {
            oldParas.push(`<p>अनुच्छेद ${k}<sup class="reference"><a href="#cite_note-${k}">[${k}]</a></sup></p>`);
            newParas.push(`<p>अनुच्छेद ${k}<sup class="reference"><a href="#cite_note-n18">[18]</a></sup></p>`);
            oldLis.push(`<li id="cite_note-18"><span class="reference-text">Ambedkar (1990). Collected Works Series Vol 5. <a href="https://example.org/series/vol5">vol5</a></span></li>`);
            newLis.push(`<li id="cite_note-n18"><span class="reference-text">Ambedkar (1990). Collected Works Series Vol 5. Govt Press Mumbai. Retrieved 2025. Archived. <a href="https://example.org/series/vol5">vol5</a></span></li>`);
            oldWtParts.push(`अनुच्छेद 18<ref name="Series18">{{Cite book|url=https://example.org/series/vol5|title=Vol 5}}</ref>`);
            newWtParts.push(`अनुच्छेद 18<ref name="Series18">{{Cite book|url=https://example.org/series/vol5|title=Vol 5|publisher=Govt Press}}</ref>`);
        } else if (k === 50) {
            // Merged into #18 — text without URL link would falsely look like #4 under naive tokSim if primaryConflict / inline weren't checked!
            oldParas.push(`<p>अनुच्छेद ${k}<sup class="reference"><a href="#cite_note-${k}">[${k}]</a></sup></p>`);
            newParas.push(`<p>अनुच्छेद ${k}<sup class="reference"><a href="#cite_note-n18">[18]</a></sup></p>`);
            oldLis.push(`<li id="cite_note-50"><span class="reference-text">Ambedkar (1990). Collected Works Series Vol 5. Govt Press. <a href="https://en.wikipedia.org/wiki/B._R._Ambedkar">Wiki</a> <a href="https://books.google.com/books?id=sharedbook&pg=PA5">GB</a></span></li>`);
            oldWtParts.push(`अनुच्छेद 50<ref>{{Cite book|title=Collected Works Series Vol 5|url=https://example.org/series/vol5}}</ref>`);
            newWtParts.push(`अनुच्छेद 50<ref name="Series18" />`);
        } else if (k === 51) {
            // Bare URL upgraded from #52 -> becomes new #50 (since #50 merged into #18)
            oldParas.push(`<p>अनुच्छेद ${k}<sup class="reference"><a href="#cite_note-${k}">[${k}]</a></sup></p>`);
            newParas.push(`<p>अनुच्छेद ${k}<sup class="reference"><a href="#cite_note-n50">[50]</a></sup></p>`);
            oldLis.push(`<li id="cite_note-51"><span class="reference-text"><a href="https://tail.example.org/report">https://tail.example.org/report</a></span></li>`);
            newLis.push(`<li id="cite_note-n50"><span class="reference-text">Annual Botanical Survey Detailed Report (2025). Academy Press. <a href="https://tail.example.org/report">Report</a></span></li>`);
            oldWtParts.push(`अनुच्छेद 51<ref>https://tail.example.org/report</ref>`);
            newWtParts.push(`अनुच्छेद 51<ref name="TailMain">{{Cite web|url=https://tail.example.org/report|title=Annual Botanical Survey}}</ref>`);
        } else if (k === 52) {
            oldParas.push(`<p>अनुच्छेद ${k}<sup class="reference"><a href="#cite_note-${k}">[${k}]</a></sup></p>`);
            newParas.push(`<p>अनुच्छेद ${k}<sup class="reference"><a href="#cite_note-n50">[50]</a></sup></p>`);
            oldLis.push(`<li id="cite_note-52"><span class="reference-text">Annual Botanical Survey Detailed Report (2025). Academy Press. <a href="https://tail.example.org/report">Report</a></span></li>`);
            oldWtParts.push(`अनुच्छेद 52<ref name="TailMain">{{Cite web|url=https://tail.example.org/report|title=Annual Botanical Survey}}</ref>`);
            newWtParts.push(`अनुच्छेद 52<ref name="TailMain" />`);
        } else {
            const newNum = k > 50 ? k - 1 : k;
            oldParas.push(`<p>अनुच्छेद ${k}<sup class="reference"><a href="#cite_note-${k}">[${k}]</a></sup></p>`);
            newParas.push(`<p>अनुच्छेद ${k}<sup class="reference"><a href="#cite_note-n${newNum}">[${newNum}]</a></sup></p>`);
            const cK = `Unique Source ${k} (${1960 + k}). <a href="https://item.example.org/doc/${k}">doc-${k}</a>`;
            oldLis.push(`<li id="cite_note-${k}"><span class="reference-text">${cK}</span></li>`);
            newLis.push(`<li id="cite_note-n${newNum}"><span class="reference-text">${cK}</span></li>`);
            oldWtParts.push(`अनुच्छेद ${k}<ref>https://item.example.org/doc/${k}</ref>`);
            newWtParts.push(`अनुच्छेद ${k}<ref>https://item.example.org/doc/${k}</ref>`);
        }
    }

    const oldHtml = '<div class="mw-parser-output">' + oldParas.join('') + '<ol class="references">' + oldLis.join('') + '</ol></div>';
    const newHtml = '<div class="mw-parser-output">' + newParas.join('') + '<ol class="references">' + newLis.join('') + '</ol></div>';
    const host = doc.getElementById('host');

    // Check BOTH with wikitext AND HTML-only (without wikitext)
    for (const opts of [
        { oldWikitext: oldWtParts.join('\n'), newWikitext: newWtParts.join('\n') },
        {}
    ]) {
        host.innerHTML = buildVisualDiffAndPreviewHtml(doc, oldHtml, newHtml, opts);
        const removedItems = Array.from(host.querySelectorAll('.drm-vdiff-ref-removed'));
        assert.equal(removedItems.length, 2, 'Exactly old #50 and old #52 must be removed/merged');
        assert.ok(removedItems[0].textContent.includes('[विलय → 18]'), 'Old #50 must show [विलय → 18], NOT [विलय → 4]');
        assert.equal(removedItems[0].textContent.includes('[विलय → 4]'), false);
        assert.ok(removedItems[1].textContent.includes('[विलय → 50]'), 'Canonical donor #52 at tail must show [विलय → 50]');
    }

    // Check pure reflist-only HTML guard when primary URLs conflict (no body paragraphs, no wikitext):
    // #4 has url=vol1, #18 has url=vol5, #50 has url=vol5 (even with lower text similarity to enriched #18!)
    const reflistOnlyOld = [
        '<div class="mw-parser-output"><ol class="references">',
        '<li id="ro4"><span class="reference-text">Ambedkar (1990). Collected Works Series. Govt Press. <a href="https://example.org/series/vol1">vol1</a></span></li>',
        '<li id="ro18"><span class="reference-text">Different Archive Title X. <a href="https://example.org/series/vol5">vol5</a></span></li>',
        '<li id="ro50"><span class="reference-text">Ambedkar (1990). Collected Works Series. Govt Press. <a href="https://example.org/series/vol5">vol5</a></span></li>',
        '</ol></div>'
    ].join('');
    const reflistOnlyNew = [
        '<div class="mw-parser-output"><ol class="references">',
        '<li id="rn4"><span class="reference-text">Ambedkar (1990). Collected Works Series. Govt Press. <a href="https://example.org/series/vol1">vol1</a></span></li>',
        '<li id="rn18"><span class="reference-text">Different Archive Title X (Expanded Edition). <a href="https://example.org/series/vol5">vol5</a></span></li>',
        '</ol></div>'
    ].join('');
    host.innerHTML = buildVisualDiffAndPreviewHtml(doc, reflistOnlyOld, reflistOnlyNew, {});
    const removedGuard = host.querySelector('.drm-vdiff-ref-removed');
    assert.ok(removedGuard && removedGuard.textContent.includes('[विलय → 2]'), 'Disjoint primary URL conflict must never allow fuzzy fallback to point [50] to vol1 (#1)');
});

test('v6.8 VisualPreview: renders separate per-list <ol>s, preserves list offsets & wikitext evidence across multi-list/collapsed refs, and avoids off-by-N badge numbers', () => {
    const dom = new JSDOM('<!DOCTYPE html><html><body><div id="host"></div></body></html>');
    const doc = dom.window.document;

    // Reproduce exact user scenario: List 0 (टिप्पणियाँ) has 4 notes [1..4], List 1 (सन्दर्भ) has refs [1..9]
    // Previously concatenating both lists into one <ol> placed List 1 item #6 at row 10, item #7 at row 11, item #8 at row 12!
    const oldNotesHtml = [1, 2, 3, 4].map((n) => `<li id="cite_note-tip-${n}"><span class="reference-text">टिप्पणी ${n}</span></li>`).join('');
    const newNotesHtml = oldNotesHtml;

    const oldMainLis = [];
    const newMainLis = [];
    const oldWt = [];
    const newWt = [];

    for (let n = 1; n <= 4; n++) {
        oldWt.push(`टिप्पणी वाक्य ${n}<ref group="टिप्पणी">टिप्पणी ${n}</ref>`);
        newWt.push(`टिप्पणी वाक्य ${n}<ref group="टिप्पणी">टिप्पणी ${n}</ref>`);
    }

    for (let k = 1; k <= 9; k++) {
        if (k === 6) {
            oldMainLis.push(`<li id="cite_note-m6"><span class="reference-text">Main Source Six <a href="https://six.example.org/doc">six</a></span></li>`);
            newMainLis.push(`<li id="cite_note-m6"><span class="reference-text">Main Source Six Canonical <a href="https://six.example.org/doc">six</a></span></li>`);
            oldWt.push(`अन्य मुख्य तथ्य<ref name="SrcSix">{{Cite web|url=https://six.example.org/doc|title=Main Source Six}}</ref>`);
            newWt.push(`अन्य मुख्य तथ्य<ref name="SrcSix">{{Cite web|url=https://six.example.org/doc|title=Main Source Six Canonical}}</ref>`);
        } else if (k === 7) {
            // Item #7 merges into #6 (even with paraphrased linkless text in HTML + collapsed [6][7]->[6])
            oldMainLis.push(`<li id="cite_note-m7"><span class="reference-text">Unrelated-looking text six</span></li>`);
            oldWt.push(`यह तथ्य भी पहले जैसा<ref>{{Cite web|url=https://six.example.org/doc|title=Duplicate Six}}</ref>`);
            newWt.push(`यह तथ्य भी पहले जैसा<ref name="SrcSix" />`);
        } else if (k === 8) {
            const newK = 7;
            oldMainLis.push(`<li id="cite_note-m8"><span class="reference-text">Unique Source Eight <a href="https://u.example/8">8</a></span></li>`);
            newMainLis.push(`<li id="cite_note-m8"><span class="reference-text">Unique Source Eight <a href="https://u.example/8">8</a></span></li>`);
            oldWt.push(`आठवाँ तथ्य<ref>https://u.example/8</ref>`);
            newWt.push(`आठवाँ तथ्य<ref>https://u.example/8</ref>`);
            void newK;
        } else {
            oldMainLis.push(`<li id="cite_note-m${k}"><span class="reference-text">Unique Source ${k} <a href="https://u.example/${k}">${k}</a></span></li>`);
            newMainLis.push(`<li id="cite_note-m${k}"><span class="reference-text">Unique Source ${k} <a href="https://u.example/${k}">${k}</a></span></li>`);
            oldWt.push(`मुख्य तथ्य ${k}<ref>https://u.example/${k}</ref>`);
            newWt.push(`मुख्य तथ्य ${k}<ref>https://u.example/${k}</ref>`);
        }
    }

    const oldBody = [
        '<div class="mw-heading"><h2>टिप्पणियाँ</h2></div><div class="reflist"><ol class="references">', oldNotesHtml, '</ol></div>',
        '<p>टिप्पणी<sup class="reference"><a href="#cite_note-tip-1">[टिप्पणी 1]</a></sup></p>',
        '<p>दावा छह व सात<sup class="reference"><a href="#cite_note-m6">[6]</a></sup><sup class="reference"><a href="#cite_note-m7">[7]</a></sup> तथा दावा आठ<sup class="reference"><a href="#cite_note-m8">[8]</a></sup>।</p>',
        '<div class="mw-heading"><h2>सन्दर्भ</h2></div><div class="reflist"><ol class="references">', oldMainLis.join(''), '</ol></div>'
    ].join('');

    const newBody = [
        '<div class="mw-heading"><h2>टिप्पणियाँ</h2></div><div class="reflist"><ol class="references">', newNotesHtml, '</ol></div>',
        '<p>टिप्पणी<sup class="reference"><a href="#cite_note-tip-1">[टिप्पणी 1]</a></sup></p>',
        '<p>दावा छह व सात<sup class="reference"><a href="#cite_note-m6">[6]</a></sup> तथा दावा आठ<sup class="reference"><a href="#cite_note-m8">[7]</a></sup>।</p>',
        '<div class="mw-heading"><h2>सन्दर्भ</h2></div><div class="reflist"><ol class="references">', newMainLis.join(''), '</ol></div>'
    ].join('');

    const host = doc.getElementById('host');
    host.innerHTML = buildVisualDiffAndPreviewHtml(doc, `<div class="mw-parser-output">${oldBody}</div>`, `<div class="mw-parser-output">${newBody}</div>`, {
        oldWikitext: oldWt.join('\n'),
        newWikitext: newWt.join('\n')
    });

    // Separate <ol class="drm-vdiff-reflist"> per list section (2 lists × 2 columns = 4 <ol>s)
    const diffOls = Array.from(host.querySelectorAll('ol.drm-vdiff-reflist'));
    assert.equal(diffOls.length, 4, 'Each listIndex must render in its own <ol> so numbers never shift by prior list counts');
    assert.equal(diffOls[0].children.length, 4, 'Old list 0 holds 4 notes');
    assert.equal(diffOls[2].children.length, 9, 'Old list 1 holds 9 main refs starting at 1');
    assert.equal(diffOls[3].children.length, 8, 'New list 1 holds 8 main refs starting at 1');

    // Old List 1 item #7 (index 6 in diffOls[2]) merged into #6 in List 1 (index 5 in diffOls[3])
    const removedLi = diffOls[2].children[6];
    assert.ok(removedLi.classList.contains('drm-vdiff-ref-removed'));
    assert.ok(removedLi.textContent.includes('[विलय → 6]'), 'Merged List 1 #7 must say [विलय → 6] matching index 5 (6th item) of new List 1 <ol>');

    // Old List 1 item #8 (index 7 in diffOls[2]) shifted to new List 1 item #7 (index 6 in diffOls[3])
    const oldShiftLi = diffOls[2].children[7];
    const newShiftLi = diffOls[3].children[6];
    assert.ok(oldShiftLi.textContent.includes('(खिसका: [8] → [7])'));
    assert.ok(newShiftLi.classList.contains('drm-vdiff-ref-shifted-item'));
    assert.ok(newShiftLi.textContent.includes('^[7]') && newShiftLi.textContent.includes('(नीचे से ऊपर खिसका: [8] → [7])'));

    // Also verify start="5" / value="10" preservation
    const startHtmlOld = '<div class="mw-parser-output"><ol class="references" start="5"><li id="a">Ref A</li><li id="b" value="10">Ref B</li></ol></div>';
    const startHtmlNew = '<div class="mw-parser-output"><ol class="references" start="5"><li id="b" value="9">Ref B</li></ol></div>';
    host.innerHTML = buildVisualDiffAndPreviewHtml(doc, startHtmlOld, startHtmlNew, {});
    const startOls = Array.from(host.querySelectorAll('ol.drm-vdiff-reflist'));
    assert.equal(startOls[0].getAttribute('start'), '5');
    assert.equal(startOls[1].getAttribute('start'), '5');
    assert.ok(startOls[1].children[0].textContent.includes('(नीचे से ऊपर खिसका: [10] → [9])'));
    assert.equal(startOls[1].children[0].getAttribute('value'), '9');
});
