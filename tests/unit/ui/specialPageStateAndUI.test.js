'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

const { createSpecialPageState } = require('../../../src/ui/specialPageState');
const { initUnifiedDupRefUI } = require('../../../src/ui/specialPageUI');
const { bootstrapDupRefFixer } = require('../../../src/ui/bootstrap');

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
