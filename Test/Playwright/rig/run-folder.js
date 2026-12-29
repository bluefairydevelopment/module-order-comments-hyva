#!/usr/bin/env node
// @ts-check
/*
 * run-folder.js <run-dir> - what box.sh needs after a run, from <run-dir>/report/results.json: every picture a step
 * took, copied to <run-dir>/screenshots/<spec>-<step>-<theme>.png, and the totals as key=value lines, for all themes
 * and for each.
 *
 * A test that passed without a picture, and a number of tests that is not the expected one, is a line gap=... . Exit
 * status 0 when there is no gap, else 1. Failed tests do not change it: they are in the totals.
 */
'use strict';
const fs = require('fs');
const path = require('path');

/** The tests in each Hyvä theme, in Luma, and those of order.spec.js. A new test is counted here too. */
const HYVA_TESTS = 23;
const LUMA_TESTS = 3;
const ORDER_TESTS = 7;
/** As in playwright.config.js. */
const hasOrders = (theme) => theme === 'luma' || (!theme.endsWith('-cached') && process.env.UAT_ORDERS !== '0');
/** What lib/shopper.js calls the pictures it attaches: this, and the step. */
const PICTURE = 'step ';

const runDir = process.argv[2];
if (!runDir) {
    throw new Error('usage: run-folder.js <run-dir>');
}
const { config, suites } = JSON.parse(fs.readFileSync(path.join(runDir, 'report', 'results.json'), 'utf8'));
const shots = path.join(runDir, 'screenshots');
fs.mkdirSync(shots, { recursive: true });

const slug = (text) =>
    text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');

const count = () => ({ total: 0, passed: 0, failed: 0, skipped: 0 });
const all = count();
/** @type {Record<string, ReturnType<typeof count>>} */
const themes = Object.fromEntries(config.projects.map(({ name }) => [name, count()]));
const failed = [];
const gaps = [];

function visit(suite) {
    for (const spec of suite.specs || []) {
        for (const test of spec.tests) {
            // "flaky" needs a retry, and there are none: whatever is not expected or skipped has failed.
            const outcome = { expected: 'passed', skipped: 'skipped' }[test.status] || 'failed';
            for (const totals of [all, themes[test.projectName]]) {
                totals.total++;
                totals[outcome]++;
            }
            const results = test.results || [];
            if (outcome !== 'passed') {
                const error = results[0]?.error?.message || '';
                // Without the colours, on one line.
                const reason = error.replace(/[^\x20-\x7e]\[[0-9;]*m/g, '').replace(/\s+/g, ' ');
                const name = `${path.basename(spec.file, '.spec.js')} ${spec.title}`;
                failed.push(`${test.projectName}: ${name} (${outcome}) ${reason.slice(0, 400)}`);
            }
            const pictures = results
                .flatMap(({ attachments }) => attachments)
                .filter(({ name }) => name.startsWith(PICTURE));
            if (outcome === 'passed' && pictures.length === 0) {
                gaps.push(`${test.projectName}: ${spec.title} has no picture`);
            }
            for (const picture of pictures) {
                const step = slug(picture.name.slice(PICTURE.length));
                const name = [path.basename(spec.file, '.spec.js'), step, test.projectName].join('-');
                const content = picture.path ? fs.readFileSync(picture.path) : Buffer.from(picture.body, 'base64');
                fs.writeFileSync(path.join(shots, `${name}.png`), content);
            }
        }
    }
    (suite.suites || []).forEach(visit);
}
suites.forEach(visit);

if (Object.keys(themes).length === 0) {
    gaps.push('no theme was tested');
}
for (const [name, { total }] of Object.entries(themes)) {
    const expected = (name === 'luma' ? LUMA_TESTS : HYVA_TESTS) + (hasOrders(name) ? ORDER_TESTS : 0);
    if (total !== expected) {
        gaps.push(`${name}: ${total} tests, and not ${expected}`);
    }
}
const line = (name, { total, passed, failed: red, skipped }) =>
    `${name}: passed=${passed} failed=${red} skipped=${skipped} of total=${total}`;
console.log(
    [
        line('all themes', all),
        ...Object.entries(themes).map(([name, totals]) => line(name, totals)),
        ...failed.map((title) => `not_passed=${title}`),
        ...gaps.map((gap) => `gap=${gap}`)
    ].join('\n')
);
process.exitCode = gaps.length === 0 ? 0 : 1;
