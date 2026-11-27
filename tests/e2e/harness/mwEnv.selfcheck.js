'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createMwEnv, cssEscape } = require('./mwEnv');

async function runSelfCheck() {
    // 1. Verify missing bundle fails loudly (never skips)
    const missingEnv = createMwEnv({
        bundlePath: path.join(os.tmpdir(), 'definitely_missing_DupRefFixer_' + Date.now() + '.js')
    });
    assert.throws(() => missingEnv.boot(), /DupRefFixer bundle not found/);
    missingEnv.destroy();

    // 2. Verify CSS.escape handles IDs with colons, dots, spaces, leading digits
    assert.equal(cssEscape('123:foo.bar'), '\\31 23\\:foo\\.bar');

    // 3. Create synthetic userscript bundle and run full DOM + jQuery + mw.Api roundtrip
    const tmpBundle = path.join(os.tmpdir(), 'mwEnv_selfcheck_bundle_' + Date.now() + '.js');
    fs.writeFileSync(tmpBundle, `
// <nowiki>
(function (window, document, mw, $) {
    'use strict';
    mw.loader.using(['mediawiki.util', 'mediawiki.api'], function () {
        $(function () {
            mw.util.addPortletLink('p-tb', mw.util.getUrl('Special:BlankPage/DupRef', { mode: 'fix' }), 'Test Link', 't-test', 'Tip');
            $('#mw-content-text').html(
                '<input id="chk" type="checkbox" checked />' +
                '<select id="sel"><option value="a">A</option><option value="b" selected>B</option></select>' +
                '<table><tbody id="tb"></tbody></table>' +
                '<button id="btn-ok" type="button">Run</button>' +
                '<button id="btn-dis" type="button" disabled>Dis</button>'
            );
            var $row = $('<tr>').addClass('r').attr('data-id', '1').append($('<td>').html('<button class="sub-btn">Sub</button>'));
            $('#tb').append($row);
            $('#tb').on('click', '.sub-btn', function () {
                $(this).closest('tr.r').attr('data-clicked', 'yes');
            });
            $('#btn-ok').on('click', async function () {
                var api = new mw.Api({ ajax: { headers: { 'Api-User-Agent': 'SelfCheck/1.0' } } });
                var q = await api.get({ action: 'query', titles: 'भारत', prop: 'revisions|categories', rvprop: 'content|ids|timestamp', rvslots: 'main', formatversion: 2 });
                var p = await api.get({ action: 'parse', page: 'भारत', prop: ['text', 'categories'], formatversion: 2 });
                var c = await api.post({ action: 'compare', fromtitle: 'भारत', 'totext-main': 'new' });
                await api.postWithToken('csrf', { action: 'edit', title: 'भारत', text: q.query.pages[0].revisions[0].slots.main.content + '\\nupdated', summary: 'test edit' });
                await navigator.clipboard.writeText(p.parse.title + '|' + (c.compare.body ? 'diff' : ''));
                mw.notify('Done: ' + mw.html.escape('<ok>'), { type: 'success' });
            });
        });
    });
})(window, document, mw, jQuery);
// </nowiki>
`, 'utf8');

    try {
        const env = createMwEnv({
            bundlePath: tmpBundle,
            url: 'https://hi.wikipedia.org/wiki/Special:BlankPage/DupRef?targetpage=%E0%A4%AD%E0%A4%BE%E0%A4%B0%E0%A4%A4&mode=scan',
            pages: {
                'भारत': {
                    wikitext: 'Intro<ref>https://example.com/a</ref><ref>https://example.com/a</ref>\n== सन्दर्भ ==\n{{Reflist}}',
                    categories: ['श्रेणी:भारत']
                }
            }
        });
        env.boot();
        assert.equal(env.isBooted(), true);
        assert.equal(env.mw.util.getParamValue('targetpage'), 'भारत');
        assert.equal(env.mw.util.getParamValue('mode'), 'scan');
        assert.equal(env.portlets.length, 1);
        assert.equal(env.$('#chk').is(':checked'), true);
        assert.equal(env.$('#sel').val(), 'b');
        env.$('#sel').val('a');
        assert.equal(env.$('#sel').val(), 'a');
        assert.equal(env.$('button').not(':disabled').length, 2);

        env.$('.sub-btn').trigger('click');
        assert.equal(env.$('tr.r').attr('data-clicked'), 'yes');

        env.$('#btn-ok').trigger('click');
        await env.waitFor(() => env.notifications.length === 1);

        assert.equal(env.apiCalls.length, 4);
        for (const call of env.apiCalls) {
            assert.equal(call.headers['Api-User-Agent'], 'SelfCheck/1.0');
        }
        assert.equal(env.edits.length, 1);
        assert.match(env.edits[0].text, /updated$/);
        assert.equal(env.clipboardWrites[0], 'भारत|diff');
        assert.equal(env.notifications[0].message, 'Done: &lt;ok&gt;');
        env.destroy();

        // 4. Verify programmable API fault injection
        const faultEnv = createMwEnv({
            bundlePath: tmpBundle,
            apiFault: () => ({ error: { code: 'readonly', info: 'Wiki is read-only' } })
        });
        faultEnv.boot();
        const api = new faultEnv.mw.Api({ ajax: { headers: { 'Api-User-Agent': 'FaultTest/1.0' } } });
        await assert.rejects(() => api.get({ action: 'query', titles: 'X' }), (err) => err.error.code === 'readonly');
        faultEnv.destroy();

        console.log('mwEnv self-check passed!');
    } finally {
        fs.unlinkSync(tmpBundle);
    }
}

runSelfCheck().catch((err) => {
    console.error(err);
    process.exit(1);
});
