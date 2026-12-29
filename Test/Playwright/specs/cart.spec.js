// @ts-check
const { test, expect } = require('@playwright/test');
const { info, CACHED, CACHED_PAGE, configure, useTheme } = require('../lib/store');
const {
    CART,
    SAVE,
    FORM_KEY,
    watch,
    expectClean,
    fillCart,
    noteLeaving,
    expectSentOnLeaving,
    openFields,
    fieldsAreShown,
    fieldsAreReady,
    expectValues,
    write,
    pick,
    typeAndSee,
    hold,
    keepSaved,
    pictureOfSaved,
    picture
} = require('../lib/shopper');

const TEXT = 'Ring twice, please.';
const EMPTY = { option: '', label: 'Please select...', text: '' };
const DOOR = { option: 'door', label: 'Leave at the door' };

test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(600_000);
    await useTheme(testInfo.project.name);
    configure();
});

/** A cart with the product in it, and the comment fields of its page. */
async function cartOf(page, testInfo, field = 'text') {
    await fillCart(page);
    const fields = await openFields(page, testInfo.project.name, CART, field);
    await expect(page.locator('#shopping-cart-table').getByText(info.product.name).first()).toBeVisible();
    return fields;
}

test('1 the shopper picks an option, types a comment and finds both again @M2MAP-887', async ({ page }, testInfo) => {
    const problems = await watch(page);
    const fields = await cartOf(page, testInfo);
    await expectValues(fields, EMPTY);
    await expect(fields.counter).toHaveText('120 characters remaining');
    for (const message of [fields.saving, fields.saved, fields.failed]) {
        await expect(message).toBeHidden();
    }

    const height = async () => (await fields.panel.boundingBox())?.height;
    const before = await height();
    const letGo = await hold(page, SAVE);
    await pick(fields, DOOR.label);
    await expect(fields.saving).toBeVisible();
    await expect(fields.saved).toBeHidden();
    await picture(testInfo, 'saving', fields.panel, fields.saving);
    expect(await height(), 'a message does not move the cart').toBe(before);
    letGo();
    await expect(fields.saved).toBeVisible();
    await expect(fields.saving).toBeHidden();

    await keepSaved(page);
    await typeAndSee(fields, TEXT);
    await pictureOfSaved(testInfo, 'saved', fields);

    await page.reload();
    const again = await fieldsAreReady(page, testInfo.project.name);
    await expectValues(again, { ...DOOR, text: TEXT });
    await expect(again.counter).toHaveText(`${120 - TEXT.length} characters remaining`);
    await picture(testInfo, 'reloaded', again.panel);
    await expectClean(page, problems);
});

test('2 a comment that was cleared stays empty @M2MAP-887', async ({ page }, testInfo) => {
    const problems = await watch(page);
    const fields = await cartOf(page, testInfo);
    await pick(fields, DOOR.label);
    await expect(fields.saved).toBeVisible();
    await typeAndSee(fields, TEXT);
    await page.reload();
    const filled = await fieldsAreReady(page, testInfo.project.name);
    await expectValues(filled, { ...DOOR, text: TEXT });

    await write(filled, '');
    await expect(filled.counter).toHaveText('120 characters remaining');
    await expect(filled.saved).toBeVisible();

    await page.reload();
    const again = await fieldsAreReady(page, testInfo.project.name);
    await expectValues(again, { ...DOOR, text: '' });
    await picture(testInfo, 'empty', again.panel);
    await expectClean(page, problems);
});

test('3 a save the store refuses says so, and the next one works @M2MAP-887', async ({ page }, testInfo) => {
    const problems = await watch(page);
    const fields = await cartOf(page, testInfo);
    await page.route(SAVE, (route) => route.fulfill({ json: { success: false } }), { times: 1 });
    await write(fields, 'Ring once.');
    await expect(fields.failed).toBeVisible();
    await expect(fields.saving).toBeHidden();
    await expect(fields.saved).toBeHidden();
    await picture(testInfo, 'refused', fields.panel, fields.failed);

    await typeAndSee(fields, TEXT);
    await expect(fields.failed).toBeHidden();
    await page.reload();
    await expectValues(await fieldsAreReady(page, testInfo.project.name), { ...EMPTY, text: TEXT });
    await expectClean(page, problems);
});

test('4 an error page instead of an answer says so too @M2MAP-887', async ({ page }, testInfo) => {
    const problems = await watch(page);
    const fields = await cartOf(page, testInfo);
    const errorPage = { status: 500, contentType: 'text/html', body: '<h1>Something went wrong</h1>' };
    await page.route(SAVE, (route) => route.fulfill(errorPage), { times: 1 });
    await write(fields, 'Ring once.');
    await expect(fields.failed).toBeVisible();
    await expect(fields.saving).toBeHidden();
    await picture(testInfo, 'server-error', fields.panel, fields.failed);
    await expectClean(page, problems, [/^answer: 500 .*saveComment/, /^console: .*status of 500/]);
});

test('5 a shopper who leaves right after typing finds the comment again @M2MAP-887', async ({ page }, testInfo) => {
    const problems = await watch(page);
    await noteLeaving(page);
    const fields = await cartOf(page, testInfo);
    await expectClean(page, problems);
    await write(fields, TEXT);
    await page.goto(CACHED_PAGE);
    await expectSentOnLeaving(page);
    if (testInfo.project.name === `hyva-strict${CACHED}`) {
        // Magento serves a page from its cache without the hashes of the scripts in it, so a strict policy refuses them
        // all (bluefairy/module-csp-page-cache mends that). This page has no comment fields, and the cart is not cached.
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(500);
        const elsewhere = problems.filter((text) => /^policy violation/.test(text) && !text.endsWith(CACHED_PAGE));
        expect(elsewhere, 'refused scripts of other pages').toEqual([]);
        problems.length = 0;
    }

    // The browser sends the two in this order. Which one the store finishes first is not certain, because they come on
    // two connections, so the first cart page can still be without the comment.
    await expect(async () => {
        const again = await openFields(page, testInfo.project.name, CART);
        await expect(again.text).toHaveValue(TEXT, { timeout: 1_000 });
    }).toPass({ timeout: 90_000 });
    const again = await fieldsAreReady(page, testInfo.project.name);
    await expectValues(again, { ...EMPTY, text: TEXT });
    await picture(testInfo, 'came-back', again.panel);
    await expectClean(page, problems);
});

test('6 the fields go on working when the cart updates itself @M2MAP-887', async ({ page }, testInfo) => {
    const problems = await watch(page);
    const fields = await cartOf(page, testInfo);
    await typeAndSee(fields, 'Ring once.');

    // Hyvä puts the new cart into the page without loading the page again.
    await fields.panel.evaluate((element) => element.setAttribute('data-before-update', ''));
    await page.locator('input[data-role="cart-item-qty"]').fill('2');
    await page.getByRole('button', { name: 'Update Shopping Cart' }).click();
    await expect(page.locator('[data-before-update]')).toHaveCount(0);
    await expect(page.locator('input[data-role="cart-item-qty"]')).toHaveValue('2');

    const updated = await fieldsAreReady(page, testInfo.project.name);
    await expectValues(updated, { ...EMPTY, text: 'Ring once.' });
    await typeAndSee(updated, TEXT);
    await picture(testInfo, 'updated-cart', updated.panel);
    await page.reload();
    await expectValues(await fieldsAreReady(page, testInfo.project.name), { ...EMPTY, text: TEXT });
    await expectClean(page, problems);
});

test('7 a store with only the dropdown shows the messages too @M2MAP-887', async ({ page }, testInfo) => {
    configure({ 'text/enabled': '0' });
    try {
        const problems = await watch(page);
        const fields = await cartOf(page, testInfo, 'option');
        await expect(fields.text).toHaveCount(0);

        await keepSaved(page);
        const letGo = await hold(page, SAVE);
        await pick(fields, DOOR.label);
        await expect(fields.saving).toBeVisible();
        letGo();
        await pictureOfSaved(testInfo, 'only-the-dropdown', fields);

        await page.reload();
        const again = await fieldsAreReady(page, testInfo.project.name, 'option');
        await expect(again.option.locator('option:checked')).toHaveText(DOOR.label);
        await expectClean(page, problems);
    } finally {
        configure();
    }
});

test('8 a save that failed is sent again when the shopper leaves the field @M2MAP-887', async ({ page }, testInfo) => {
    const problems = await watch(page);
    const fields = await cartOf(page, testInfo);
    const refusal = { success: false, message: 'Not <b>now</b>.' };
    await page.route(SAVE, (route) => route.fulfill({ json: refusal }), { times: 1 });
    await write(fields, TEXT);
    // The store's own message, as text.
    const message = fields.panel.getByText(refusal.message, { exact: true });
    await expect(message).toBeVisible();
    await expect(fields.failed).toHaveCount(0);
    await page.waitForTimeout(5_000);
    await picture(testInfo, 'message-stays', fields.panel, message);

    await fields.text.blur();
    await expect(fields.saved).toBeVisible();
    await expect(message).toBeHidden();
    await page.reload();
    await expectValues(await fieldsAreReady(page, testInfo.project.name), { ...EMPTY, text: TEXT });
    await expectClean(page, problems);
});

test('9 a text typed while the cart updates itself is kept @M2MAP-887', async ({ page }, testInfo) => {
    const problems = await watch(page);
    const fields = await cartOf(page, testInfo);
    await typeAndSee(fields, 'Ring once.');

    // The store has made the new cart, and the browser gets it only after the shopper has typed something else.
    let letGo = () => {};
    const typed = new Promise((resolve) => (letGo = () => resolve(undefined)));
    let isMade = false;
    await page.route(/\/checkout\/cart\/updatePost/, async (route) => {
        const response = await route.fetch();
        isMade = true;
        await typed;
        await route.fulfill({ response });
    });
    await fields.panel.evaluate((element) => element.setAttribute('data-before-update', ''));
    await page.locator('input[data-role="cart-item-qty"]').fill('2');
    await page.getByRole('button', { name: 'Update Shopping Cart' }).click();
    await expect.poll(() => isMade).toBe(true);
    await typeAndSee(fields, TEXT);
    letGo();
    await expect(page.locator('[data-before-update]')).toHaveCount(0);

    const updated = await fieldsAreReady(page, testInfo.project.name);
    await expect(updated.text).toHaveValue(TEXT);
    await expect(updated.counter).toHaveText(`${120 - TEXT.length} characters remaining`);
    await expect(updated.saving).toBeHidden();
    await expect(updated.saved).toBeHidden();
    await keepSaved(page);
    await pick(updated, DOOR.label);
    await pictureOfSaved(testInfo, 'typed-during-update', updated);
    await page.reload();
    await expectValues(await fieldsAreReady(page, testInfo.project.name), { ...DOOR, text: TEXT });
    await expectClean(page, problems);
});

test('10 a comment with line breaks comes back whole at the limit @M2MAP-887', async ({ page }, testInfo) => {
    const problems = await watch(page);
    const fields = await cartOf(page, testInfo);
    const lines = '\nRing twice.\nThen wait.\n\n';
    const text = lines + 'x'.repeat(119 - lines.length) + '.';
    await write(fields, text);
    await expect(fields.counter).toHaveText('0 characters remaining');
    await expect(fields.saved).toBeVisible();

    await page.reload();
    const again = await fieldsAreReady(page, testInfo.project.name);
    await expectValues(again, { ...EMPTY, text });
    await expect(again.counter).toHaveText('0 characters remaining');
    await picture(testInfo, 'line-breaks', again.panel);
    await expectClean(page, problems);
});

test('11 a shopper who clicks a link right after typing finds the comment again @M2MAP-887', async ({
    page
}, testInfo) => {
    const problems = await watch(page);
    const fields = await cartOf(page, testInfo);
    await write(fields, TEXT);
    // The link to the contact page in Hyvä's footer.
    await page.locator('a[href$="/contact/"]').first().click();
    await page.waitForURL((url) => url.pathname === '/contact/');

    // As in test 5, the first cart page can still be without it.
    await expect(async () => {
        const again = await openFields(page, testInfo.project.name, CART);
        await expect(again.text).toHaveValue(TEXT, { timeout: 1_000 });
    }).toPass({ timeout: 90_000 });
    const again = await fieldsAreReady(page, testInfo.project.name);
    await expectValues(again, { ...EMPTY, text: TEXT });
    await picture(testInfo, 'after-a-link', again.panel);
    await expectClean(page, problems);
});

test('12 a newer comment from another tab is not written over @M2MAP-887', async ({ page, context }, testInfo) => {
    const theme = testInfo.project.name;
    const problems = await watch(page);
    const fields = await cartOf(page, testInfo);
    await typeAndSee(fields, 'Ring once.');

    const other = await context.newPage();
    const problemsOfOther = await watch(other);
    const newer = await openFields(other, theme, CART);
    await expect(newer.text).toHaveValue('Ring once.');
    await typeAndSee(newer, TEXT);

    // A new quantity in the other tab makes Hyvä load the cart of this one again.
    const sent = [];
    page.on('request', (request) => SAVE.test(request.url()) && sent.push(request.postData()));
    for (const panel of [fields.panel, newer.panel]) {
        await panel.evaluate((element) => element.setAttribute('data-before-update', ''));
    }
    await other.locator('input[data-role="cart-item-qty"]').fill('2');
    await other.getByRole('button', { name: 'Update Shopping Cart' }).click();
    for (const tab of [other, page]) {
        await expect(tab.locator('[data-before-update]')).toHaveCount(0);
        await expect(tab.locator('input[data-role="cart-item-qty"]')).toHaveValue('2');
        await expect((await fieldsAreReady(tab, theme)).text).toHaveValue(TEXT);
    }
    // Leaving the field sends whatever this page holds as not saved.
    await fields.text.focus();
    await fields.text.blur();
    await page.waitForTimeout(2_000);
    expect(sent, 'saves of the page with the older comment').toEqual([]);
    await picture(testInfo, 'other-tab', fields.panel);

    for (const tab of [page, other]) {
        await tab.reload();
        await expectValues(await fieldsAreReady(tab, theme), { ...EMPTY, text: TEXT });
    }
    await expectClean(page, problems);
    await expectClean(other, problemsOfOther);
});

test('13 what a shopper enters while the page is still loading is kept @M2MAP-887', async ({ page }, testInfo) => {
    const problems = await watch(page);
    await fillCart(page);
    const letGo = await hold(page, /\/js\/alpine3[^/]*\.js/);
    await page.goto(CART, { waitUntil: 'commit' });
    const early = await fieldsAreShown(page);
    await pick(early, DOOR.label);
    await early.text.click();
    await early.text.pressSequentially(TEXT);
    expect(await page.evaluate(() => 'Alpine' in window), 'Alpine has started').toBe(false);

    await keepSaved(page);
    letGo();
    const fields = await fieldsAreReady(page, testInfo.project.name);
    await expect(fields.option.locator('option:checked')).toHaveText(DOOR.label);
    await expect(fields.text).toHaveValue(TEXT);
    await expect(fields.counter).toHaveText(`${120 - TEXT.length} characters remaining`);
    await pictureOfSaved(testInfo, 'entered-early', fields);

    await page.reload();
    await expectValues(await fieldsAreReady(page, testInfo.project.name), { ...DOOR, text: TEXT });
    await expectClean(page, problems);
});

test('14 a shopper who is typing when the cart updates itself goes on at the same place @M2MAP-1216', async ({
    page
}, testInfo) => {
    const problems = await watch(page);
    const fields = await cartOf(page, testInfo);
    // The field that has the focus, and where the caret is in it.
    const place = () =>
        page.evaluate(() => {
            const field = /** @type {any} */ (document.activeElement);
            return { field: field?.getAttribute('name') ?? '', caret: field?.selectionStart ?? null };
        });

    // The store has made the new cart, and the browser gets it while the shopper is in the field.
    let letGo = () => {};
    const typed = new Promise((resolve) => (letGo = () => resolve(undefined)));
    let isMade = false;
    await page.route(/\/checkout\/cart\/updatePost/, async (route) => {
        const response = await route.fetch();
        isMade = true;
        await typed;
        await route.fulfill({ response });
    });
    const update = async (quantity) => {
        await fields.panel.evaluate((element) => element.setAttribute('data-before-update', ''));
        await page.locator('input[data-role="cart-item-qty"]').fill(quantity);
        await page.getByRole('button', { name: 'Update Shopping Cart' }).click();
    };
    await update('2');
    await expect.poll(() => isMade).toBe(true);
    await typeAndSee(fields, TEXT);
    for (let key = 0; key < ', please.'.length; key++) {
        await fields.text.press('ArrowLeft');
    }
    const caret = 'Ring twice'.length;
    expect(await place(), 'before the new cart').toEqual({ field: 'order_comment_text', caret });
    letGo();
    await expect(page.locator('[data-before-update]')).toHaveCount(0);

    const updated = await fieldsAreReady(page, testInfo.project.name);
    // Without the fix this is what fails, with the field "": the browser has put the focus on nothing. If it passes
    // without the fix (--break unfocused), Hyvä keeps the focus by itself.
    expect(await place(), 'the shopper is still in the text field').toEqual({ field: 'order_comment_text', caret });
    await expect(updated.text).toHaveValue(TEXT);
    await page.keyboard.type(' today');
    await expect(updated.text).toHaveValue('Ring twice today, please.');
    await expect(updated.saved).toBeVisible();
    await picture(testInfo, 'still-in-the-field', updated.panel);

    // Who has left the field is not taken back to it.
    await updated.text.blur();
    await update('3');
    await expect(page.locator('[data-before-update]')).toHaveCount(0);
    await fieldsAreReady(page, testInfo.project.name);
    expect((await place()).field, 'the shopper had left the text field').not.toBe('order_comment_text');
    await page.reload();
    await expectValues(await fieldsAreReady(page, testInfo.project.name), {
        ...EMPTY,
        text: 'Ring twice today, please.'
    });
    await expectClean(page, problems);
});

test('15 after the limit was lowered the shopper reads how much too long the comment is @M2MAP-1216', async ({
    page
}, testInfo) => {
    const problems = await watch(page);
    const fields = await cartOf(page, testInfo);
    await typeAndSee(fields, TEXT);
    try {
        const rows = {
            _1: { value: 'door', label: '' },
            _2: { value: '', label: '' },
            _3: { value: 'neighbour', label: 'Leave with a neighbour' }
        };
        configure({ 'text/char_limit': '10', 'dropdown/values': JSON.stringify(rows) });
        await page.reload();
        const again = await fieldsAreReady(page, testInfo.project.name);
        await expect(again.text).toHaveValue(TEXT);
        await expect(again.tooLong, 'the shopper is told how much too long it is').toHaveText(
            'Your comment is 9 character(s) too long. Please shorten it.'
        );
        await expect(again.counter).toBeHidden();
        await picture(testInfo, 'too-long', again.panel, again.tooLong);
        // An option without a label shows its value, and an empty row is no option.
        await expect(again.option.locator('option')).toHaveText([EMPTY.label, 'door', 'Leave with a neighbour']);

        await again.text.click();
        await again.text.press('End');
        for (let key = 0; key < ', please.'.length; key++) {
            await again.text.press('Backspace');
        }
        await expect(again.text).toHaveValue('Ring twice');
        await expect(again.tooLong).toBeHidden();
        await expect(again.counter).toHaveText('0 characters remaining');
        await expect(again.saved).toBeVisible();
        await expectClean(page, problems);
    } finally {
        configure();
    }
});

test('16 a save with an old form key gets the message of the store, not another page @M2MAP-1216', async ({
    page
}, testInfo) => {
    const problems = await watch(page);
    const fields = await cartOf(page, testInfo);
    await page.route(
        SAVE,
        (route) =>
            route.continue({ postData: String(route.request().postData()).replace(FORM_KEY, 'an0ther0form0key') }),
        { times: 1 }
    );
    const answered = page.waitForResponse(SAVE);
    await write(fields, TEXT);
    const answer = await answered;
    expect(answer.request().postData(), 'the key was changed').not.toContain(FORM_KEY);
    expect(answer.status(), 'the store answers the save itself').toBe(200);
    const { success, message } = await answer.json();
    expect(success).toBe(false);
    const shown = fields.panel.getByText(message, { exact: true });
    await expect(shown).toBeVisible();
    await expect(fields.failed).toHaveCount(0);
    await picture(testInfo, 'old-form-key', fields.panel, shown);

    // With the right key the same comment is saved.
    await fields.text.blur();
    await expect(fields.saved).toBeVisible();
    await expectClean(page, problems);
});
