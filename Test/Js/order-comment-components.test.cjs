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

const SAVE_ERROR = 'Could not save. Please try again.';
const TOO_LONG = 'Your comment is %1 character(s) too long. Please shorten it.';
const LIMIT_REACHED = 'You have reached the limit.';
/** What the labels of the fields say. */
const LABELS = { order_comment_dropdown: 'Delivery preference', order_comment_text: 'Order instructions' };
const SAVE_URL = 'https://store.invalid/bluefairy_ordercomments/cart/saveComment/';
const DROPDOWN = 'order_comment_dropdown';
const TEXT = 'order_comment_text';
const LEFT_ON_CART = 'bluefairy_order_comment_left';
const BEFORE_SUBMIT = 'checkout:payment:before-submit';

/** The template's inline script, which holds no PHP. */
function scriptOf(template) {
    const file = path.join(__dirname, '../../view/frontend/templates', template, 'order-comment.phtml');
    const scripts = [...fs.readFileSync(file, 'utf8').matchAll(/^<script>\n([\s\S]*?)^<\/script>/gm)];

    assert.equal(scripts.length, 1, `${template}: one inline script expected`);
    assert.doesNotMatch(scripts[0][1], /<\?/, `${template}: PHP in the script`);
    return scripts[0][1];
}

/**
 * A field with this value in the HTML. Like a browser's, a dropdown has the value '' when it is given one that is not
 * among its options, and has no defaultValue. Only a field that is on the page can have the focus.
 */
function fieldWith(name, value, maxLength, options, required, document) {
    const isDropdown = name === DROPDOWN;
    const allowed = (wanted) => (!isDropdown || options.includes(wanted) ? wanted : '');
    const lines = (text) => text.replaceAll('\r\n', '\n');
    let current = lines(allowed(value));

    return {
        name,
        localName: isDropdown ? 'select' : 'textarea',
        maxLength,
        required,
        defaultValue: isDropdown ? undefined : value,
        isConnected: true,
        labels: [{ querySelector: () => ({ textContent: `\n    ${LABELS[name]}\n` }) }],
        ...(isDropdown ? {} : { selectionStart: 0, selectionEnd: 0, selectionDirection: 'none' }),
        focus() {
            if (this.isConnected) {
                document.activeElement = this;
            }
        },
        setSelectionRange(selectionStart, selectionEnd, selectionDirection) {
            assert.ok(!isDropdown, 'a dropdown has no selection');
            Object.assign(this, { selectionStart, selectionEnd, selectionDirection });
        },
        querySelector: (selector) => {
            assert.equal(selector, 'option[selected]');
            return isDropdown && allowed(value) !== '' ? { value } : null;
        },
        get value() {
            return current;
        },
        set value(wanted) {
            current = allowed(wanted);
        }
    };
}

/** Lets every promise that can go on do so. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/**
 * A page with the template's component on it. `fields` maps the names of the fields that are switched on to
 * [value, limit, is required]. Before Alpine starts, the browser puts `restored` into them without an event, and
 * `early` is entered with the events of a shopper; then `beforeStart` runs. The page has loaded at
 * `loadEventEnd`, or not yet. `left` is what sessionStorage has for the checkout, null for a browser that refuses it. Time stands still until clock.pass() is called, and a request waits until the test
 * answers it.
 */
function open(
    template,
    fields,
    {
        dataset = {},
        alpineIsRunning = false,
        restored = {},
        early = {},
        beforeStart = () => {},
        navigator = { userActivation: { hasBeenActive: true } },
        loadEventEnd = 0,
        left
    } = {}
) {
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
    const stores = {};
    const body = { localName: 'body' };
    const document = { body, activeElement: body };
    const Alpine = {
        data(name, factory) {
            assert.ok(!(name in registered), `${name} registered twice`);
            registered[name] = factory;
        },
        store: (name, value) => (value === undefined ? stores[name] : (stores[name] = value))
    };
    const window = {
        addEventListener: (name, run) => (listeners[name] ||= new Set()).add(run),
        removeEventListener: (name, run) => listeners[name]?.delete(run)
    };
    document.addEventListener = window.addEventListener;

    const stored = left ? { [LEFT_ON_CART]: left } : {};

    Object.defineProperty(window, 'sessionStorage', {
        get() {
            if (left === null) {
                throw new Error('SecurityError');
            }
            return {
                getItem: (key) => stored[key] ?? null,
                setItem: (key, value) => (stored[key] = value),
                removeItem: (key) => delete stored[key]
            };
        }
    });
    const dispatch = (name, event = {}) => [...(listeners[name] || [])].forEach((run) => run(event));

    if (alpineIsRunning) {
        window.Alpine = Alpine;
    }
    const context = vm.createContext({
        window,
        navigator,
        document,
        Alpine,
        hyva: { getFormKey: () => 'key-of-the-shopper' },
        URLSearchParams,
        AbortController,
        fetch: (url, options) =>
            new Promise((resolve, reject) => {
                options.signal.addEventListener('abort', () => reject(options.signal.reason));
                requests.push({
                    url,
                    method: options.method,
                    headers: { ...options.headers },
                    keepalive: options.keepalive,
                    sent: Object.fromEntries(options.body),
                    raw: options.body.toString(),
                    answer: (json) => resolve({ ok: true, json: async () => json }),
                    answerWith: (response) => resolve(response),
                    fail: () => reject(new TypeError('Failed to fetch'))
                });
            }),
        performance: {
            now: () => now,
            // As in a browser, 0 until the page has loaded.
            getEntriesByType: (type) =>
                type === 'navigation' ? [{ loadEventEnd: now >= loadEventEnd ? loadEventEnd : 0 }] : []
        },
        setTimeout: (run, ms) => {
            timers.set(nextTimer, { run, at: now + ms });
            return nextTimer++;
        },
        clearTimeout: (id) => timers.delete(id)
    });
    const runScript = () => vm.runInContext(scriptOf(template), context);

    runScript();
    if (!alpineIsRunning) {
        assert.deepEqual(registered, {}, 'registered before Alpine was there');
        dispatch('alpine:init');
    }

    const names = Object.keys(registered);

    assert.equal(names.length, 1, 'one component expected');

    /** Alpine starts the component on a panel with these fields. */
    function start(shown, options = ['', 'door', 'neighbour'], putBack = {}, entered = {}, beforeInit = () => {}) {
        const component = registered[names[0]]();
        const elements = Object.entries(shown).map(([name, [value, maxLength = -1, required = false]]) =>
            fieldWith(name, value, maxLength, options, required, document)
        );

        elements.filter(({ name }) => name in putBack).forEach((field) => (field.value = putBack[field.name]));
        for (const target of elements.filter(({ name }) => name in entered)) {
            if (target.localName === 'textarea') {
                dispatch('beforeinput', { target });
            }
            target.value = entered[target.name];
            // From a text field when the shopper leaves it.
            dispatch('change', { target });
        }

        component.$root = {
            dataset: {
                saveUrl: SAVE_URL,
                saveError: SAVE_ERROR,
                tooLong: TOO_LONG,
                limitReached: LIMIT_REACHED,
                cartMark: 'mark-of-the-cart',
                ...dataset
            },
            querySelector: (selector) => elements.find(({ name }) => selector === `[name="${name}"]`) || null,
            querySelectorAll: (selector) => {
                assert.equal(selector, 'select, textarea');
                return elements;
            }
        };
        beforeInit();
        component.init();
        return { component, elements };
    }

    return {
        ...start(fields, undefined, restored, early, beforeStart),
        name: names[0],
        requests,
        clock,
        dispatch,
        /** The fields the checkout would find, or null. */
        handedOver() {
            const entry = JSON.parse(stored[LEFT_ON_CART] || 'null');

            assert.ok(!entry || (entry.cart === 'mark-of-the-cart' && Date.now() - entry.time < 60_000));
            return entry && entry.fields;
        },
        /** The entry as it is stored. */
        written: () => stored[LEFT_ON_CART],
        /** As the checkout does. */
        takeHandOver: () => delete stored[LEFT_ON_CART],
        listening: (name) => listeners[name]?.size || 0,
        field(name) {
            return this.elements.find((element) => element.name === name);
        },
        type(value) {
            this.component.$event = { target: this.field(TEXT) };
            this.field(TEXT).value = value;
            this.component.onTextInput();
        },
        pick(value) {
            this.component.$event = { target: this.field(DROPDOWN) };
            this.field(DROPDOWN).value = value;
            this.component.onOptionChange();
        },
        /** Picks an option and stays on it until it is saved. */
        choose(value) {
            this.pick(value);
            clock.pass(300);
        },
        status() {
            return ['saving', 'saved', 'cut', 'restored', 'error'].filter((name) => this.component[name]).join(' ');
        },
        /** The shopper goes into a field, with the caret there. */
        enter(name, start = 0, end = start, direction = 'none') {
            const field = this.field(name);

            field.focus();
            this.component.$event = { target: field };
            this.component.onFieldEntered();
            if (field.localName === 'textarea') {
                field.setSelectionRange(start, end, direction);
            }
        },
        /** The browser says "blur". Without `to` nothing else has the focus. */
        async leave(to = body) {
            document.activeElement = to;
            this.component.onFieldLeft();
            await settle();
        },
        leaveSilently(to) {
            document.activeElement = to;
        },
        focused: () => (document.activeElement === body ? '' : document.activeElement),
        /** Hyvä takes the old cart off the page, and the focus with it. */
        takeAway() {
            this.elements.forEach((element) => {
                element.isConnected = false;
                if (document.activeElement === element) {
                    document.activeElement = body;
                }
            });
        },
        /** Hyvä puts a new cart on the page. A store without a strict policy runs its scripts again. */
        replace(shown, { runsScripts = false, options } = {}) {
            this.takeAway();
            if (runsScripts) {
                window.Alpine = Alpine;
                runScript();
            }
            // Alpine 3.14.3 goes through the removed elements first.
            this.component.destroy();
            Object.assign(this, start(shown, options));
        }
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

for (const template of ['cart', 'checkout']) {
    test(`${template}: a text over the limit says how many characters the store would cut`, () => {
        const page = open(template, { [TEXT]: ['Ring twice.', 10] });
        const says = (text) => {
            page.field(TEXT).value = text;
            page.component.countChars();
            const { isTooLong, isWithinLimit, tooLongMessage, remainingChars } = page.component;

            assert.equal(isWithinLimit, !isTooLong, 'one of the two is shown');
            return [isTooLong, tooLongMessage, remainingChars];
        };

        // The limit was lowered after this was stored. It is said before a key is pressed.
        assert.equal(page.component.isTooLong, true);
        assert.equal(page.component.tooLongMessage, TOO_LONG.replace('%1', '1'));
        assert.deepEqual(says('Ring twice!!!'), [true, TOO_LONG.replace('%1', '3'), 0]);
        assert.deepEqual(says('Ring twice'), [false, '', 0]);
        assert.deepEqual(says('Ring'), [false, '', 6]);
        // The store counts an emoji as one character, the browser as two.
        assert.deepEqual(says('\u{1F381}'.repeat(10)), [false, '', 0]);
        assert.deepEqual(says('\u{1F381}'.repeat(11)), [true, TOO_LONG.replace('%1', '1'), 0]);
    });
}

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

    const { url, method, headers, keepalive, sent } = page.requests[0];

    assert.deepEqual(
        { url, method, headers, keepalive, sent },
        {
            url: SAVE_URL,
            method: 'POST',
            // Magento answers a bad form key with the module's own message only when this is there.
            headers: { 'X-Requested-With': 'XMLHttpRequest' },
            keepalive: true,
            sent: { form_key: 'key-of-the-shopper', [TEXT]: 'Ring twice.' }
        }
    );
});

test('cart: only the option the shopper stays on is saved, without the text nobody changed', () => {
    const page = open('cart', { [DROPDOWN]: [''], [TEXT]: ['Ring twice.', 120] });

    page.pick('door');
    page.clock.pass(299);
    page.pick('neighbour');
    page.clock.pass(299);
    assert.equal(page.requests.length, 0);
    page.clock.pass(1);
    assert.equal(page.requests.length, 1);
    assert.deepEqual(page.requests[0].sent, { form_key: 'key-of-the-shopper', [DROPDOWN]: 'neighbour' });
});

test('cart: leaving the dropdown or the page does not wait for the pause', () => {
    for (const leave of [(page) => page.component.onFieldLeft(), (page) => page.dispatch('beforeunload')]) {
        const page = cart();

        page.pick('door');
        leave(page);
        assert.equal(page.requests.length, 1);
        page.clock.pass(300);
        assert.equal(page.requests.length, 1);
    }
});

test('cart: a save without an answer has failed after 20 seconds, and the next one goes out', async () => {
    const page = cart();

    page.choose('door');
    page.type('Ring twice.');
    page.clock.pass(19_999);
    await settle();
    assert.equal(page.requests.length, 1);
    assert.equal(page.status(), 'saving');
    page.clock.pass(1);
    await settle();
    assert.equal(page.requests.length, 2, 'what was waiting');
    assert.deepEqual(page.requests[1].sent, {
        form_key: 'key-of-the-shopper',
        [DROPDOWN]: 'door',
        [TEXT]: 'Ring twice.'
    });
    page.clock.pass(20_000);
    await settle();
    assert.equal(page.status(), 'error');
    assert.equal(page.component.message, SAVE_ERROR);
    assert.equal(page.requests.length, 2);
});

test('cart: a save sent on leaving does not block later ones when the page stays, as after a download', async () => {
    const page = cart();

    page.type('Ring twice.');
    page.dispatch('beforeunload');
    page.clock.pass(20_000);
    await settle();
    assert.equal(page.status(), 'error');
    page.choose('door');
    assert.equal(page.requests.length, 2);
    page.requests[1].answer({ success: true });
    await settle();
    assert.equal(page.status(), 'saved');
    assert.equal(page.clock.pending(), 1, 'only the timer of the message');
});

test('cart: the value of the store takes the place of what the browser put back, and nothing is sent', () => {
    const page = open(
        'cart',
        { [DROPDOWN]: ['door'], [TEXT]: ['Ring\r\nonce.', 120] },
        { restored: { [DROPDOWN]: 'neighbour', [TEXT]: 'Old text.' } }
    );
    const without = open('cart', { [DROPDOWN]: [''] }, { restored: { [DROPDOWN]: 'door' } });

    assert.equal(page.field(TEXT).value, 'Ring\nonce.');
    assert.equal(page.component.remainingChars, 110);
    assert.equal(page.field(DROPDOWN).value, 'door');
    assert.equal(without.field(DROPDOWN).value, '');
    assert.equal(cart().status(), '', 'nothing was put back');
    for (const shown of [page, without]) {
        const { component, dispatch, clock, requests } = shown;

        assert.equal(shown.status(), 'restored');
        component.onFieldLeft();
        clock.pass(800);
        dispatch('beforeunload');
        assert.equal(requests.length, 0);
    }
});

test('cart: what the shopper enters before Alpine has started is kept and saved', () => {
    const stored = { [DROPDOWN]: [''], [TEXT]: ['Ring.', 120] };
    const page = open('cart', stored, { early: { [DROPDOWN]: 'door', [TEXT]: 'Ring twice.' } });

    assert.equal(page.field(DROPDOWN).value, 'door');
    assert.equal(page.field(TEXT).value, 'Ring twice.');
    assert.equal(page.component.remainingChars, 109);
    page.clock.pass(800);
    assert.equal(page.requests.length, 1);
    assert.deepEqual(page.requests[0].sent, {
        form_key: 'key-of-the-shopper',
        [DROPDOWN]: 'door',
        [TEXT]: 'Ring twice.'
    });

    // Typed into old text the browser had put back: the store's text wins.
    const old = open('cart', stored, { restored: { [TEXT]: 'Old.' }, early: { [TEXT]: 'Old text.' } });

    assert.equal(old.field(TEXT).value, 'Ring.');
    old.dispatch('beforeunload');
    assert.equal(old.requests.length, 0);
});

test('cart: a change nobody made, as when Firefox opens a closed tab again, is undone and not sent', () => {
    const stored = { [DROPDOWN]: ['door'], [TEXT]: ['Ring twice.', 120] };
    const nobody = () => ({ userActivation: { hasBeenActive: false } });
    const before = open('cart', stored, {
        navigator: nobody(),
        early: { [DROPDOWN]: 'neighbour', [TEXT]: 'Old text.' }
    });
    const navigator = nobody();
    const after = open('cart', stored, { navigator });

    after.pick('neighbour');
    after.type('Old text.');
    for (const page of [before, after]) {
        assert.equal(page.field(DROPDOWN).value, 'door');
        assert.equal(page.field(TEXT).value, 'Ring twice.');
        assert.equal(page.component.remainingChars, 109);
        page.component.onFieldLeft();
        page.clock.pass(60_000);
        page.dispatch('beforeunload');
        assert.equal(page.requests.length, 0);
        assert.equal(page.status(), 'restored', 'until the next edit');
    }

    // From the first click or key on, a change is the shopper's.
    navigator.userActivation.hasBeenActive = true;
    after.type('Ring once.');
    assert.equal(after.status(), '');
    after.clock.pass(800);
    assert.deepEqual(after.requests[0].sent, { form_key: 'key-of-the-shopper', [TEXT]: 'Ring once.' });
});

test('cart: only the first change of a field without a click or key is undone, for voice control', () => {
    const page = cart({ navigator: { userActivation: { hasBeenActive: false } } });

    page.type('Old text.');
    page.clock.pass(800);
    assert.equal(page.field(TEXT).value, '');
    assert.equal(page.requests.length, 0);
    page.type('Ring twice.');
    page.pick('neighbour');
    assert.equal(page.field(TEXT).value, 'Ring twice.');
    assert.equal(page.component.remainingChars, 109);
    assert.equal(page.field(DROPDOWN).value, '', 'the first change of this field');
    page.clock.pass(800);
    assert.deepEqual(page.requests[0].sent, { form_key: 'key-of-the-shopper', [TEXT]: 'Ring twice.' });
});

test("cart: a second after the page has loaded, an entry without a click or key is the shopper's", () => {
    const options = { navigator: { userActivation: { hasBeenActive: false } }, loadEventEnd: 5000 };
    const [soon, later] = [cart(options), cart(options)];

    soon.clock.pass(5999);
    soon.type('Ring twice.');
    assert.equal(soon.field(TEXT).value, '');
    assert.equal(soon.status(), 'restored');

    later.clock.pass(6000);
    later.type('Ring twice.');
    assert.equal(later.field(TEXT).value, 'Ring twice.');
    assert.equal(later.status(), '');
    later.clock.pass(800);
    assert.equal(later.requests[0].sent[TEXT], 'Ring twice.');
});

test('cart: what was put back before Alpine has started does not use up the one undo of the field', () => {
    const page = cart({ navigator: { userActivation: { hasBeenActive: false } }, restored: { [TEXT]: 'Old text.' } });

    assert.equal(page.status(), 'restored');
    page.type('Old text.');
    assert.equal(page.field(TEXT).value, '', 'the event of the browser is undone too');
    page.clock.pass(800);
    assert.equal(page.requests.length, 0);
    page.type('Ring twice.');
    assert.equal(page.field(TEXT).value, 'Ring twice.');
});

test('cart: an event that changes nothing is not an undone entry', () => {
    const page = cart({ navigator: { userActivation: { hasBeenActive: false } } });

    page.type('');
    assert.equal(page.status(), '');
    page.type('Old text.');
    assert.equal(page.status(), 'restored', 'the first change is still undone');
});

test('cart: that one field was undone is still said when the other one has been saved', async () => {
    const page = open(
        'cart',
        { [DROPDOWN]: [''], [TEXT]: ['Ring twice.', 120] },
        { restored: { [DROPDOWN]: 'neighbour' }, early: { [TEXT]: 'Ring once.' } }
    );

    assert.equal(page.field(DROPDOWN).value, '');
    assert.equal(page.field(TEXT).value, 'Ring once.');
    assert.equal(page.status(), 'restored');
    page.clock.pass(800);
    assert.equal(page.status(), 'saving');
    page.requests[0].answer({ success: true, [TEXT]: 'Ring once.' });
    await settle();
    assert.equal(page.status(), 'restored');
    page.type('Ring.');
    assert.equal(page.status(), '');
});

test("cart: what the browser put back does not become the shopper's by a click before Alpine has started", () => {
    const navigator = { userActivation: { hasBeenActive: false } };
    const page = open(
        'cart',
        { [DROPDOWN]: ['door'], [TEXT]: ['Ring twice.', 120] },
        {
            navigator,
            early: { [DROPDOWN]: 'neighbour', [TEXT]: 'Old text.' },
            beforeStart: () => (navigator.userActivation.hasBeenActive = true)
        }
    );

    assert.equal(page.field(DROPDOWN).value, 'door');
    assert.equal(page.field(TEXT).value, 'Ring twice.');
    page.component.onFieldLeft();
    page.dispatch('beforeunload');
    assert.equal(page.requests.length, 0);
});

test("cart: in a browser that does not tell whether somebody was there, a change is the shopper's", () => {
    const page = cart({ navigator: {} });

    page.type('Ring twice.');
    page.clock.pass(800);
    assert.equal(page.requests[0].sent[TEXT], 'Ring twice.');
});

test('cart: a line break is sent as one character', () => {
    const page = cart();

    page.type('Ring\ntwice.');
    page.clock.pass(800);
    assert.equal(page.requests[0].raw, `form_key=key-of-the-shopper&${TEXT}=Ring%0Atwice.`);
});

test('cart: leaving the field saves what is waiting, and nothing twice', async () => {
    const page = cart();

    page.component.onFieldLeft();
    assert.equal(page.requests.length, 0, 'nothing was entered');
    page.type('Ring twice.');
    page.component.onFieldLeft();
    assert.equal(page.requests.length, 1);
    page.clock.pass(800);
    page.component.onFieldLeft();
    page.requests[0].answer({ success: true });
    await settle();
    page.component.onFieldLeft();
    assert.equal(page.requests.length, 1);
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

test('cart: "Saved" goes away as soon as the shopper changes a field again', async () => {
    for (const again of [(page) => page.type('R'), (page) => page.pick('neighbour')]) {
        const page = cart();

        page.choose('door');
        page.requests[0].answer({ success: true });
        await settle();
        assert.equal(page.status(), 'saved');
        again(page);
        assert.equal(page.status(), '');
        assert.equal(page.requests.length, 1);
    }
});

for (const template of ['cart', 'checkout']) {
    test(`${template}: a screen reader hears that the limit is reached, and only when the shopper types`, () => {
        const page = open(template, { [TEXT]: ['Ring twice', 10] });

        assert.equal(page.component.remainingChars, 0);
        assert.equal(page.component.limitMessage, '', 'nothing is said when the page opens');
        page.type('Ring twic');
        assert.equal(page.component.limitMessage, '');
        page.type('Ring twice');
        assert.equal(page.component.limitMessage, LIMIT_REACHED);
        page.type('Ring');
        assert.equal(page.component.limitMessage, '');

        // The template has no such message without a limit.
        const free = open(template, { [TEXT]: ['Ring'] }, { dataset: { limitReached: undefined } });

        free.type('Ring twice');
        assert.equal(free.component.limitMessage, '');
    });
}

test('cart: a message about what was entered names the field, or both', () => {
    const nobody = { userActivation: { hasBeenActive: false } };
    const one = cart({ navigator: nobody, restored: { [TEXT]: 'Old text.' } });
    const both = cart({ navigator: nobody, restored: { [DROPDOWN]: 'door', [TEXT]: 'Old text.' } });

    assert.deepEqual([one.status(), one.component.fieldNames], ['restored', 'Order instructions: ']);
    assert.deepEqual(
        [both.status(), both.component.fieldNames],
        ['restored', 'Delivery preference, Order instructions: ']
    );
    assert.equal(cart().component.fieldNames, '');
});

const HTML_TEXT = 'Deliver <before 5pm';

test('cart: a text the store cut takes the place of what was typed, and the shopper is told', async () => {
    const page = cart();

    page.type(HTML_TEXT);
    page.component.onFieldLeft();
    page.requests[0].answer({ success: true, [TEXT]: 'Deliver ' });
    await settle();
    assert.equal(page.field(TEXT).value, 'Deliver ');
    assert.equal(page.component.remainingChars, 112);
    assert.equal(page.status(), 'cut');
    assert.equal(page.component.fieldNames, 'Order instructions: ');

    // It stays, also on a new panel, and the stored text is not sent again.
    page.replace({ [DROPDOWN]: [''], [TEXT]: ['', 120] });
    assert.equal(page.field(TEXT).value, 'Deliver ', 'the HTML is from before the save');
    page.component.onFieldLeft();
    page.clock.pass(60_000);
    page.dispatch('beforeunload');
    assert.equal(page.status(), 'cut');
    assert.equal(page.requests.length, 1);

    page.type('Deliver before 5pm');
    assert.equal(page.status(), '');
    assert.equal(page.component.fieldNames, '');
    page.component.onFieldLeft();
    page.requests[1].answer({ success: true, [TEXT]: 'Deliver before 5pm' });
    await settle();
    assert.equal(page.status(), 'saved');
    assert.equal(page.field(TEXT).value, 'Deliver before 5pm');
});

test('cart: a "<" the store kept is nothing to tell the shopper about', async () => {
    const page = cart();

    page.type('I <3 you');
    page.component.onFieldLeft();
    page.requests[0].answer({ success: true, [TEXT]: 'I <3 you' });
    await settle();
    assert.equal(page.status(), 'saved');
    assert.equal(page.field(TEXT).value, 'I <3 you');
});

test('cart: the message that a part was cut goes away when the cart comes with a newer comment', async () => {
    const page = cart();

    page.type(HTML_TEXT);
    page.component.onFieldLeft();
    page.requests[0].answer({ success: true, [TEXT]: 'Deliver ' });
    await settle();
    page.replace({ [DROPDOWN]: ['door'], [TEXT]: ['Deliver ', 120] });
    assert.equal(page.status(), 'cut', 'the other field is newer');
    page.replace({ [DROPDOWN]: ['door'], [TEXT]: ['From the other tab.', 120] });
    assert.equal(page.field(TEXT).value, 'From the other tab.');
    assert.equal(page.status(), '');
    page.component.onFieldLeft();
    assert.equal(page.requests.length, 1);

    // Nor does it come back with the next save.
    page.choose('neighbour');
    page.requests[1].answer({ success: true, [DROPDOWN]: 'neighbour' });
    await settle();
    assert.equal(page.status(), 'saved');
});

test('cart: when the message about one field is over, the one about the other field is shown', async () => {
    const navigator = { userActivation: { hasBeenActive: true } };
    const page = cart({ navigator });

    page.type(HTML_TEXT);
    page.component.onFieldLeft();
    page.requests[0].answer({ success: true, [TEXT]: 'Deliver ' });
    await settle();
    navigator.userActivation.hasBeenActive = false;
    page.pick('neighbour');
    assert.equal(page.status(), 'restored');
    page.replace({ [DROPDOWN]: ['door'], [TEXT]: ['Deliver ', 120] });
    assert.equal(page.status(), 'cut', 'the text is still a part of what was entered');
    page.replace({ [DROPDOWN]: ['door'], [TEXT]: ['From the other tab.', 120] });
    assert.equal(page.status(), '');
});

/** A comment whose save got no answer, on a page that is back from the browser's page cache. */
async function cutOff() {
    const page = cart();

    page.type('Old.');
    page.dispatch('pagehide');
    page.requests[0].fail();
    await settle();
    page.dispatch('pageshow', { persisted: true });
    return page;
}

test('cart: back from the page cache, a comment without an answer is not sent again, nor called saved', async () => {
    const page = await cutOff();

    page.component.onFieldLeft();
    assert.equal(page.requests.length, 1, 'not sent when the shopper leaves the field');
    page.dispatch('beforeunload');
    page.replace({ [DROPDOWN]: [''], [TEXT]: ['Newer.', 120] });
    page.clock.pass(60_000);
    assert.equal(page.requests.length, 1);
    assert.equal(page.field(TEXT).value, 'Old.');
    assert.equal(page.status(), 'error');
    assert.equal(page.component.message, SAVE_ERROR);

    page.replace({ [DROPDOWN]: [''], [TEXT]: ['Old.', 120] });
    assert.equal(page.status(), '', 'the store has it after all');
});

test('cart: back from the page cache, the error stays while the other field is saved, until an edit', async () => {
    const page = await cutOff();

    page.choose('door');
    assert.deepEqual(page.requests[1].sent, { form_key: 'key-of-the-shopper', [DROPDOWN]: 'door' });
    page.requests[1].answer({ success: true });
    await settle();
    assert.equal(page.status(), 'error', 'the text is not saved');
    page.type('Newest.');
    assert.equal(page.status(), '');
    page.component.onFieldLeft();
    page.requests[2].answer({ success: true });
    await settle();
    assert.equal(page.status(), 'saved');
});

test('cart: back from the page cache, the error comes before what is said about the other field', async () => {
    const page = await cutOff();

    page.choose('door');
    page.requests[1].answer({ success: true, [DROPDOWN]: '' });
    await settle();
    assert.equal(page.field(DROPDOWN).value, '');
    assert.equal(page.status(), 'error', 'the text is not saved');
});

test('cart: back from the page cache, an answer that comes late still counts', async () => {
    const page = cart();

    page.type('Ring twice.');
    page.dispatch('pagehide');
    page.dispatch('pageshow', { persisted: true });
    assert.equal(page.status(), 'saving');
    page.requests[0].answer({ success: true });
    await settle();
    assert.equal(page.status(), 'saved');
    page.clock.pass(2000);
    assert.equal(page.status(), '');
});

test('cart: a page that is shown for the first time forgets nothing', async () => {
    const page = cart();

    page.type('Ring twice.');
    page.component.onFieldLeft();
    page.requests[0].fail();
    await settle();
    page.dispatch('pageshow', { persisted: false });
    page.component.onFieldLeft();
    assert.equal(page.requests.length, 2);
});

test('cart: an option the store no longer has is not shown as picked, and the shopper is told', async () => {
    const page = open('cart', { [DROPDOWN]: ['neighbour'], [TEXT]: ['Ring twice.', 120] });

    page.choose('door');
    page.requests[0].answer({ success: true, [DROPDOWN]: '' });
    await settle();
    assert.equal(page.field(DROPDOWN).value, '');
    assert.equal(page.field(TEXT).value, 'Ring twice.', 'was not sent');
    assert.equal(page.status(), 'cut');
    page.component.onFieldLeft();
    page.dispatch('beforeunload');
    assert.equal(page.requests.length, 1);
});

test('cart: a text the shopper has gone on typing is left alone, and the next save answers for it', async () => {
    const page = cart();

    page.type(HTML_TEXT);
    page.component.onFieldLeft();
    page.type(`${HTML_TEXT}, please`);
    page.requests[0].answer({ success: true, [TEXT]: 'Deliver ' });
    await settle();
    assert.equal(page.field(TEXT).value, `${HTML_TEXT}, please`);
    page.clock.pass(800);
    assert.equal(page.requests[1].sent[TEXT], `${HTML_TEXT}, please`);
    page.requests[1].answer({ success: true, [TEXT]: 'Deliver ' });
    await settle();
    assert.equal(page.field(TEXT).value, 'Deliver ');
    assert.equal(page.status(), 'cut');
});

test('cart: that one field was cut is still said when the save of the other one ends', async () => {
    const page = cart();

    page.choose('door');
    page.type('Ring twice.');
    page.requests[0].answer({ success: true, [DROPDOWN]: '' });
    await settle();
    assert.equal(page.field(DROPDOWN).value, '');
    page.clock.pass(800);
    page.requests[1].answer({ success: true, [TEXT]: 'Ring twice.' });
    await settle();
    assert.equal(page.status(), 'cut');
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
    test(`cart: a save that failed says so until the next one, which has its values too: ${name}`, async () => {
        const page = cart();

        page.choose('door');
        answer(page.requests[0]);
        await settle();
        assert.equal(page.status(), 'error');
        assert.equal(page.component.message, SAVE_ERROR);
        page.clock.pass(60_000);
        assert.equal(page.status(), 'error');
        assert.equal(page.requests.length, 1, 'it does not try again by itself');

        page.type('Ring twice.');
        page.clock.pass(800);
        assert.equal(page.status(), 'saving');
        assert.deepEqual(page.requests[1].sent, {
            form_key: 'key-of-the-shopper',
            [DROPDOWN]: 'door',
            [TEXT]: 'Ring twice.'
        });
    });
}

test('cart: the message of the store takes the place of ours, for that failure only', async () => {
    const page = cart();

    page.choose('door');
    page.requests[0].answer({ success: false, message: 'No active cart.' });
    await settle();
    assert.equal(page.status(), 'error');
    assert.equal(page.component.message, 'No active cart.');
    page.component.onFieldLeft();
    page.requests[1].fail();
    await settle();
    assert.equal(page.component.message, SAVE_ERROR);
});

const NEW_CART = { [DROPDOWN]: [''], [TEXT]: ['', 120] };

test('cart: a shopper who was in the dropdown is in the new one', () => {
    const page = cart();

    page.enter(DROPDOWN);
    page.replace(NEW_CART);
    assert.equal(page.focused(), page.field(DROPDOWN));
});

test('cart: a "blur" for a field that is being taken off the page does not count as leaving it', async () => {
    const page = cart();

    page.enter(TEXT);
    const left = page.leave();

    page.takeAway();
    await left;
    page.replace(NEW_CART);
    assert.equal(page.focused(), page.field(TEXT));
});

test('cart: a new cart does not take the focus from a shopper who is somewhere else', async () => {
    const button = { localName: 'button' };
    const cases = {
        'never was in a field': [() => {}, ''],
        'left the field, for nothing else': [(page) => page.leave(), ''],
        'left the field for a button': [(page) => page.leave(button), button],
        // Only now, and the browser has said nothing about the field.
        'is on a button when the new cart comes': [(page) => page.leaveSilently(button), button]
    };

    for (const [name, [act, expected]] of Object.entries(cases)) {
        const page = cart();

        if (name !== 'never was in a field') {
            page.enter(TEXT);
        }
        await act(page);
        page.replace(NEW_CART);
        assert.equal(page.focused(), expected, name);
    }
});

test('cart: a field that is no longer offered takes no focus', () => {
    const page = cart();

    page.enter(TEXT);
    page.replace({ [DROPDOWN]: [''] });
    assert.equal(page.focused(), '');
});

const LEAVING = {
    'the field': (page) => page.component.onFieldLeft(),
    'the page': (page) => page.dispatch('beforeunload'),
    'the page, on a phone': (page) => page.dispatch('pagehide'),
    'the panel, which Hyvä takes away': (page) => page.component.destroy()
};

for (const [name, leave] of Object.entries(LEAVING)) {
    test(`cart: what failed is sent again on leaving ${name}, until it is saved`, async () => {
        const page = cart();

        page.choose('door');
        page.requests[0].fail();
        await settle();
        leave(page);
        assert.equal(page.requests.length, 2);
        assert.equal(page.requests[1].sent[DROPDOWN], 'door');
        page.requests[1].answer({ success: true });
        await settle();
        leave(page);
        assert.equal(page.requests.length, 2);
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

test('cart: an answer does not send a text the shopper is still typing', async () => {
    const page = cart();

    page.choose('door');
    page.type('Ri');
    page.requests[0].answer({ success: true });
    await settle();
    assert.equal(page.requests.length, 1);
    page.type('Ring twice.');
    page.clock.pass(800);
    assert.deepEqual(page.requests[1].sent, { form_key: 'key-of-the-shopper', [TEXT]: 'Ring twice.' });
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

test('cart: leaving the page sends what is waiting, once, in a request that outlives the page', () => {
    const page = cart();

    page.dispatch('beforeunload');
    page.dispatch('pagehide');
    assert.equal(page.requests.length, 0, 'nothing was waiting');

    page.type('Ring twice.');
    page.dispatch('beforeunload');
    assert.equal(page.requests.length, 1, 'before the request for the next page');
    assert.equal(page.requests[0].keepalive, true);
    assert.equal(page.requests[0].sent[TEXT], 'Ring twice.');
    page.dispatch('pagehide');
    page.clock.pass(800);
    assert.equal(page.requests.length, 1, 'and not again');
});

test('cart: a text too long for a request that outlives the page is still sent', () => {
    const page = open('cart', { [TEXT]: [''] });
    const rest = 64 * 1024 - `form_key=key-of-the-shopper&${TEXT}=`.length;

    page.type('a'.repeat(rest));
    page.component.onFieldLeft();
    assert.equal(page.requests[0].raw.length, 64 * 1024);
    assert.equal(page.requests[0].keepalive, true);

    const longer = open('cart', { [TEXT]: [''] });

    longer.type('a'.repeat(rest + 1));
    longer.component.onFieldLeft();
    assert.equal(longer.requests[0].keepalive, false);
});

test('cart: leaving during a save sends all that is not saved, and the older answer changes nothing', async () => {
    const page = cart();

    page.choose('door');
    page.type('Ring twice.');
    page.dispatch('beforeunload');
    assert.equal(page.requests.length, 2);
    assert.equal(page.requests[1].sent[DROPDOWN], 'door');
    assert.equal(page.requests[1].sent[TEXT], 'Ring twice.');
    page.requests[0].answer({ success: false });
    await settle();
    assert.equal(page.status(), 'saving');
    page.requests[1].answer({ success: true });
    await settle();
    assert.equal(page.status(), 'saved');
});

for (const runsScripts of [false, true]) {
    const store = runsScripts ? 'a store that runs the script again' : 'a store with a strict policy';

    test(`cart: text typed while Hyvä replaces the cart stays on the page and is sent once: ${store}`, async () => {
        const page = cart();

        page.type('Ring twice.');
        page.replace({ [DROPDOWN]: ['door'], [TEXT]: ['', 120] }, { runsScripts });
        assert.equal(page.field(TEXT).value, 'Ring twice.');
        assert.equal(page.component.remainingChars, 109);
        assert.equal(page.field(DROPDOWN).value, 'door', 'what the shopper did not touch comes from the store');
        assert.equal(page.status(), 'saving');
        page.clock.pass(800);
        page.requests[0].answer({ success: true });
        await settle();
        assert.equal(page.status(), 'saved', 'the new panel shows it');
        assert.equal(page.requests.length, 1);
        assert.deepEqual(page.requests[0].sent, { form_key: 'key-of-the-shopper', [TEXT]: 'Ring twice.' });
        assert.equal(page.listening('beforeunload'), 1);
    });

    test(`cart: a shopper who was typing goes on at the same place in the new cart: ${store}`, () => {
        const page = cart();

        page.enter(TEXT);
        page.type('Ring twice.');
        page.enter(TEXT, 4, 6, 'backward');
        const old = page.field(TEXT);

        page.replace({ [DROPDOWN]: [''], [TEXT]: ['', 120] }, { runsScripts });
        const field = page.field(TEXT);

        assert.notEqual(field, old);
        assert.equal(page.focused(), field);
        assert.equal(field.value, 'Ring twice.');
        assert.deepEqual([field.selectionStart, field.selectionEnd, field.selectionDirection], [4, 6, 'backward']);

        // Alpine has not said "focus" for the new field, and the cart changes once more.
        page.replace({ [DROPDOWN]: [''], [TEXT]: ['', 120] }, { runsScripts });
        assert.equal(page.focused(), page.field(TEXT));
        assert.equal(page.field(TEXT).selectionStart, 4);
    });

    test(`cart: HTML from before the last save does not bring an old text back: ${store}`, async () => {
        const page = open('cart', { [DROPDOWN]: [''], [TEXT]: ['Ring.', 120] });

        for (const text of ['Ring once.', 'Ring twice.']) {
            page.type(text);
            page.component.onFieldLeft();
            page.requests.at(-1).answer({ success: true });
            await settle();
        }
        page.clock.pass(19_999);
        for (const stale of ['Ring.', 'Ring once.']) {
            page.replace({ [DROPDOWN]: [''], [TEXT]: [stale, 120] }, { runsScripts });
            assert.equal(page.field(TEXT).value, 'Ring twice.');
            assert.equal(page.component.remainingChars, 109);
        }
        page.dispatch('beforeunload');
        assert.equal(page.requests.length, 2, 'nothing but the two saves');
    });

    test(`cart: a newer text from another tab is shown, and not written over: ${store}`, async () => {
        const page = cart();

        page.type('Ring once.');
        page.component.onFieldLeft();
        page.requests[0].answer({ success: true });
        await settle();
        page.replace({ [DROPDOWN]: ['door'], [TEXT]: ['From the other tab.', 120] }, { runsScripts });
        assert.equal(page.field(TEXT).value, 'From the other tab.');
        assert.equal(page.component.remainingChars, 101);
        page.component.onFieldLeft();
        page.dispatch('beforeunload');
        assert.equal(page.requests.length, 1, 'nothing is sent');

        // Later the other tab goes back to what this page had before, and then clears the text.
        page.clock.pass(20_000);
        for (const text of ['Ring once.', '']) {
            page.replace({ [DROPDOWN]: ['door'], [TEXT]: [text, 120] }, { runsScripts });
            assert.equal(page.field(TEXT).value, text);
            page.component.onFieldLeft();
        }
        assert.equal(page.requests.length, 1, 'nothing is sent');
        page.choose('neighbour');
        assert.deepEqual(page.requests[1].sent, { form_key: 'key-of-the-shopper', [DROPDOWN]: 'neighbour' });
    });

    test(`cart: a save that fails after its panel has gone is shown in the new one: ${store}`, async () => {
        const page = cart();

        page.choose('door');
        page.replace({ [DROPDOWN]: ['door'], [TEXT]: ['', 120] }, { runsScripts });
        assert.equal(page.requests.length, 1);
        page.requests[0].fail();
        await settle();
        assert.equal(page.status(), 'error');
        page.component.onFieldLeft();
        assert.equal(page.requests[1].sent[DROPDOWN], 'door');
    });
}

test('cart: HTML from before the last save is also known by a text that came from another tab', async () => {
    const page = cart();
    const other = { [DROPDOWN]: [''], [TEXT]: ['From the other tab.', 120] };

    page.replace(other);
    page.type('Ring twice.');
    page.component.onFieldLeft();
    page.requests[0].answer({ success: true });
    await settle();
    page.replace(other);
    assert.equal(page.field(TEXT).value, 'Ring twice.');
});

test('cart: how long HTML can be old counts from the answer of the store', async () => {
    const page = cart();

    page.type('Ring twice.');
    page.component.onFieldLeft();
    page.clock.pass(15_000);
    page.requests[0].answer({ success: true });
    await settle();
    page.clock.pass(19_999);
    page.replace({ [DROPDOWN]: [''], [TEXT]: ['', 120] });
    assert.equal(page.field(TEXT).value, 'Ring twice.');
    page.clock.pass(1);
    page.replace({ [DROPDOWN]: [''], [TEXT]: ['', 120] });
    assert.equal(page.field(TEXT).value, '');
});

test('cart: a text the store kept shorter is shown as the store has it, and nothing is sent', async () => {
    const page = cart();

    page.type('Ring <twice>.');
    page.component.onFieldLeft();
    page.requests[0].answer({ success: true });
    await settle();
    page.replace({ [DROPDOWN]: [''], [TEXT]: ['Ring .', 120] });
    assert.equal(page.field(TEXT).value, 'Ring .');
    page.component.onFieldLeft();
    page.replace({ [DROPDOWN]: [''], [TEXT]: ['Ring .', 120] });
    page.dispatch('beforeunload');
    page.clock.pass(20_000);
    assert.equal(page.requests.length, 1);
});

test('cart: an option the store has removed is not cleared by the page itself', async () => {
    const withoutDoor = { options: ['', 'neighbour'] };
    const saved = cart();

    saved.choose('door');
    saved.requests[0].answer({ success: true });
    await settle();
    saved.replace({ [DROPDOWN]: [''], [TEXT]: ['', 120] }, withoutDoor);
    assert.equal(saved.field(DROPDOWN).value, '');
    saved.component.onFieldLeft();
    saved.dispatch('beforeunload');
    assert.equal(saved.requests.length, 1);

    const failed = cart();

    failed.choose('door');
    failed.requests[0].fail();
    await settle();
    failed.replace({ [DROPDOWN]: [''], [TEXT]: ['', 120] }, withoutDoor);
    failed.requests[1].fail();
    await settle();
    failed.component.onFieldLeft();
    assert.deepEqual(
        failed.requests.map(({ sent }) => sent[DROPDOWN]),
        ['door', 'door', 'door']
    );
});

/** The cart page of a shopper who has a saved option and text. */
const savedCart = (options) => open('cart', { [DROPDOWN]: ['door'], [TEXT]: ['Ring.', 120] }, options);

function leavePage(page) {
    page.dispatch('beforeunload');
    page.dispatch('pagehide');
}

test('cart: leaving hands what was edited to the checkout, a cleared field too, and nothing else', () => {
    const page = savedCart({ left: '"earlier"' });

    assert.equal(page.handedOver(), null, 'the entry of an earlier visit is gone');
    leavePage(page);
    assert.equal(page.handedOver(), null);

    page.type('');
    assert.equal(page.handedOver(), null, 'not before the page is left');
    leavePage(page);
    assert.deepEqual(page.handedOver(), { [TEXT]: '' });

    page.pick('neighbour');
    leavePage(page);
    assert.deepEqual(page.handedOver(), { [DROPDOWN]: 'neighbour', [TEXT]: '' });
});

test('cart: leaving hands over a save that is under way, and one that has failed', async () => {
    const page = savedCart();

    page.type('Knock.');
    page.component.onFieldLeft();
    leavePage(page);
    assert.equal(page.requests.length, 1);
    assert.deepEqual(page.handedOver(), { [TEXT]: 'Knock.' });

    page.requests[0].fail();
    await settle();
    leavePage(page);
    assert.deepEqual(page.handedOver(), { [TEXT]: 'Knock.' });
});

test('cart: what is confirmed is handed over for 20 seconds more, because the checkout can be older', async () => {
    const page = savedCart();

    page.type('');
    page.dispatch('beforeunload');
    // The checkout can have been made before this save.
    page.requests[0].answer({ success: true, [TEXT]: '' });
    await settle();
    page.dispatch('pagehide');
    assert.deepEqual(page.handedOver(), { [TEXT]: '' });

    // The shopper stayed, as after a download.
    page.clock.pass(19_999);
    leavePage(page);
    assert.deepEqual(page.handedOver(), { [TEXT]: '' });
    page.clock.pass(1);
    leavePage(page);
    assert.equal(page.handedOver(), null);
});

test('cart: an edit that is saved while the checkout loads is handed over, also when nothing was before', async () => {
    for (const first of ['abc', null]) {
        const page = cart();

        if (first) {
            page.type(first);
        }
        page.dispatch('beforeunload');
        assert.deepEqual(page.handedOver(), first && { [TEXT]: first });
        if (first) {
            page.requests[0].answer({ success: true, [TEXT]: first });
            await settle();
        }
        page.type('abcd');
        page.component.onFieldLeft();
        page.requests.at(-1).answer({ success: true, [TEXT]: 'abcd' });
        await settle();
        page.dispatch('pagehide');
        assert.deepEqual(page.handedOver(), { [TEXT]: 'abcd' });
    }
});

test('cart: a save answered before a browser says only "pagehide" is handed over, as the store kept it', async () => {
    const page = savedCart();

    page.type('Knock <b');
    page.component.onFieldLeft();
    page.requests[0].answer({ success: true, [TEXT]: 'Knock ' });
    await settle();
    page.dispatch('pagehide');
    assert.deepEqual(page.handedOver(), { [TEXT]: 'Knock ' });
});

test("cart: the entry is written as the base module's checkout reads it", () => {
    const page = savedCart();

    page.pick('');
    page.type('Ring\ntwice');
    leavePage(page);
    // The base module's own test has the same line.
    assert.equal(
        page.written().replace(/"time":\d{13},/, '"time":1800000000000,'),
        '{"cart":"mark-of-the-cart","time":1800000000000,"fields":{"order_comment_dropdown":"","order_comment_text":"Ring\\ntwice"}}'
    );
});

test('cart: what the checkout has taken already is not written again when the page is hidden', () => {
    const page = savedCart();

    page.type('Knock.');
    page.dispatch('beforeunload');
    page.takeHandOver();
    page.dispatch('pagehide');
    assert.equal(page.handedOver(), null);
});

test('cart: back from the page cache, nothing is handed over until the next edit', async () => {
    const page = savedCart();

    page.type('Knock.');
    // The only event of some browsers on phones.
    page.dispatch('pagehide');
    assert.deepEqual(page.handedOver(), { [TEXT]: 'Knock.' });
    page.dispatch('pageshow', { persisted: true });
    assert.equal(page.handedOver(), null);
    leavePage(page);
    assert.equal(page.handedOver(), null);
    // Late, to the save from before.
    page.requests[0].answer({ success: true, [TEXT]: 'Knock.' });
    await settle();
    leavePage(page);
    assert.equal(page.handedOver(), null, 'the checkout can have a newer comment');
    page.type('Knock.');
    leavePage(page);
    assert.deepEqual(page.handedOver(), { [TEXT]: 'Knock.' });
});

test('cart: a browser that refuses the storage still saves on leaving', () => {
    const page = savedCart({ left: null });

    page.type('Knock.');
    leavePage(page);
    assert.deepEqual(page.requests[0].sent, { form_key: 'key-of-the-shopper', [TEXT]: 'Knock.' });
});

/** The checkout fields on a page of a cart that holds what is in their HTML. */
const checkout = (fields, dataset, left) => {
    const [storedDropdown, storedText] = [DROPDOWN, TEXT].map((name) => fields[name]?.[0] ?? '');

    return open('checkout', fields, { dataset: { storedDropdown, storedText, ...dataset }, left });
};

test('checkout: the payment carries the two values the shopper entered', () => {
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

/** What the payment gets when the event is sent now. */
function paymentOf(page) {
    const paymentMethod = {};

    page.dispatch(BEFORE_SUBMIT, { detail: { paymentMethod } });
    // The object is made in the other context, which deepEqual tells apart.
    return JSON.parse(JSON.stringify(paymentMethod));
}

test('checkout: a field the shopper did not change is not sent, and one that was cleared is', () => {
    const page = checkout({ [DROPDOWN]: ['door'], [TEXT]: ['Ring\r\ntwice.', 120] });

    assert.deepEqual(paymentOf(page), {});
    page.field(TEXT).value = '';
    assert.deepEqual(paymentOf(page), { extension_attributes: { [TEXT]: '' } });
});

test('checkout: a field that was sent once is sent again, so that the old text can come back', () => {
    const page = checkout({ [DROPDOWN]: ['door'], [TEXT]: ['Ring twice.', 120] });

    page.field(TEXT).value = 'Ring once.';
    assert.deepEqual(paymentOf(page), { extension_attributes: { [TEXT]: 'Ring once.' } });
    page.field(TEXT).value = 'Ring twice.';
    assert.deepEqual(paymentOf(page), { extension_attributes: { [TEXT]: 'Ring twice.' } });
});

test('checkout: an option of the cart that the store no longer has is sent as none', () => {
    const page = checkout({ [DROPDOWN]: [''] }, { storedDropdown: 'gone' });

    assert.deepEqual(paymentOf(page), { extension_attributes: { [DROPDOWN]: '' } });
});

test('checkout: a field that is switched off is not sent', () => {
    const page = checkout({ [DROPDOWN]: ['door'] }, { storedText: 'Ring twice.' });

    page.field(DROPDOWN).value = 'neighbour';
    assert.deepEqual(paymentOf(page), { extension_attributes: { [DROPDOWN]: 'neighbour' } });
});

test('checkout: the store learns that an empty required field was offered, from an older base module too', () => {
    const fields = { [DROPDOWN]: ['door', -1, true], [TEXT]: ['', 120, true] };

    assert.deepEqual(paymentOf(checkout(fields)), { extension_attributes: { [TEXT]: '' } });
    assert.deepEqual(paymentOf(checkout(fields, { knowsOffered: '1' })), {
        extension_attributes: { order_comment_offered: true }
    });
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

/** The checkout fields of a cart with a saved option and text, after the cart page left this entry. */
const checkoutAfter = (fields, changes = {}, dataset = {}) =>
    checkout(
        { [DROPDOWN]: ['door'], [TEXT]: ['Ring.', 20] },
        dataset,
        JSON.stringify({ cart: 'mark-of-the-cart', time: Date.now() - 1000, fields, ...changes })
    );
const shownIn = (page) => [page.field(DROPDOWN).value, page.field(TEXT).value];

test('checkout: what the shopper left on the cart page is shown and sent, once', () => {
    const page = checkoutAfter({ [DROPDOWN]: 'neighbour', [TEXT]: 'Knock.' });

    assert.deepEqual(shownIn(page), ['neighbour', 'Knock.']);
    assert.equal(page.component.remainingChars, 14);
    assert.equal(page.handedOver(), null);
    assert.deepEqual(paymentOf(page), { extension_attributes: { [DROPDOWN]: 'neighbour', [TEXT]: 'Knock.' } });
});

test('checkout: putting the rendered text back is sent too, because the store can have the other one by then', () => {
    const page = checkoutAfter({ [TEXT]: 'Knock.' });

    page.field(TEXT).value = 'Ring.';
    assert.deepEqual(paymentOf(page), { extension_attributes: { [TEXT]: 'Ring.' } });
});

test('checkout: fields the shopper emptied on the cart page are empty, and sent as empty', () => {
    const page = checkoutAfter({ [DROPDOWN]: '', [TEXT]: '' });

    assert.deepEqual(shownIn(page), ['', '']);
    assert.deepEqual(paymentOf(page), { extension_attributes: { [DROPDOWN]: '', [TEXT]: '' } });
});

test('checkout: an entry that is old, broken, of another cart or refused by the browser changes nothing', () => {
    const fields = { [TEXT]: 'Knock.' };
    const stored = { [DROPDOWN]: ['door'], [TEXT]: ['Ring.', 20] };

    for (const page of [
        checkoutAfter(fields, { time: Date.now() - 60_000 }),
        checkoutAfter(fields, { time: Date.now() + 60_000 }),
        checkoutAfter(fields, { time: 'now' }),
        checkoutAfter(fields, { cart: 'another' }),
        checkoutAfter(fields, { cart: undefined }),
        checkoutAfter(fields, { cart: '' }, { cartMark: '' }),
        checkoutAfter(fields, { cart: undefined }, { cartMark: undefined }),
        checkoutAfter(null),
        checkoutAfter({ [DROPDOWN]: null, [TEXT]: 5 }),
        checkoutAfter({ [DROPDOWN]: 'gone' }),
        checkout(stored, {}, 'not JSON'),
        checkout(stored, {}, 'null'),
        checkout(stored, {}, null)
    ]) {
        assert.deepEqual(shownIn(page), ['door', 'Ring.']);
        assert.deepEqual(paymentOf(page), {});
    }
});
