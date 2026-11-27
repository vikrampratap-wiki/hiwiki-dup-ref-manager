'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { DRM_USER_AGENT } = require('../../../src/core/constants');
const { formatMwApiError, createMwApiClient } = require('../../../src/mw/apiClient');
const { cleanWorklistLines, parseBoxALines } = require('../../../src/ui/worklist');

test('formatMwApiError formats string codes, 2-arg Deferred rejections, plain objects, and Errors cleanly', () => {
    assert.equal(
        formatMwApiError('editconflict', { error: { code: 'editconflict', info: 'Someone else edited' } }),
        'editconflict: Someone else edited'
    );
    assert.equal(
        formatMwApiError({ error: { code: 'protectedpage', info: 'Page is protected' } }),
        'Page is protected'
    );
    assert.equal(formatMwApiError(new Error('Network down')), 'Network down');
    assert.equal(formatMwApiError('http', { textStatus: 'timeout' }), 'http: timeout');
    assert.equal(formatMwApiError({ edit: { result: 'Failure', info: 'Spam filter triggered' } }), 'Spam filter triggered');

    const unknown = formatMwApiError(undefined, undefined);
    assert.ok(unknown && !unknown.includes('undefined') && !unknown.includes('[object Object]'));

    const emptyObj = formatMwApiError({});
    assert.ok(emptyObj && !emptyObj.includes('[object Object]'));
});

test('createMwApiClient sets Api-User-Agent header on every call and wraps 2-arg rejections', async () => {
    const constructorOpts = [];
    const calls = [];

    const mockMw = {
        Api: function (opts) {
            constructorOpts.push(opts);
            return {
                get(params) {
                    calls.push({ method: 'get', params });
                    if (params.triggerDeferredError) {
                        return {
                            then(_ok, fail) {
                                fail('badtitle', { error: { code: 'badtitle', info: 'Invalid page title' } });
                            }
                        };
                    }
                    return Promise.resolve({
                        query: { allpages: [{ title: 'अकबर' }] },
                        continue: { apcontinue: 'अखबार' }
                    });
                },
                post(params) {
                    calls.push({ method: 'post', params });
                    return Promise.resolve({ compare: { body: '<tr><td>diff</td></tr>' } });
                },
                postWithToken(tokenType, params) {
                    calls.push({ method: 'postWithToken', tokenType, params });
                    if (params.title === 'FAIL_EDIT') {
                        return Promise.resolve({ edit: { result: 'Failure', info: 'AbuseFilter blocked' } });
                    }
                    return Promise.resolve({ edit: { result: 'Success' } });
                }
            };
        }
    };

    const client = createMwApiClient(mockMw);

    // 1. allpages pagination preserves apprefix on batch 2+
    const batch1 = await client.fetchSourceBatch('allpages', { ns: '0', inputVal: 'अ', limit: 25 });
    assert.deepEqual(batch1.titles, ['अकबर']);
    assert.equal(batch1.hasMore, true);
    assert.equal(calls[0].params.apprefix, 'अ');

    await client.fetchSourceBatch('allpages', {
        ns: '0',
        inputVal: 'अ',
        limit: 25,
        continueData: batch1.continueData
    });
    assert.equal(calls[1].params.apprefix, 'अ');
    assert.equal(calls[1].params.apcontinue, 'अखबार');

    // Verify Api-User-Agent header was passed to mw.Api
    assert.equal(constructorOpts.length, 1);
    assert.equal(constructorOpts[0].ajax.headers['Api-User-Agent'], DRM_USER_AGENT);

    // 2. 2-arg Deferred rejection produces Error with readable message
    await assert.rejects(
        () => client.get({ triggerDeferredError: true }),
        (err) => err instanceof Error && err.message.includes('Invalid page title')
    );

    // 3. saveFixedWikitextToPage verifies edit.result === 'Success'
    await assert.rejects(
        () => client.saveFixedWikitextToPage('FAIL_EDIT', { newWikitext: 'x', mergedCount: 1, groupsCount: 1, collapsedRepeatCount: 0 }),
        (err) => err instanceof Error && err.message.includes('AbuseFilter blocked')
    );

    const okEdit = await client.saveFixedWikitextToPage('अकबर', { newWikitext: 'x', mergedCount: 1, groupsCount: 1, collapsedRepeatCount: 0 });
    assert.equal(okEdit.edit.result, 'Success');
});

test('cleanWorklistLines preserves numeric-starting titles while stripping list markers, interwiki prefixes, pipes, and sections', () => {
    const raw = [
        '1. [[भारत]]',
        '2) [[1857 का भारतीय स्वतंत्रता संग्राम|1857 का संग्राम]]',
        '* 2024 के भारतीय आम चुनाव#परिणाम',
        '# :hi:1971 का भारत-पाक युद्ध',
        '- hi:महात्मा गांधी',
        '• [[लगान (फ़िल्म)]]',
        '3 इडियट्स',
        '1857 का भारतीय स्वतंत्रता संग्राम'
    ].join('\n');

    const cleaned = cleanWorklistLines(raw);
    assert.deepEqual(cleaned, [
        'भारत',
        '1857 का भारतीय स्वतंत्रता संग्राम',
        '2024 के भारतीय आम चुनाव',
        '1971 का भारत-पाक युद्ध',
        'महात्मा गांधी',
        'लगान (फ़िल्म)',
        '3 इडियट्स'
    ]);

    const boxALines = parseBoxALines('[[दिल्ली|नई दिल्ली]]\n1857 का भारतीय स्वतंत्रता संग्राम\n');
    assert.deepEqual(boxALines, ['दिल्ली', '1857 का भारतीय स्वतंत्रता संग्राम']);
});

test('all src/ modules (core + mw + dom + ui) concatenate cleanly into IIFE without require/module.exports leaks', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const vm = require('node:vm');

    const rootDir = path.resolve(__dirname, '..', '..', '..');
    const orderedFiles = [
        'src/core/constants.js',
        'src/core/wikitextRanges.js',
        'src/core/urlAndIds.js',
        'src/core/similarity.js',
        'src/core/differentiation.js',
        'src/core/refParser.js',
        'src/core/templateOps.js',
        'src/core/wikitextFixer.js',
        'src/mw/apiClient.js',
        'src/dom/domScanner.js',
        'src/dom/onPageChecker.js',
        'src/ui/worklist.js',
        'src/ui/specialPageState.js',
        'src/ui/specialPageUI.js',
        'src/ui/bootstrap.js'
    ];

    let bundle = '(function (window, document, mw, $) {\n"use strict";\n';
    for (const rel of orderedFiles) {
        let code = fs.readFileSync(path.join(rootDir, rel), 'utf8');
        code = code.replace(/\/\/ @bundle-ignore-start[\s\S]*?\/\/ @bundle-ignore-end/g, '');
        code = code.replace(/^\s*'use strict';\s*/m, '');
        assert.equal(code.includes('require('), false, 'Unexpected require( outside @bundle-ignore in ' + rel);
        assert.equal(code.includes('module.exports'), false, 'Unexpected module.exports outside @bundle-ignore in ' + rel);
        bundle += '\n' + code + '\n';
    }
    bundle += '\n})(window, document, mw, jQuery);\n';

    assert.doesNotThrow(() => new vm.Script(bundle));
});
