<?php

/**
 * Copyright (c) 2026 Blue Fairy Development LLC. MIT licence; see LICENSE.txt.
 */

declare(strict_types=1);

namespace BlueFairy\OrderCommentsHyva\Test\Unit\Template;

use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * The fields, their labels and limits are in the page's HTML and do not wait for a script.
 */
class TheFieldsAreOrdinaryMarkupTest extends TestCase
{
    use RendersTheTemplates;

    /**
     * @dataProvider bothTemplates
     * @param string $template
     */
    #[DataProvider('bothTemplates')]
    public function testBothFieldsAreThereWithTheirLabelsAndOptions(string $template): void
    {
        $page = $this->page($this->render($template));
        $prefix = $template === 'cart' ? 'cart_' : '';

        foreach (['dropdown' => 'Delivery preference', 'text' => 'Order instructions'] as $field => $label) {
            $id = $prefix . 'order_comment_' . $field;
            self::assertSame(
                $label,
                trim((string) $page->evaluate('string(//label[@for="' . $id . '"])')),
                "the label of {$id}"
            );
            self::assertSame(
                'order_comment_' . $field,
                $page->evaluate('string(//*[@id="' . $id . '"]/@name)')
            );
        }

        $options = [];
        foreach ($page->query('//select/option') as $option) {
            $options[$option->getAttribute('value')] = $option->textContent;
        }
        self::assertSame(
            ['' => 'Please select...', 'door' => 'Leave at the door', 'neighbour' => 'Leave with a neighbour'],
            $options
        );
    }

    /**
     * @dataProvider bothTemplates
     * @param string $template
     */
    #[DataProvider('bothTemplates')]
    public function testTheLimitAndTheCounterFollowTheSetting(string $template): void
    {
        $limited = $this->page($this->render($template, ['getCharLimit' => 40], ['', 'Ring twice.']));
        self::assertSame('40', $limited->evaluate('string(//textarea/@maxlength)'));
        self::assertSame('29', $limited->evaluate('string(//*[@x-text="remainingChars"])'));
        self::assertStringContainsString('characters remaining', $limited->evaluate('string(//body/div)'));

        $free = $this->page($this->render($template, ['getCharLimit' => 0], ['', 'Ring twice.']));
        self::assertSame(1, $free->query('//textarea')->length);
        self::assertSame(0, $free->query('//textarea[@maxlength]')->length);
        self::assertStringNotContainsString('characters remaining', $free->evaluate('string(//body/div)'));
    }

    /**
     * @dataProvider bothTemplates
     * @param string $template
     */
    #[DataProvider('bothTemplates')]
    public function testOnlyARequiredFieldIsMarkedRequired(string $template): void
    {
        $required = $this->page($this->render($template, ['isDropdownRequired' => true]));
        self::assertSame(1, $required->query('//select[@required]')->length);
        self::assertSame(0, $required->query('//textarea[@required]')->length);

        $required = $this->page($this->render($template, ['isTextRequired' => true]));
        self::assertSame(0, $required->query('//select[@required]')->length);
        self::assertSame(1, $required->query('//textarea[@required]')->length);
    }

    /**
     * The three messages belong to the panel. A store with one field shows them too.
     */
    public function testEitherFieldAloneHasTheStatusMessages(): void
    {
        foreach (['isTextEnabled' => 'select', 'isDropdownEnabled' => 'textarea'] as $off => $field) {
            $page = $this->page($this->render('cart', [$off => false]));
            self::assertSame(1, $page->query('//select | //textarea')->length);
            self::assertSame(1, $page->query('//' . $field)->length);
            $messages = [];
            foreach ($page->query('//*[@aria-live="polite"]/span') as $message) {
                $messages[$message->getAttribute('x-show')] = $message->textContent;
            }
            self::assertSame(
                ['saving' => 'Saving...', 'saved' => 'Saved', 'error' => 'Could not save. Please try again.'],
                $messages,
                "the store has only the {$field}"
            );
        }
    }

    /**
     * @dataProvider bothTemplates
     * @param string $template
     */
    #[DataProvider('bothTemplates')]
    public function testNothingIsRenderedWhenThereIsNothingToFillIn(string $template): void
    {
        self::assertStringContainsString('<script>', $this->render($template), 'CONTROL: the panel renders when it should');

        $empty = [
            'the feature is off' => ['isEnabled' => false],
            'both fields are off' => ['isDropdownEnabled' => false, 'isTextEnabled' => false],
            'a dropdown without options, alone' => ['getDropdownValues' => [], 'isTextEnabled' => false],
        ];
        if ($template === 'cart') {
            $empty['not shown on the cart'] = ['isShowOnCart' => false];
        }
        foreach ($empty as $case => $settings) {
            self::assertSame('', trim($this->render($template, $settings)), $case);
        }
    }

    /**
     * @dataProvider bothTemplates
     * @param string $template
     */
    #[DataProvider('bothTemplates')]
    public function testTheScriptIsRegisteredWithHyva(string $template): void
    {
        $html = $this->render($template);
        self::assertSame(1, substr_count($html, '<script'));
        self::assertSame(1, $this->registeredScripts);
    }

    /** With a field switched off, the payment still carries what the cart holds for it. */
    public function testTheCheckoutPanelCarriesTheStoredValues(): void
    {
        $page = $this->page($this->render('checkout', ['isTextEnabled' => false], ['door', 'Ring "twice"']));
        self::assertSame('door', $page->evaluate('string(//*[@x-data]/@data-stored-dropdown)'));
        self::assertSame('Ring "twice"', $page->evaluate('string(//*[@x-data]/@data-stored-text)'));
    }

    public function testTheCartPanelNamesTheAddressItSavesTo(): void
    {
        self::assertSame(
            'https://store.invalid/bluefairy_ordercomments/cart/saveComment/',
            $this->page($this->render('cart'))->evaluate('string(//*[@x-data]/@data-save-url)')
        );
    }
}
