<?php

/**
 * Copyright (c) 2026 Blue Fairy Development LLC. MIT licence; see LICENSE.txt.
 */

declare(strict_types=1);

namespace BlueFairy\OrderCommentsHyva\Test\Unit\Template;

use BlueFairy\OrderComments\Model\Config\ConfigProvider;
use BlueFairy\OrderComments\Model\Quote\CurrentComment;
use DOMXPath;
use Magento\Quote\Api\Data\PaymentInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use ReflectionClass;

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
        // Hyvä draws a red outline round an emptied "required" field. The cart page may be left with one.
        $mark = $template === 'cart' ? '@aria-required="true"' : '@required';
        foreach (['isDropdownRequired' => [1, 0], 'isTextRequired' => [0, 1]] as $on => $counts) {
            $page = $this->page($this->render($template, [$on => true]));
            self::assertSame($counts, [
                $page->query("//select[{$mark}]")->length,
                $page->query("//textarea[{$mark}]")->length,
            ], $on);
            self::assertSame($template === 'cart' ? 0 : 1, $page->query('//*[@required]')->length, $on);
        }
    }

    /**
     * An asterisk for the eye, on the required field only. A screen reader announces the attribute instead.
     *
     * @dataProvider bothTemplates
     * @param string $template
     */
    #[DataProvider('bothTemplates')]
    public function testTheRequiredFieldHasAnAsterisk(string $template): void
    {
        $prefix = $template === 'cart' ? 'cart_' : '';
        $mark = static fn (string $field): string => '//label[@for="' . $prefix . 'order_comment_' . $field . '"]'
            . '/span[@aria-hidden="true"][text()="*"]';
        foreach (['isDropdownRequired' => ['dropdown', 'text'], 'isTextRequired' => ['text', 'dropdown']] as $on => $of) {
            $page = $this->page($this->render($template, [$on => true]));
            self::assertSame(1, $page->query($mark($of[0]))->length, $on);
            self::assertSame(0, $page->query($mark($of[1]))->length, $on);
        }
    }

    /**
     * @dataProvider bothTemplates
     * @param string $template
     */
    #[DataProvider('bothTemplates')]
    public function testTheTextIsDescribedByItsCounter(string $template): void
    {
        $describing = static function (DOMXPath $page, string $field): array {
            $ids = (string) $page->evaluate("string(//{$field}/@aria-describedby)");
            $texts = [];
            foreach ($ids === '' ? [] : explode(' ', $ids) as $id) {
                self::assertSame(1, $page->query('//*[@id="' . $id . '"]')->length, $id);
                $texts[] = (string) $page->evaluate('string(//*[@id="' . $id . '"])');
            }

            return $texts;
        };
        $page = $this->page($this->render($template));
        self::assertStringContainsString('characters remaining', $describing($page, 'textarea')[0]);
        $limit = $page->query('//textarea/following-sibling::span[@aria-live="polite"][@x-text="limitMessage"]');
        self::assertSame(1, $limit->length, 'the limit is announced');
        self::assertStringStartsWith(
            'You have reached the limit of ',
            $page->evaluate('string(//*[@x-data]/@data-limit-reached)')
        );

        // On the cart page a message about the save belongs to both fields.
        $free = $this->page($this->render($template, ['getCharLimit' => 0]));
        self::assertSame(0, $free->query('//*[@x-text="limitMessage"]')->length);
        foreach (['select', 'textarea'] as $field) {
            $texts = $describing($free, $field);
            self::assertCount($template === 'cart' ? 1 : 0, $texts, 'there is no counter to point to');
            self::assertCount(count($texts), preg_grep('/Could not save/', $texts));
        }
    }

    /**
     * As the length of a text in the browser: a line break is one, also when the cart holds it as two, and an emoji two.
     *
     * @dataProvider bothTemplates
     * @param string $template
     */
    #[DataProvider('bothTemplates')]
    public function testTheCounterCountsAsTheBrowserDoes(string $template): void
    {
        foreach (["Ring\ntwice" => '30', "Ring\r\ntwice" => '30', "Ring \u{1F381}" => '33', 'Brücke' => '34'] as $text => $left) {
            $page = $this->page($this->render($template, ['getCharLimit' => 40], ['', $text]));
            self::assertSame($left, $page->evaluate('string(//*[@x-text="remainingChars"])'), $text);
        }
    }

    /**
     * The store cuts what is over the limit, so the shopper reads how much that is, and not that nothing is left. The
     * limit was lowered after the comment was stored. The store counts an emoji as one.
     *
     * @dataProvider bothTemplates
     * @param string $template
     */
    #[DataProvider('bothTemplates')]
    public function testATextOverTheLimitSaysHowMuchTooLongItIs(string $template): void
    {
        $cases = [
            ['Ring twice.', 'Your comment is 1 character(s) too long. Please shorten it.', '0 characters remaining'],
            ["Ring\r\ntwice \u{1F381}", 'Your comment is 2 character(s) too long. Please shorten it.', '0 characters remaining'],
            ['Ring twice', '', '0 characters remaining'],
            // Ten for the store and eleven for the browser: nothing is cut, and nothing more can be typed.
            ["Ring here\u{1F381}", '', '0 characters remaining'],
            ['Ring', '', '6 characters remaining'],
        ];
        foreach ($cases as [$text, $tooLong, $left]) {
            $page = $this->page($this->render($template, ['getCharLimit' => 10], ['', $text]));
            $counter = '//*[@id=substring-before(concat(//textarea/@aria-describedby, " "), " ")]/span';
            $read = [];
            foreach ($page->query($counter) as $message) {
                $read[$message->hasAttribute('hidden') ? 'hidden' : 'shown'] =
                    trim((string) preg_replace('/\s+/', ' ', $message->textContent));
            }
            self::assertSame(
                $tooLong === '' ? ['shown' => $left, 'hidden' => ''] : ['hidden' => $left, 'shown' => $tooLong],
                $read,
                $text
            );
            self::assertNotSame('', $this->textIn($page), 'the comment is still there to be shortened');
        }
        self::assertSame(
            'Your comment is %1 character(s) too long. Please shorten it.',
            $page->evaluate('string(//*[@x-data]/@data-too-long)')
        );
    }

    /**
     * @dataProvider bothTemplates
     * @param string $template
     */
    #[DataProvider('bothTemplates')]
    public function testAnOptionWithoutALabelShowsItsValueAndABlankOneIsLeftOut(string $template): void
    {
        $rows = [
            ['value' => 'door', 'label' => ' '],
            ['value' => '', 'label' => ''],
            ['value' => '', 'label' => 'Ask me'],
            ['value' => 'neighbour'],
            ['value' => 'gate', 'label' => 'At the gate'],
        ];
        $page = $this->page($this->render($template, ['getDropdownValues' => $rows]));
        $options = [];
        foreach ($page->query('//select/option') as $option) {
            $options[] = [$option->getAttribute('value'), $option->textContent];
        }
        self::assertSame(
            [
                ['', 'Please select...'], ['door', 'door'], ['', 'Ask me'], ['neighbour', 'neighbour'],
                ['gate', 'At the gate'],
            ],
            $options
        );
        self::assertSame(0, $page->query('//option[@selected]')->length, 'nothing is stored, so nothing is chosen');

        // With only blank rows there is nothing to choose from, and the field is not there.
        $blank = $this->page($this->render($template, ['getDropdownValues' => [['value' => '', 'label' => ' ']]]));
        self::assertSame(0, $blank->query('//select')->length);
        self::assertSame(1, $blank->query('//textarea')->length);
    }

    /**
     * Choosing a row without a value stores nothing, so with only such rows nobody could fill the field in.
     *
     * @dataProvider bothTemplates
     * @param string $template
     */
    #[DataProvider('bothTemplates')]
    public function testADropdownWithoutAnOptionToStoreIsNotRequired(string $template): void
    {
        foreach (['' => 0, 'ask' => 1] as $value => $expected) {
            $page = $this->page($this->render($template, [
                'isDropdownRequired' => true,
                'getDropdownValues' => [['value' => $value, 'label' => 'Ask me']],
            ]));
            self::assertSame(1, $page->query('//select')->length);
            $mark = $template === 'cart' ? '@aria-required="true"' : '@required';
            self::assertSame($expected, $page->query("//select[{$mark}]")->length);
        }
    }

    /**
     * The label says what the field is for. A text in the field is gone with the first key, and is hard to read.
     *
     * @dataProvider bothTemplates
     * @param string $template
     */
    #[DataProvider('bothTemplates')]
    public function testTheTextHasNoPlaceholder(string $template): void
    {
        $page = $this->page($this->render($template));
        self::assertSame(1, $page->query('//textarea')->length);
        self::assertSame(0, $page->query('//textarea[@placeholder]')->length);
    }

    /** Text of at least 4.5:1 on the white panel. text-gray-400 has 2.5:1 and text-green-600 3.3:1. */
    public function testTheSmallTextOfTheCartIsDarkEnough(): void
    {
        $page = $this->page($this->render('cart'));
        $colours = [];
        foreach ($page->query('//span[contains(@class, "text-xs")][not(@aria-hidden)]') as $text) {
            preg_match('/\btext-[a-z]+-\d+\b/', $text->getAttribute('class'), $colour);
            $colours[] = $colour[0] ?? '';
        }
        self::assertSame(
            [
                'text-gray-600', 'text-red-600',
                'text-gray-600', 'text-gray-700', 'text-red-600', 'text-red-600', 'text-red-600',
            ],
            $colours
        );
    }

    /**
     * The five messages belong to the panel. A store with one field shows them too.
     */
    public function testEitherFieldAloneHasTheStatusMessages(): void
    {
        foreach (['isTextEnabled' => 'select', 'isDropdownEnabled' => 'textarea'] as $off => $field) {
            $page = $this->page($this->render('cart', [$off => false]));
            self::assertSame(1, $page->query('//select | //textarea')->length);
            self::assertSame(1, $page->query('//' . $field)->length);
            $messages = [];
            foreach ($page->query('//*[@aria-live="polite"]/span[@x-show]') as $message) {
                $messages[$message->getAttribute('x-show')] = $message->textContent;
            }
            self::assertSame(
                [
                    'saving' => 'Saving...',
                    'saved' => 'Saved',
                    'cut' => 'Saved, but part of your comment could not be kept. Please check it.',
                    'restored' => 'The field shows what is saved in your cart. '
                        . 'If you just entered something else, please enter it again.',
                    'error' => 'Could not save. Please try again.',
                ],
                $messages,
                "the store has only the {$field}"
            );
            self::assertSame(
                'Could not save. Please try again.',
                $page->evaluate('string(//*[@x-data]/@data-save-error)')
            );
            // Something that is always there keeps the height of the line, or each message moves the cart.
            $space = $page->query('//*[@aria-live="polite"]/span[not(@x-show)]');
            self::assertSame(1, $space->length);
            self::assertSame("\u{A0}", $space->item(0)->textContent);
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
            'the layout passes no view_model' => null,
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

    /** CONTROL: the stand-ins of these tests have no method that the real class does not have. */
    public function testTheStandInsRefuseAMethodTheRealClassLacks(): void
    {
        $settings = $this->block(['getColour' => 'red'], ['', ''])->getData('view_model');
        self::assertTrue($settings->isEnabled());
        try {
            $settings->getColour();
            self::fail('CONTROL: the settings answered a method ConfigProvider does not have');
        } catch (\LogicException $exception) {
            self::assertStringContainsString('ConfigProvider::getColour()', $exception->getMessage());
        }

        $this->expectException(\LogicException::class);
        self::demand(CurrentComment::class, 'getColour');
    }

    /** The script compares each field with these, and sends only one that differs. */
    public function testTheCheckoutPanelCarriesTheStoredValues(): void
    {
        $page = $this->page($this->render('checkout', ['isTextEnabled' => false], ['door', 'Ring "twice"']));
        self::assertSame('door', $page->evaluate('string(//*[@x-data]/@data-stored-dropdown)'));
        self::assertSame('Ring "twice"', $page->evaluate('string(//*[@x-data]/@data-stored-text)'));
    }

    /** Magento refuses a payment with an attribute that the installed base module does not declare. */
    public function testTheCheckoutPanelSaysWhetherTheBaseModuleKnowsTheAttribute(): void
    {
        $base = dirname((string) (new ReflectionClass(ConfigProvider::class))->getFileName(), 3);
        $declared = [];
        $extensions = simplexml_load_file($base . '/etc/extension_attributes.xml');
        self::assertNotFalse($extensions);
        foreach ($extensions->extension_attributes as $extended) {
            if ((string) $extended['for'] === PaymentInterface::class) {
                foreach ($extended->attribute as $attribute) {
                    $declared[] = (string) $attribute['code'];
                }
            }
        }
        self::assertContains('order_comment_text', $declared, 'the declaration of the base module was not read');
        self::assertSame(
            in_array('order_comment_offered', $declared, true) ? '1' : '',
            $this->page($this->render('checkout'))->evaluate('string(//*[@x-data]/@data-knows-offered)'),
            'the code Magento generated has to be that of the installed base module: run setup:di:compile'
        );
    }

    public function testTheCartPanelNamesTheAddressItSavesTo(): void
    {
        self::assertSame(
            'https://store.invalid/bluefairy_ordercomments/cart/saveComment/',
            $this->page($this->render('cart'))->evaluate('string(//*[@x-data]/@data-save-url)')
        );
    }

    /**
     * @dataProvider bothTemplates
     * @param string $template
     */
    #[DataProvider('bothTemplates')]
    public function testThePanelHasTheMarkOfTheCart(string $template): void
    {
        $marks = $this->page($this->render($template))->query('//div[@x-data]/@data-cart-mark');

        self::assertCount(1, $marks);
        self::assertSame('mark-of-the-cart', $marks->item(0)->nodeValue);
    }
}
