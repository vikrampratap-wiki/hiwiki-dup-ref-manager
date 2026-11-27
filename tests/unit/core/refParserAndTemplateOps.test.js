'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { parseRefTokensSafely, extractUniqueRefBlocksFromWikitext } = require('../../../src/core/refParser');
const {
    normalizeTemplateName,
    findMaintenanceTemplates,
    hasDuplicateTemplate,
    removeDuplicateCitationsTemplate,
    escapeTemplateParamValue,
    findReferencesHeadingInsertPos,
    applyDuplicateTemplateToWikitext,
    buildTagEditSummary
} = require('../../../src/core/templateOps');

test('parseRefTokensSafely preserves case, handles > inside quotes, preserves follow/extends/extra attrs', () => {
    const wt = [
        '<ref name="a>b" group="Notes" dir="rtl">First</ref>',
        '<ref name="News" data-info="name=fake">Upper</ref>',
        '<ref name="news">Lower</ref>',
        '<ref follow="News">Continuation</ref>',
        '<ref name="sub" extends="News">Subref</ref>',
        '<ref group="Notes" name="a>b" />'
    ].join('\n');

    const tokens = parseRefTokensSafely(wt);
    assert.equal(tokens.length, 6);
    assert.equal(tokens[0].name, 'a>b');
    assert.equal(tokens[0].group, 'Notes');
    assert.equal(tokens[0].extraAttrsRaw, 'dir="rtl"');

    assert.equal(tokens[1].name, 'News');
    assert.equal(tokens[2].name, 'news');
    assert.equal(tokens[3].follow, 'News');
    assert.equal(tokens[4].name, 'sub');
    assert.equal(tokens[4].extends, 'News');
    assert.equal(tokens[5].isSelfClosing, true);
    assert.equal(tokens[5].group, 'Notes');
    assert.equal(tokens[5].name, 'a>b');
});

test('parseRefTokensSafely never pairs unclosed <ref> across LDR boundaries', () => {
    const wt = [
        'Body text with unclosed <ref name="broken">dangling text',
        '<references>',
        '<ref name="valid">Valid LDR</ref>',
        '</references>'
    ].join('\n');
    const tokens = parseRefTokensSafely(wt);
    assert.equal(tokens.length, 1);
    assert.equal(tokens[0].name, 'valid');
    assert.equal(tokens[0].isInsideLDR, true);

    const wtStrayCloseInLdr = [
        'Body <ref>unclosed',
        '{{Reflist|refs=</ref><ref name="ok">Inside</ref>}}'
    ].join('\n');
    const tokens2 = parseRefTokensSafely(wtStrayCloseInLdr);
    assert.equal(tokens2.length, 1);
    assert.equal(tokens2[0].name, 'ok');
    assert.equal(tokens2[0].isInsideLDR, true);
});

test('extractUniqueRefBlocksFromWikitext respects case-sensitive names and secondary Wikipedia links', () => {
    const wt = [
        '<ref name="News">{{cite web|url=https://bbc.com/1|author-link=https://en.wikipedia.org/wiki/A}}</ref>',
        '<ref name="news">{{cite web|url=https://cnn.com/2}}</ref>',
        '<ref name="News">{{cite web|url=https://bbc.com/1|author-link=https://en.wikipedia.org/wiki/A}}</ref>'
    ].join(' ');
    const blocks = extractUniqueRefBlocksFromWikitext(wt);
    assert.equal(blocks.length, 2);
});

test('templateOps normalizes underscores and namespace prefixes, escapes params, and handles commented headings', () => {
    assert.equal(normalizeTemplateName('साँचा:Duplicated_citations '), 'duplicated citations');
    assert.equal(normalizeTemplateName('Template:Duplicate_references'), 'duplicate references');

    const wt = [
        '== सन्दर्भ == <!-- comment here -->',
        '{{साँचा:Duplicated_citations|reason=test}}',
        '<nowiki>{{Duplicated citations}}</nowiki>',
        '{{Reflist}}'
    ].join('\n');

    assert.equal(hasDuplicateTemplate(wt), true);
    const tpls = findMaintenanceTemplates(wt);
    assert.equal(tpls.length, 1);

    const removed = removeDuplicateCitationsTemplate(wt);
    assert.equal(removed.templateRemoved, true);
    assert.ok(removed.wikitext.includes('<nowiki>{{Duplicated citations}}</nowiki>'));
    assert.ok(!removed.wikitext.includes('साँचा:Duplicated_citations'));

    assert.equal(escapeTemplateParamValue('https://ex.com/?a=1|b={{c}}'), 'https://ex.com/?a&#61;1&#124;b&#61;&#123;&#123;c&#125;&#125;');

    const plainWt = 'Lead\n\n== सन्दर्भ == <!-- keep me -->\n{{Reflist}}';
    const pos = findReferencesHeadingInsertPos(plainWt);
    assert.ok(pos > 0);
    assert.equal(plainWt.slice(0, pos), 'Lead\n\n== सन्दर्भ == <!-- keep me -->');

    const tagged = applyDuplicateTemplateToWikitext(
        plainWt,
        [{ url: 'https://ex.com/?a=1|b={{x}}', refs: [{ num: 1 }, { num: 2 }] }],
        new Date(2026, 0, 15)
    );
    assert.equal(tagged.changed, true);
    assert.ok(tagged.newWikitext.includes('== सन्दर्भ == <!-- keep me -->\n{{Duplicated citations|reason='));
    assert.ok(tagged.newWikitext.includes('|date=जनवरी 2026}}'));
    assert.ok(tagged.newWikitext.includes('https://ex.com/?a&#61;1&#124;b&#61;&#123;&#123;x&#125;&#125;'));
    assert.equal(tagged.newWikitext.includes('}}\n\n{{Reflist}}'), false);
    assert.ok(tagged.newWikitext.includes('}}\n{{Reflist}}'));
    assert.equal(hasDuplicateTemplate(tagged.newWikitext), true);

    const eofHeading = 'Lead\n== सन्दर्भ ==';
    const taggedEof = applyDuplicateTemplateToWikitext(
        eofHeading,
        [{ url: 'https://ex.com/eof', refs: [{ num: 1 }, { num: 2 }] }],
        new Date(2026, 0, 15)
    );
    assert.equal(taggedEof.changed, true);
    assert.ok(taggedEof.newWikitext.endsWith('}}\n'));

    const summary = buildTagEditSummary([{ url: 'https://ex.com' }]);
    assert.ok(summary.includes('1 द्विरुक्त सन्दर्भ चिह्नित'));
});
