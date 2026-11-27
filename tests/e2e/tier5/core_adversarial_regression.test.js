'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const {
    bootSpecialPage,
    runFix,
    assertAllApiCallsHaveUserAgent
} = require('../harness/e2eHelpers');

describe('Tier 5 — Core Adversarial & Performance Regressions (Bundled dist/DupRefFixer.js)', () => {
    it('prevents ReDoS on adversarial numeric list inside <ref> and preserves parenthesized shorthand back-refs', async () => {
        const evilBody = 'a ' + '1, '.repeat(24) + 'x';
        const wikitext = [
            `A<ref>${evilBody}</ref>`,
            `B<ref>${evilBody}</ref>`,
            'C<ref>Ibid. (p. 9)</ref>',
            'D<ref>Ibid. (p. 9)</ref>',
            'E<ref>वही (पृ. ५)</ref>',
            'F<ref>वही (पृ. ५)</ref>',
            'G<ref>https://example.org/real</ref>',
            'H<ref>https://example.org/real</ref>',
            '== सन्दर्भ ==',
            '{{Reflist}}'
        ].join('\n');

        const env = bootSpecialPage({
            pages: { 'रीडोस परीक्षण': { wikitext } }
        });
        try {
            const t0 = performance.now();
            await runFix(env, { titles: ['रीडोस परीक्षण'], opMode: 'autosave', matchRule: 'url_and_sim', minSim: 0 });
            const elapsed = performance.now() - t0;
            assert.ok(elapsed < 12000, `Expected fast ReDoS-free run, took ${elapsed.toFixed(1)}ms`);

            assert.equal(env.edits.length, 1);
            const saved = env.edits[0].text;
            // Evil non-shorthand identical refs merge cleanly, while parenthesized shorthand back-refs remain untouched
            assert.ok(saved.includes('C<ref>Ibid. (p. 9)</ref>'));
            assert.ok(saved.includes('D<ref>Ibid. (p. 9)</ref>'));
            assert.ok(saved.includes('E<ref>वही (पृ. ५)</ref>'));
            assert.ok(saved.includes('F<ref>वही (पृ. ५)</ref>'));
            assert.equal((saved.match(/https:\/\/example\.org\/real/g) || []).length, 1);
            assertAllApiCallsHaveUserAgent(env);
        } finally {
            env.destroy();
        }
    });

    it('updates follow and extends attributes when target ref name is renamed/merged within the same group', async () => {
        const wikitext = [
            'A<ref name="1">https://example.com/book</ref>',
            'B<ref name="valid_src">https://example.com/book</ref>',
            'C<ref follow="1">Page 2 continuation</ref>',
            'D<ref name="main_src">https://example.com/book2</ref>',
            'E<ref name="ext_target">https://example.com/book2</ref>',
            'F<ref name="sub1" extends="ext_target">p. 42</ref>',
            'G<ref group="Notes" follow="1">Different group untouched</ref>',
            '== सन्दर्भ ==',
            '{{Reflist}}'
        ].join('\n');

        const env = bootSpecialPage({
            pages: { 'अनुवर्ती परीक्षण': { wikitext } }
        });
        try {
            await runFix(env, { titles: ['अनुवर्ती परीक्षण'], opMode: 'autosave', matchRule: 'url_and_sim', minSim: 0 });
            assert.equal(env.edits.length, 1);
            const saved = env.edits[0].text;
            assert.ok(saved.includes('<ref follow="valid_src">Page 2 continuation</ref>'));
            assert.ok(saved.includes('<ref name="sub1" extends="main_src">p. 42</ref>'));
            assert.ok(saved.includes('<ref group="Notes" follow="1">Different group untouched</ref>'));
        } finally {
            env.destroy();
        }
    });

    it('handles <nowiki>a|b</nowiki> inside |quote=, comment-stripped diff checks, nested |url=, paren URLs, {{URL|...}}, and commented LDR', async () => {
        const wikitext = [
            'N1<ref>{{cite web|url=https://ex.com/nw|quote=<nowiki>a|b</nowiki>|pages=10}}</ref>',
            'N2<ref>{{cite web|url=https://ex.com/nw|quote=<nowiki>a|b</nowiki>|pages=20}}</ref>',
            'C1<ref>{{cite web|url=https://example.com/c|title=Article}} <!-- पृ. १२ --></ref>',
            'C2<ref>{{cite web|url=https://example.com/c|title=Article}}</ref>',
            'Q1<ref>{{cite web|quote={{cite web|url=https://inner-quoted.example.com/a}}|url=https://outer-real.example.com/b}}</ref>',
            'Q2<ref>{{cite web|quote={{cite web|url=https://inner-quoted.example.com/a}}|url=https://outer-real.example.com/b}}</ref>',
            'Q3<ref>{{cite web|url=https://inner-quoted.example.com/a|quote={{cite web|url=https://inner-quoted.example.com/a}}}}</ref>',
            'P1<ref>Annual Report (https://example.org/report-2025)</ref>',
            'P2<ref>Annual Report (https://example.org/report-2025)</ref>',
            'U1<ref>{{cite web|title=Example|website={{URL|https://example.com/page}}}}</ref>',
            'U2<ref>{{cite web|title=Example|website={{URL|https://example.com/page}}}}</ref>',
            'LDR<ref name="x" />',
            '{{टिप्पणीसूची<!-- comment -->|refs=<ref name="x">https://ex.com/x</ref><ref name="y">https://ex.com/x</ref>}}'
        ].join('\n');

        const env = bootSpecialPage({
            pages: { 'जटिल विभेदन': { wikitext } }
        });
        try {
            await runFix(env, { titles: ['जटिल विभेदन'], opMode: 'autosave', matchRule: 'url_and_sim', minSim: 0 });
            assert.equal(env.edits.length, 1);
            const saved = env.edits[0].text;
            // N1 and N2 must stay separate (pages=10 vs 20 after <nowiki>a|b</nowiki>)
            assert.ok(saved.includes('pages=10'));
            assert.ok(saved.includes('pages=20'));
            // C1 and C2 merge (HTML comment <!-- पृ. १२ --> ignored)
            assert.equal((saved.match(/https:\/\/example\.com\/c/g) || []).length, 1);
            // Q1 and Q2 merge on outer-real.example.com/b; Q3 stays separate on inner-quoted.example.com/a
            assert.equal((saved.match(/outer-real\.example\.com\/b/g) || []).length, 1);
            assert.ok(saved.includes('url=https://inner-quoted.example.com/a'));
            // P1/P2 and U1/U2 merge
            assert.equal((saved.match(/example\.org\/report-2025/g) || []).length, 1);
            assert.equal((saved.match(/example\.com\/page/g) || []).length, 1);
            // Commented LDR untouched
            assert.ok(saved.includes('<ref name="x">https://ex.com/x</ref><ref name="y">https://ex.com/x</ref>'));
        } finally {
            env.destroy();
        }
    });

    it('processes 100 distinct 600-char same-URL citations at minSim=90 rapidly without false merges', async () => {
        const sameUrlParts = [];
        for (let i = 0; i < 100; i++) {
            let pad = '';
            let seed = (i + 1) * 2654435761;
            for (let k = 0; k < 600; k++) {
                seed = (seed * 1664525 + 1013904223) >>> 0;
                pad += String.fromCharCode(65 + (seed % 26));
            }
            sameUrlParts.push(`R${i}<ref>{{cite web|url=https://shared.example.com/portal|title=Report ${i} ${pad}}}</ref>`);
        }
        const wikitext = sameUrlParts.join(' ');
        const env = bootSpecialPage({
            pages: { 'प्रदर्शन परीक्षण': { wikitext } }
        });
        try {
            const t0 = performance.now();
            await runFix(env, { titles: ['प्रदर्शन परीक्षण'], opMode: 'autosave', matchRule: 'url_and_sim', minSim: 90 });
            const elapsed = performance.now() - t0;
            assert.ok(elapsed < 12000, `100 same-URL refs in E2E took ${elapsed.toFixed(1)}ms`);
            assert.equal(env.edits.length, 0);
            assert.match(env.$('#drm-input-b').val(), /प्रदर्शन परीक्षण \[कोई बदलाव अपेक्षित नहीं\]/);
        } finally {
            env.destroy();
        }
    });

    it('ignores depth-0 pipes in external links and between templates so |url= and |pages= are never lost in bundled Fix Mode', async () => {
        const noMergeWikitext = [
            'Claim 1<ref>[https://portal.example.org/item News | BBC] {{cite web|url=https://example.com/story|pages=10}}</ref>',
            'Claim 2<ref>[https://portal.example.org/item News | BBC] {{cite web|url=https://example.com/story|pages=20}}</ref>',
            '== सन्दर्भ ==',
            '{{Reflist}}'
        ].join('\n');
        const envNoMerge = bootSpecialPage({
            pages: { 'पाइप विभेदन': { wikitext: noMergeWikitext } }
        });
        try {
            await runFix(envNoMerge, { titles: ['पाइप विभेदन'], opMode: 'autosave', matchRule: 'url_and_sim', minSim: 0 });
            assert.equal(envNoMerge.edits.length, 0);
            assertAllApiCallsHaveUserAgent(envNoMerge);
        } finally {
            envNoMerge.destroy();
        }

        const mergeWikitext = [
            'D1<ref>{{lang|en|Note}} | {{cite web|quote={{cite web|url=https://inner.example/a}}|url=https://outer.example/b|pages=5}}</ref>',
            'D2<ref>{{lang|en|Note}} | {{cite web|quote={{cite web|url=https://inner.example/a}}|url=https://outer.example/b|pages=5}}</ref>',
            'D3<ref>{{lang|en|Note}} | {{cite web|quote={{cite web|url=https://inner.example/a}}|url=https://outer.example/b|pages=6}}</ref>',
            'I1<ref>{{cite web|url=https://inner.example/a|title=Separate}}</ref>',
            '== सन्दर्भ ==',
            '{{Reflist}}'
        ].join('\n');
        const envMerge = bootSpecialPage({
            pages: { 'पाइप समेकन': { wikitext: mergeWikitext } }
        });
        try {
            await runFix(envMerge, { titles: ['पाइप समेकन'], opMode: 'autosave', matchRule: 'url_and_sim', minSim: 0 });
            assert.equal(envMerge.edits.length, 1);
            const saved = envMerge.edits[0].text;
            assert.ok(saved.includes('D1<ref name="outer_1">{{lang|en|Note}} | {{cite web|quote={{cite web|url=https://inner.example/a}}|url=https://outer.example/b|pages=5}}</ref>'));
            assert.ok(saved.includes('D2<ref name="outer_1" />'));
            assert.ok(saved.includes('D3<ref>{{lang|en|Note}} | {{cite web|quote={{cite web|url=https://inner.example/a}}|url=https://outer.example/b|pages=6}}</ref>'));
            assert.ok(saved.includes('I1<ref>{{cite web|url=https://inner.example/a|title=Separate}}</ref>'));
            assertAllApiCallsHaveUserAgent(envMerge);
        } finally {
            envMerge.destroy();
        }
    });
});
