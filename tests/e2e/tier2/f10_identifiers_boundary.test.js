'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bootSpecialPage, runFix, runScan } = require('../harness/e2eHelpers');

describe('Tier 2 — F10: Identifiers, Primary wikipedia.org & Template Removal Boundary Tests', () => {
    it('consolidates duplicate pmid, pmc, jstor, bibcode, and arxiv identifiers', async () => {
        const env = bootSpecialPage({
            pages: {
                'अन्य पहचानकर्ता': {
                    wikitext: [
                        'अ<ref>{{cite journal|title=Med|pmid=12345678}}</ref> ब<ref>{{cite journal|title=Med|pmid=12345678}}</ref>',
                        'स<ref>{{cite journal|title=Phys|arxiv=2301.00001}}</ref> द<ref>{{cite journal|title=Phys|arxiv=2301.00001}}</ref>'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['अन्य पहचानकर्ता'], opMode: 'autosave', minSim: 0 });
            assert.equal(env.edits.length, 1);
            assert.equal((env.edits[0].text.match(/<ref name="[^"]+"\s*\/>/g) || []).length, 2);
        } finally {
            env.destroy();
        }
    });

    it('ignores archive.org, books.google.com, and search.worldcat.org so unrelated citations do not falsely merge', async () => {
        const env = bootSpecialPage({
            pages: {
                'पुरालेख अपवाद': {
                    wikitext: [
                        'अ<ref>{{cite book|title=Book Alpha|url=https://books.google.com/books?id=1}}</ref>',
                        'ब<ref>{{cite book|title=Book Beta|url=https://books.google.com/books?id=1}}</ref>',
                        'स<ref>Archive snapshot A: https://web.archive.org/web/2020/https://dead1.org/</ref>',
                        'द<ref>Archive snapshot B: https://web.archive.org/web/2020/https://dead1.org/</ref>',
                        'य<ref>{{cite book|title=WorldCat One|url=https://search.worldcat.org/title/123}}</ref>',
                        'र<ref>{{cite book|title=WorldCat Two|url=https://search.worldcat.org/title/123}}</ref>'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['पुरालेख अपवाद'], opMode: 'autosave', matchRule: 'url_and_sim', minSim: 0 });
            assert.equal(env.edits.length, 0);
        } finally {
            env.destroy();
        }
    });

    it('does NOT exclude commons.wikimedia.org or wikidata.org links (only wikipedia.org is excluded)', async () => {
        const env = bootSpecialPage({
            pages: {
                'कॉमन्स कड़ी': {
                    wikitext: [
                        'अ<ref>https://commons.wikimedia.org/wiki/File:Map.png</ref>',
                        'ब<ref>https://commons.wikimedia.org/wiki/File:Map.png</ref>'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, { titles: ['कॉमन्स कड़ी'], opMode: 'autosave' });
            assert.equal(env.edits.length, 1);
        } finally {
            env.destroy();
        }
    });

    it('preserves {{Duplicated citations}} when exact_only makes 0 fixes on a page with URL-level duplicates', async () => {
        const env = bootSpecialPage({
            pages: {
                'अपरिवर्तित साँचा': {
                    wikitext: [
                        'अ<ref>{{cite web|url=https://example.com/u|title=Alpha}}</ref>',
                        'ब<ref>{{cite web|url=https://example.com/u|title=Beta Different}}</ref>',
                        '== सन्दर्भ ==',
                        '{{Duplicated citations}}',
                        '{{Reflist}}'
                    ].join('\n')
                }
            }
        });
        try {
            await runFix(env, {
                titles: ['अपरिवर्तित साँचा'],
                opMode: 'autosave',
                matchRule: 'exact_only',
                removeTpl: true,
                removeTplIfClean: false
            });
            assert.equal(env.edits.length, 0);
        } finally {
            env.destroy();
        }
    });

    it('processes identifier citation even when secondary author wikipedia.org link is present', async () => {
        const env = bootSpecialPage({
            pages: {
                'पहचानकर्ता और लेखक विकिलिंक': {
                    wikitext: [
                        'अ<ref>{{cite journal|title=Study|doi=10.5555/test|author-link=https://en.wikipedia.org/wiki/Author}}</ref>',
                        'ब<ref>{{cite journal|title=Study|doi=10.5555/test|author-link=https://en.wikipedia.org/wiki/Author}}</ref>'
                    ].join('\n'),
                    parsedHtml: '<div class="mw-parser-output"><div class="mw-heading"><h2 id="सन्दर्भ">सन्दर्भ</h2></div><div class="reflist"><ol class="references">' +
                        '<li id="cite_note-1"><span class="reference-text"><a href="https://en.wikipedia.org/wiki/Author">Author</a>. doi:<a href="https://doi.org/10.5555/test">10.5555/test</a></span></li>' +
                        '<li id="cite_note-2"><span class="reference-text"><a href="https://en.wikipedia.org/wiki/Author">Author</a>. doi:<a href="https://doi.org/10.5555/test">10.5555/test</a></span></li>' +
                        '</ol></div></div>'
                }
            }
        });
        try {
            await runScan(env, { titles: ['पहचानकर्ता और लेखक विकिलिंक'], opMode: 'scan' });
            assert.equal(env.$('#drm-results-tbody tr.drm-result-row').length, 1);
        } finally {
            env.destroy();
        }
    });
});
