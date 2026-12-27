/**
 * Copyright (c) 2026 Blue Fairy Development LLC. MIT licence; see LICENSE.txt.
 *
 * The two Alpine components, run from the inline scripts of the shipped templates, on a small stand-in for the page.
 * Run: node --test Test/Js/*.test.cjs
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SAVE_URL = 'https://store.invalid/bluefairy_ordercomments/cart/saveComment/';
const DROPDOWN = 'order_comment_dropdown';
const TEXT = 'order_comment_text';
const BEFORE_SUBMIT = 'checkout:payment:before-submit';

/** The template's inline script, which holds no PHP. */
function scriptOf(template) {
    const file = path.join(__dirname, '../../view/frontend/templates', template, 'order-comment.phtml');
    const scripts = [...fs.readFileSync(file, 'utf8').matchAll(/^<script>\n([\s\S]*?)^<\/script>/gm)];

    assert.equal(scripts.length, 1, `${template}: one inline script expected`);
    assert.doesNotMatch(scripts[0][1], /<\?/, `${template}: PHP in the script`);
    return scripts[0][1];
}

/** Lets every promise that can go on do so. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/**
 * A page with the template's component on it. `fields` maps the names of the fields that are switched on to
 * [value, limit]. Time stands still until clock.pass() is called, and a request waits until the test answers it.
 */
function open(template, fields, { dataset = {}, alpineIsRunning = false } = {}) {
    const listeners = {};
    const requests = [];
    const timers = new Map();
    let now = 0;
    let nextTimer = 1;

    const clock = {
        pending: () => timers.size,
        pass(ms) {
            const end = now + ms;

            for (;;) {
                const due = [...timers].filter(([, { at }]) => at <= end).sort(([, a], [, b]) => a.at - b.at)[0];

                if (!due) {
                    break;
                }
                timers.delete(due[0]);
                now = due[1].at;
                due[1].run();
            }
            now = end;
        }
    };
    const registered = {};
    const Alpine = { data: (name, factory) => (registered[name] = factory) };
    const window = {
        addEventListener: (name, run) => (listeners[name] ||= new Set()).add(run),
        removeEventListener: (name, run) => listeners[name]?.delete(run)
    };
    const dispatch = (name, event = {}) => [...(listeners[name] || [])].forEach((run) => run(event));

    if (alpineIsRunning) {
        window.Alpine = Alpine;
    }
    vm.runInNewContext(scriptOf(template), {
        window,
        Alpine,
        hyva: { getFormKey: () => 'key-of-the-shopper' },
        FormData: class {
            entries = [];
            append(name, value) {
                this.entries.push([name, value]);
            }
        },
        fetch: (url, options) =>
            new Promise((resolve, reject) => {
                requests.push({
                    url,
                    method: options.method,
                    keepalive: options.keepalive,
                    sent: Object.fromEntries(options.body.entries),
                    answer: (json) => resolve({ ok: true, json: async () => json }),
                    answerWith: (response) => resolve(response),
                    fail: () => reject(new TypeError('Failed to fetch'))
                });
            }),
        setTimeout: (run, ms) => {
            timers.set(nextTimer, { run, at: now + ms });
            return nextTimer++;
        },
        clearTimeout: (id) => timers.delete(id)
    });
    if (!alpineIsRunning) {
        assert.deepEqual(registered, {}, 'registered before Alpine was there');
        dispatch('alpine:init');
    }

    const elements = Object.entries(fields).map(([name, [value, limit = -1]]) => ({ name, value, maxLength: limit }));
    const names = Object.keys(registered);

    assert.equal(names.length, 1, 'one component expected');
    const component = registered[names[0]]();

    component.$root = {
        dataset: { saveUrl: SAVE_URL, ...dataset },
        querySelector: (selector) => elements.find(({ name }) => selector === `[name="${name}"]`) || null,
        querySelectorAll: (selector) => {
            assert.equal(selector, 'select, textarea');
            return elements;
        }
    };
    component.init();

    return {
        component,
        name: names[0],
        requests,
        clock,
        dispatch,
        listening: (name) => listeners[name]?.size || 0,
        field: (name) => elements.find((element) => element.name === name),
        type(value) {
            this.field(TEXT).value = value;
            component.onTextInput();
        },
        choose(value) {
            this.field(DROPDOWN).value = value;
            component.save();
        },
        status: () => ['saving', 'saved', 'error'].filter((name) => component[name]).join(' ')
    };
}

const cart = (options) => open('cart', { [DROPDOWN]: [''], [TEXT]: ['', 120] }, options);

test('each script registers the component its template names', () => {
    assert.equal(cart().name, 'blueFairyCartOrderComment');
    assert.equal(open('checkout', {}).name, 'blueFairyOrderComment');
});

test('a script that arrives when Alpine is already running registers at once', () => {
    assert.equal(cart({ alpineIsRunning: true }).name, 'blueFairyCartOrderComment');
    assert.equal(open('checkout', {}, { alpineIsRunning: true }).name, 'blueFairyOrderComment');
});

test('cart: the counter starts from the text that is there and follows the typing', () => {
    const page = open('cart', { [TEXT]: ['Ring twice.', 20] });

    assert.equal(page.component.remainingChars, 9);
    page.type('Ring once.');
    assert.equal(page.component.remainingChars, 10);
    page.type('');
    assert.equal(page.component.remainingChars, 20);
});

test('cart: without a limit there is nothing to count', () => {
    const page = open('cart', { [TEXT]: ['Ring twice.'] });

    page.type('Ring once.');
    assert.equal(page.component.remainingChars, 0);
});

test('cart: typing is saved once, 800 ms after the last key', () => {
    const page = cart();

    page.type('Ring');
    page.clock.pass(799);
    page.type('Ring twice.');
    page.clock.pass(799);
    assert.equal(page.requests.length, 0);
    assert.equal(page.status(), '');
    page.clock.pass(1);
    assert.equal(page.requests.length, 1);
    assert.equal(page.status(), 'saving');

    const { url, method, keepalive, sent } = page.requests[0];

    assert.deepEqual(
        { url, method, keepalive, sent },
        {
            url: SAVE_URL,
            method: 'POST',
            keepalive: false,
            sent: { form_key: 'key-of-the-shopper', [DROPDOWN]: '', [TEXT]: 'Ring twice.' }
        }
    );
});

test('cart: a chosen option is saved at once, with the text', () => {
    const page = open('cart', { [DROPDOWN]: [''], [TEXT]: ['Ring twice.', 120] });

    page.choose('door');
    assert.equal(page.requests.length, 1);
    assert.equal(page.requests[0].sent[DROPDOWN], 'door');
    assert.equal(page.requests[0].sent[TEXT], 'Ring twice.');
});

test('cart: leaving the field saves what is waiting, and nothing twice', () => {
    const page = cart();

    page.type('Ring twice.');
    page.component.onTextChange();
    assert.equal(page.requests.length, 1);
    page.clock.pass(800);
    page.component.onTextChange();
    assert.equal(page.requests.length, 1);
});

test('cart: a field that is switched off is not sent', () => {
    const page = open('cart', { [DROPDOWN]: [''] });

    page.choose('door');
    assert.deepEqual(Object.keys(page.requests[0].sent), ['form_key', DROPDOWN]);
});

test('cart: a save that worked says so for two seconds', async () => {
    const page = cart();

    page.choose('door');
    page.requests[0].answer({ success: true });
    await settle();
    assert.equal(page.status(), 'saved');
    page.clock.pass(1999);
    assert.equal(page.status(), 'saved');
    page.clock.pass(1);
    assert.equal(page.status(), '');
});

const FAILURES = {
    'success: false': (request) => request.answer({ success: false }),
    'an answer that is not an object': (request) => request.answer(null),
    'an answer that is not JSON': (request) =>
        request.answerWith({ ok: true, json: () => Promise.reject(new SyntaxError('Unexpected token <')) }),
    'a server error, even with success in it': (request) =>
        request.answerWith({ ok: false, json: async () => ({ success: true }) }),
    'no connection': (request) => request.fail()
};

for (const [name, answer] of Object.entries(FAILURES)) {
    test(`cart: a save that failed says so for three seconds: ${name}`, async () => {
        const page = cart();

        page.choose('door');
        answer(page.requests[0]);
        await settle();
        assert.equal(page.status(), 'error');
        page.clock.pass(2999);
        assert.equal(page.status(), 'error');
        page.clock.pass(1);
        assert.equal(page.status(), '');

        page.choose('neighbour');
        assert.equal(page.requests.length, 2, 'the next save goes out');
        assert.equal(page.status(), 'saving');
    });
}

test('cart: changes during a save go out after it, once, with the newest values', async () => {
    const page = cart();

    page.choose('door');
    page.choose('neighbour');
    page.type('Ring twice.');
    page.clock.pass(800);
    assert.equal(page.requests.length, 1, 'one request at a time');

    page.requests[0].answer({ success: true });
    await settle();
    assert.equal(page.status(), 'saving', 'the older answer does not say Saved for the newer values');
    assert.equal(page.requests.length, 2);
    assert.equal(page.requests[1].sent[DROPDOWN], 'neighbour');
    assert.equal(page.requests[1].sent[TEXT], 'Ring twice.');

    page.requests[1].answer({ success: false });
    await settle();
    assert.equal(page.status(), 'error');
    assert.equal(page.requests.length, 2);
});

test('cart: a message is not cut short by the timer of the one before it', async () => {
    const page = cart();

    page.choose('door');
    page.requests[0].answer({ success: true });
    await settle();
    page.clock.pass(1500);
    page.choose('neighbour');
    page.clock.pass(600);
    assert.equal(page.status(), 'saving');
    page.requests[1].answer({ success: true });
    await settle();
    page.clock.pass(1999);
    assert.equal(page.status(), 'saved');
});

test('cart: leaving the page sends what is waiting, in a request that outlives the page', () => {
    const page = cart();

    page.dispatch('pagehide');
    assert.equal(page.requests.length, 0, 'nothing was waiting');

    page.type('Ring twice.');
    page.dispatch('pagehide');
    assert.equal(page.requests.length, 1);
    assert.equal(page.requests[0].keepalive, true);
    assert.equal(page.requests[0].sent[TEXT], 'Ring twice.');
    page.clock.pass(800);
    assert.equal(page.requests.length, 1, 'and not again');
});

test('cart: leaving during a save sends the newer values, and the older answer changes nothing', async () => {
    const page = cart();

    page.choose('door');
    page.choose('neighbour');
    page.dispatch('pagehide');
    assert.equal(page.requests.length, 2);
    assert.equal(page.requests[1].sent[DROPDOWN], 'neighbour');
    page.requests[0].answer({ success: false });
    await settle();
    assert.equal(page.status(), 'saving');
    page.requests[1].answer({ success: true });
    await settle();
    assert.equal(page.status(), 'saved');
});

test('cart: destroy() saves what is waiting and leaves no timer and no listener', async () => {
    const page = cart();

    assert.equal(page.listening('pagehide'), 1);
    page.type('Ring twice.');
    assert.equal(page.clock.pending(), 1);
    page.component.destroy();
    assert.equal(page.requests.length, 1);
    assert.equal(page.clock.pending(), 0);
    assert.equal(page.listening('pagehide'), 0);
    page.requests[0].answer({ success: true });
    await settle();
    assert.equal(page.clock.pending(), 0, 'the answer starts no timer');
});

test('cart: destroy() stops the timer of a message', async () => {
    const page = cart();

    page.choose('door');
    page.requests[0].answer({ success: true });
    await settle();
    assert.equal(page.clock.pending(), 1);
    page.component.destroy();
    assert.equal(page.clock.pending(), 0);
    assert.equal(page.requests.length, 1);
});

const checkout = (fields, dataset) => open('checkout', fields, { dataset });

test('checkout: the payment carries the two values as they are in the fields', () => {
    const page = checkout({ [DROPDOWN]: ['door'], [TEXT]: ['Ring twice.', 120] });
    const paymentMethod = { method: 'checkmo', extension_attributes: { agreement_ids: ['1'] } };

    page.field(DROPDOWN).value = 'neighbour';
    page.field(TEXT).value = 'Ring once.';
    page.dispatch(BEFORE_SUBMIT, { detail: { paymentMethod } });
    assert.deepEqual(paymentMethod, {
        method: 'checkmo',
        extension_attributes: { agreement_ids: ['1'], [DROPDOWN]: 'neighbour', [TEXT]: 'Ring once.' }
    });
});

test('checkout: a payment without extension attributes gets them, also when the fields are empty', () => {
    const page = checkout({ [DROPDOWN]: [''], [TEXT]: ['', 120] });
    const paymentMethod = { method: 'checkmo' };

    page.dispatch(BEFORE_SUBMIT, { detail: { paymentMethod } });
    assert.equal(JSON.stringify(paymentMethod.extension_attributes), JSON.stringify({ [DROPDOWN]: '', [TEXT]: '' }));
});

test('checkout: a field that is switched off keeps the value of the cart', () => {
    const page = checkout({ [DROPDOWN]: ['door'] }, { storedDropdown: 'neighbour', storedText: 'Ring twice.' });
    const paymentMethod = {};

    page.dispatch(BEFORE_SUBMIT, { detail: { paymentMethod } });
    assert.equal(paymentMethod.extension_attributes[DROPDOWN], 'door');
    assert.equal(paymentMethod.extension_attributes[TEXT], 'Ring twice.');
});

test('checkout: an event without a payment method is left alone', () => {
    const page = checkout({ [TEXT]: ['Ring twice.', 120] });

    page.dispatch(BEFORE_SUBMIT, {});
    page.dispatch(BEFORE_SUBMIT, { detail: null });
    const detail = {};

    page.dispatch(BEFORE_SUBMIT, { detail });
    assert.deepEqual(detail, {});
});

test('checkout: the counter follows the typing', () => {
    const page = checkout({ [TEXT]: ['Ring twice.', 20] });

    assert.equal(page.component.remainingChars, 9);
    page.field(TEXT).value = 'Ring';
    page.component.countChars();
    assert.equal(page.component.remainingChars, 16);
});

test('checkout: destroy() stops listening for the payment', () => {
    const page = checkout({ [TEXT]: ['Ring twice.', 120] });
    const paymentMethod = {};

    assert.equal(page.listening(BEFORE_SUBMIT), 1);
    page.component.destroy();
    assert.equal(page.listening(BEFORE_SUBMIT), 0);
    page.dispatch(BEFORE_SUBMIT, { detail: { paymentMethod } });
    assert.deepEqual(paymentMethod, {});
});
