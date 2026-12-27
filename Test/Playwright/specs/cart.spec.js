// @ts-check
const { test, expect } = require('@playwright/test');
const { info, CACHED_PAGE, configure, useTheme } = require('../lib/store');
const {
    CART,
    SAVE,
    watch,
    expectClean,
    fillCart,
    openFields,
    fieldsAreReady,
    expectValues,
    typeAndSee,
    holdSaves,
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

    const letGo = await holdSaves(page);
    await fields.option.selectOption({ label: DOOR.label });
    await expect(fields.saving).toBeVisible();
    await expect(fields.saved).toBeHidden();
    await picture(testInfo, 'saving', fields.panel);
    letGo();
    await expect(fields.saved).toBeVisible();
    await expect(fields.saving).toBeHidden();

    await typeAndSee(fields, TEXT);
    await picture(testInfo, 'saved', fields.panel);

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
    await fields.option.selectOption({ label: DOOR.label });
    await expect(fields.saved).toBeVisible();
    await typeAndSee(fields, TEXT);
    await page.reload();
    const filled = await fieldsAreReady(page, testInfo.project.name);
    await expectValues(filled, { ...DOOR, text: TEXT });

    await filled.text.fill('');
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
    await fields.text.fill('Ring once.');
    await expect(fields.failed).toBeVisible();
    await expect(fields.saving).toBeHidden();
    await expect(fields.saved).toBeHidden();
    await picture(testInfo, 'refused', fields.panel);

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
    await fields.text.fill('Ring once.');
    await expect(fields.failed).toBeVisible();
    await expect(fields.saving).toBeHidden();
    await picture(testInfo, 'server-error', fields.panel);
    await expectClean(page, problems, [/^answer: 500 .*saveComment/, /^console: .*status of 500/]);
});

test('5 a shopper who leaves right after typing finds the comment again @M2MAP-887', async ({ page }, testInfo) => {
    const problems = await watch(page);
    const fields = await cartOf(page, testInfo);
    await fields.text.fill(TEXT);
    await page.goto(CACHED_PAGE);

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

        const letGo = await holdSaves(page);
        await fields.option.selectOption({ label: DOOR.label });
        await expect(fields.saving).toBeVisible();
        letGo();
        await expect(fields.saved).toBeVisible();
        await picture(testInfo, 'only-the-dropdown', fields.panel);

        await page.reload();
        const again = await fieldsAreReady(page, testInfo.project.name, 'option');
        await expect(again.option.locator('option:checked')).toHaveText(DOOR.label);
        await expectClean(page, problems);
    } finally {
        configure();
    }
});
