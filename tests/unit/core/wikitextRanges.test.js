'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
    getIgnoredRanges,
    getLdrRanges,
    getRangeContaining,
    isIndexInRanges
} = require('../../../src/core/wikitextRanges');

test('getIgnoredRanges covers comments, paired tags, attrs, and self-closing tags', () => {
    const wt = [
        'Text <!-- <ref>c</ref> -->',
        '<nowiki attr="1"><ref>nw</ref></nowiki>',
        'before <nowiki /> after',
        '<pre><ref>pre</ref></pre>',
        '<syntaxhighlight lang="js" title="a>b"><ref>sh</ref></syntaxhighlight>',
        '<syntaxhighlight lang="xml" />',
        '<source lang="py"><ref>src</ref></source>',
        '<code><ref>code</ref></code>',
        '<math>x^2</math>',
        '<timeline>Period = from:1 till:2</timeline>',
        '<templatedata>{"params":{}}</templatedata>',
        '<noinclude><ref>ni</ref></noinclude>',
        '<includeonly><ref>io</ref></includeonly>',
        '<onlyinclude><ref>oi</ref></onlyinclude>'
    ].join(' ');

    const ranges = getIgnoredRanges(wt);
    assert.equal(ranges.length, 14);
    assert.deepEqual(
        ranges.map((r) => r.tag),
        [
            'comment', 'nowiki', 'nowiki', 'pre', 'syntaxhighlight',
            'syntaxhighlight', 'source', 'code', 'math', 'timeline',
            'templatedata', 'noinclude', 'includeonly', 'onlyinclude'
        ]
    );

    // Self-closing <nowiki /> must NOT swallow text up to a later tag
    const afterSelfClosing = wt.indexOf('after');
    assert.equal(isIndexInRanges(afterSelfClosing, ranges), false);

    // Every <ref> inside protected regions must be inside an ignored range
    const refMatches = [...wt.matchAll(/<ref>/g)];
    assert.equal(refMatches.length, 9);
    for (const m of refMatches) {
        assert.equal(isIndexInRanges(m.index, ranges), true);
    }
});

test('getIgnoredRanges handles nested protected tags without splitting outer range', () => {
    const wt = '<pre><!-- comment --><nowiki>x</nowiki></pre> outside';
    const ranges = getIgnoredRanges(wt);
    assert.equal(ranges.length, 1);
    assert.equal(ranges[0].tag, 'pre');
    assert.equal(isIndexInRanges(wt.indexOf('outside'), ranges), false);
});

test('getLdrRanges covers <references> and {{Reflist|refs=...}} with Hindi/namespace aliases', () => {
    const wt = [
        'Body <ref name="a" />',
        '<!-- <references><ref name="fake">x</ref></references> -->',
        '<references />',
        '<references group="notes"><ref name="n1">Note</ref></references>',
        '{{Reflist|30em}}',
        '{{साँचा:टिप्पणीसूची|refs=<ref name="a">{{cite web|url=https://example.com}}</ref>}}',
        '{{Template:Reflist|refs=<ref name="b">B</ref>}}',
        '{{सन्दर्भसूची|refs=<ref name="c">C</ref>}}',
        '{{संदर्भसूची|refs=<ref name="d">D</ref>}}',
        '{{Notelist|refs=<ref name="e">E</ref>}}'
    ].join('\n');

    const ignored = getIgnoredRanges(wt);
    const ldr = getLdrRanges(wt, ignored);

    assert.equal(ldr.length, 6);
    assert.equal(ldr[0].kind, 'references');
    assert.equal(wt.slice(ldr[0].start, ldr[0].end), '<references group="notes"><ref name="n1">Note</ref></references>');
    for (let i = 1; i < ldr.length; i++) {
        assert.equal(ldr[i].kind, 'reflist');
    }
    // Plain {{Reflist|30em}} without |refs= must NOT be LDR
    assert.equal(isIndexInRanges(wt.indexOf('{{Reflist|30em}}'), ldr), false);
    // Self-closing <references /> must NOT be LDR
    assert.equal(isIndexInRanges(wt.indexOf('<references />'), ldr), false);
});

test('getRangeContaining and isIndexInRanges enforce [start, end) bounds', () => {
    const ranges = [
        { start: 10, end: 20, tag: 'a' },
        { start: 30, end: 40, tag: 'b' }
    ];
    assert.equal(getRangeContaining(9, ranges), null);
    assert.equal(getRangeContaining(10, ranges).tag, 'a');
    assert.equal(getRangeContaining(19, ranges).tag, 'a');
    assert.equal(getRangeContaining(20, ranges), null);
    assert.equal(isIndexInRanges(30, ranges), true);
    assert.equal(isIndexInRanges(40, ranges), false);
});

test('Tier 5: getLdrRanges detects {{टिप्पणीसूची<!-- comment -->|refs=...}} and {{Reflist<!-- c -->|refs=...}}', () => {
    const wt = [
        'Body<ref name="x" />',
        '{{टिप्पणीसूची<!-- comment -->|refs=<ref name="x">https://ex.com/x</ref><ref name="y">https://ex.com/x</ref>}}',
        '{{Reflist<!-- c2 -->|refs=<ref name="z">Z</ref>}}'
    ].join('\n');
    const ignored = getIgnoredRanges(wt);
    const ldr = getLdrRanges(wt, ignored);
    assert.equal(ldr.length, 2);
    assert.equal(ldr[0].kind, 'reflist');
    assert.equal(ldr[1].kind, 'reflist');
});

test('v6.2: getIgnoredRanges ignores <score>, <graph>, <mapframe>, <hiero>, <ce>, and <chem> blocks', () => {
    const wt = [
        'Body',
        '<score>\\relative { c <ref>https://ignored.score</ref> }</score>',
        '<graph>{"data": "<ref>https://ignored.graph</ref>"}</graph>',
        '<mapframe width="100" height="100">{"text":"<ref>https://ignored.map</ref>"}</mapframe>',
        '<hiero>A1-<ref>https://ignored.hiero</ref></hiero>',
        '<ce>H2O <ref>https://ignored.ce</ref></ce>',
        '<chem>CO2 <ref>https://ignored.chem</ref></chem>'
    ].join('\n');

    const ignored = getIgnoredRanges(wt);
    for (const marker of ['ignored.score', 'ignored.graph', 'ignored.map', 'ignored.hiero', 'ignored.ce', 'ignored.chem']) {
        const idx = wt.indexOf(marker);
        assert.ok(idx !== -1);
        assert.equal(isIndexInRanges(idx, ignored), true, 'Expected ignored range for ' + marker);
    }
});
