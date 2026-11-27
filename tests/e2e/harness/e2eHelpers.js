'use strict';

const assert = require('node:assert/strict');
const { createMwEnv } = require('./mwEnv');

function buildSpecialUrl(slug = 'Special:BlankPage/DupRef', params = {}) {
    const encodedSlug = encodeURIComponent(slug.replace(/ /g, '_')).replace(/%2F/g, '/').replace(/%3A/g, ':');
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null) qs.set(k, String(v));
    }
    const qStr = qs.toString();
    return `https://hi.wikipedia.org/wiki/${encodedSlug}${qStr ? '?' + qStr : ''}`;
}

function bootSpecialPage(opts = {}) {
    const slug = opts.slug || 'Special:BlankPage/DupRef';
    const queryParams = Object.assign({}, opts.queryParams || {});
    if (opts.targetpage !== undefined) queryParams.targetpage = opts.targetpage;
    if (opts.mode !== undefined) queryParams.mode = opts.mode;

    const url = opts.url || buildSpecialUrl(slug, queryParams);
    const defaultTitle = slug.includes('RefResolver')
        ? 'BlankPage/RefResolver'
        : (slug.includes('खाली_पृष्ठ') ? 'खाली पृष्ठ/DupRef' : 'BlankPage/DupRef');

    const env = createMwEnv({
        bundlePath: opts.bundlePath,
        url,
        pages: opts.pages || {},
        lists: opts.lists || {},
        apiFault: opts.apiFault,
        apiDelayMs: opts.apiDelayMs,
        editResponseOverride: opts.editResponseOverride,
        clipboard: opts.clipboard,
        clipboardError: opts.clipboardError,
        fastTimers: opts.fastTimers,
        onCompare: opts.onCompare,
        config: Object.assign({
            wgNamespaceNumber: -1,
            wgAction: 'view',
            wgPageName: slug.replace(/ /g, '_'),
            wgTitle: defaultTitle,
            wgCanonicalSpecialPageName: 'Blankpage',
            wgUserName: 'TestUser',
            wgDiffNewId: null,
            wgDiffOldId: null,
            wgCategories: []
        }, opts.config || {})
    });
    env.boot();
    return env;
}

function bootArticlePage(opts = {}) {
    const title = opts.title || 'भारत';
    const ns = opts.ns != null ? opts.ns : 0;
    const action = opts.action || 'view';
    const pageName = title.replace(/ /g, '_');
    const url = opts.url || buildSpecialUrl(pageName, opts.queryParams || {});
    const parsedHtml = opts.parsedHtml || '<div class="mw-parser-output"><p>Stub</p></div>';
    const bodyHtml = opts.bodyHtml || [
        '<div id="mw-navigation">',
        '  <div id="p-navigation"><ul></ul></div>',
        '  <div id="p-tb"><ul></ul></div>',
        '  <div id="p-cactions"><ul></ul></div>',
        '</div>',
        `<h1 id="firstHeading">${title}</h1>`,
        `<div id="mw-content-text">${parsedHtml}</div>`
    ].join('\n');

    const pages = Object.assign({}, opts.pages || {});
    if (opts.wikitext !== undefined || opts.parsedHtml !== undefined) {
        pages[title] = Object.assign({
            wikitext: opts.wikitext || '',
            parsedHtml,
            categories: opts.categories || [],
            ns
        }, pages[title] || {});
    }

    const env = createMwEnv({
        bundlePath: opts.bundlePath,
        url,
        bodyHtml,
        pages,
        apiFault: opts.apiFault,
        apiDelayMs: opts.apiDelayMs,
        editResponseOverride: opts.editResponseOverride,
        fastTimers: opts.fastTimers,
        config: Object.assign({
            wgNamespaceNumber: ns,
            wgAction: action,
            wgPageName: pageName,
            wgTitle: title,
            wgCanonicalSpecialPageName: false,
            wgDiffNewId: opts.diffNewId != null ? opts.diffNewId : null,
            wgDiffOldId: opts.diffOldId != null ? opts.diffOldId : null,
            wgUserName: 'TestUser',
            wgCategories: (opts.categories || []).map((c) => c.replace(/^श्रेणी:/, ''))
        }, opts.config || {})
    });
    env.boot();
    return env;
}

async function runPrefilter(env, opts = {}) {
    if (opts.titles) {
        env.$('#drm-input-a').val(opts.titles.join('\n')).trigger('input');
    }
    if (opts.filterType !== undefined) {
        env.$('#drm-filter-type').val(opts.filterType).trigger('change');
    }
    if (opts.minSim !== undefined) {
        env.$('#drm-min-sim').val(String(opts.minSim)).trigger('change');
    }
    if (opts.skipTagged !== undefined) {
        env.$('#drm-skip-tagged').prop('checked', Boolean(opts.skipTagged)).trigger('change');
    }
    env.$('#drm-prefilter-btn').trigger('click');
    await env.waitFor(() => !env.$('#drm-prefilter-btn').prop('disabled'));
    await env.flush();
}

async function runScan(env, opts = {}) {
    if (opts.titles) {
        env.$('#drm-input-a').val(opts.titles.join('\n')).trigger('input');
    }
    if (opts.opMode !== undefined) {
        env.$('#drm-scan-op-mode').val(opts.opMode).trigger('change');
    }
    if (opts.minSim !== undefined) {
        env.$('#drm-min-sim').val(String(opts.minSim)).trigger('change');
    }
    if (opts.skipTagged !== undefined) {
        env.$('#drm-skip-tagged').prop('checked', Boolean(opts.skipTagged)).trigger('change');
    }
    if (opts.keepOnlyDups !== undefined) {
        env.$('#drm-keep-only-dups').prop('checked', Boolean(opts.keepOnlyDups)).trigger('change');
    }
    env.$('#drm-scan-start-btn').trigger('click');
    await env.waitFor(() => !env.$('#drm-scan-start-btn').prop('disabled'));
    await env.flush();
}

async function runFix(env, opts = {}) {
    if (env.$('#drm-tab-fix').length && !env.$('#drm-tab-fix').hasClass('drm-tab-active')) {
        env.$('#drm-tab-fix').trigger('click');
    }
    if (opts.titles) {
        env.$('#drm-input-a').val(opts.titles.join('\n')).trigger('input');
    }
    if (opts.opMode !== undefined) {
        env.$('#drm-fix-op-mode').val(opts.opMode).trigger('change');
    }
    if (opts.matchRule !== undefined) {
        env.$('#drm-match-rule').val(opts.matchRule).trigger('change');
    }
    if (opts.minSim !== undefined) {
        env.$('#drm-min-sim').val(String(opts.minSim)).trigger('change');
    }
    if (opts.removeTpl !== undefined) {
        env.$('#drm-remove-tpl').prop('checked', Boolean(opts.removeTpl)).trigger('change');
    }
    if (opts.removeTplIfClean !== undefined) {
        env.$('#drm-remove-tpl-if-clean').prop('checked', Boolean(opts.removeTplIfClean)).trigger('change');
    }
    env.$('#drm-fix-start-btn').trigger('click');
    await env.waitFor(() => !env.$('#drm-fix-start-btn').prop('disabled'));
    await env.flush();
}

function assertAllApiCallsHaveUserAgent(env) {
    assert.ok(env.apiCalls.length > 0, 'Expected at least one mw.Api call');
    for (let i = 0; i < env.apiCalls.length; i++) {
        const ua = env.apiCalls[i].headers['Api-User-Agent'];
        assert.ok(typeof ua === 'string' && ua.trim().length > 0, `API call #${i} missing Api-User-Agent header`);
    }
}

module.exports = {
    buildSpecialUrl,
    bootSpecialPage,
    bootArticlePage,
    runPrefilter,
    runScan,
    runFix,
    assertAllApiCallsHaveUserAgent
};
