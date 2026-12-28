<?php

/**
 * Copyright (c) 2026 Blue Fairy Development LLC. MIT licence; see LICENSE.txt.
 */

declare(strict_types=1);

namespace BlueFairy\OrderCommentsHyva\Test\Unit\Template;

use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * The fields must be rendered with what the quote holds, never empty.
 *
 * WHAT IT IS GUARDING. A field that always rendered empty, however much the quote held, would
 * DELETE a comment entered on the cart page the moment the payment step opens, because an empty
 * field means "the shopper cleared this".
 *
 * The templates are run here, so this reads the page as the browser gets it, before any script.
 */
class AlpineStateSeedingTest extends TestCase
{
    use RendersTheTemplates;

    /**
     * @return array<string, array{0: string}>
     */
    public static function templateProvider(): array
    {
        return [
            'cart' => [__DIR__ . '/../../../view/frontend/templates/cart/order-comment.phtml'],
            'checkout' => [__DIR__ . '/../../../view/frontend/templates/checkout/order-comment.phtml'],
        ];
    }

    /**
     * @dataProvider templateProvider
     * @param string $template
     */
    #[DataProvider('templateProvider')]
    public function testTheTemplateTakesTheQuoteValuesNullSafely(string $template): void
    {
        self::assertFileExists($template, 'the template moved - this test is measuring nothing');
        $source = (string) file_get_contents($template);

        self::assertStringContainsString(
            "\$commentValues = \$block->getData('comment_values');",
            $source,
            'the template must take the current quote values as a layout argument'
        );
        // Null-safe, so a third-party layout override that omits the argument degrades to an
        // unseeded field instead of fatalling the page.
        self::assertStringContainsString('$commentValues?->getDropdown() ?? \'\'', $source);
        self::assertStringContainsString('$commentValues?->getText() ?? \'\'', $source);
    }

    /**
     * @dataProvider bothTemplates
     * @param string $template
     */
    #[DataProvider('bothTemplates')]
    public function testTheFieldsShowWhatTheQuoteHolds(string $template): void
    {
        $page = $this->page($this->render($template, [], ['neighbour', "Ring twice.\nThen wait \u{1F381}"]));

        self::assertSame(
            ['neighbour'],
            $this->selectedIn($page),
            'the stored option is not the selected one - saving the page erases the shopper\'s choice'
        );
        self::assertSame(
            "Ring twice.\nThen wait \u{1F381}",
            $this->textIn($page),
            'the text field does not show the stored comment - saving the page erases it'
        );
    }

    /**
     * What was typed comes back as it was typed, and stays text.
     *
     * @dataProvider bothTemplates
     * @param string $template
     */
    #[DataProvider('bothTemplates')]
    public function testAStoredCommentComesBackCharacterForCharacter(string $template): void
    {
        $typed = 'Write &amp; not & on the card, "please" </textarea><script>alert(1)</script>';
        $html = $this->render($template, [], ['', $typed]);

        self::assertSame($typed, $this->textIn($this->page($html)));
        self::assertStringNotContainsString('alert(1)', $html, 'the stored comment reached the page unescaped');
    }

    /**
     * A browser drops one line break after the opening tag, and it must not be the shopper's.
     *
     * @dataProvider bothTemplates
     * @param string $template
     */
    #[DataProvider('bothTemplates')]
    public function testALineBreakAtTheStartIsKept(string $template): void
    {
        foreach (["\nRing twice.", "\n\nRing twice."] as $typed) {
            self::assertSame($typed, $this->textIn($this->page($this->render($template, [], ['', $typed]))));
        }
    }

    /**
     * CONTROL: with nothing stored, and with a layout that passes no comment_values, nothing is shown.
     *
     * @dataProvider bothTemplates
     * @param string $template
     */
    #[DataProvider('bothTemplates')]
    public function testAnEmptyQuoteRendersEmptyFields(string $template): void
    {
        foreach ([['', ''], null] as $stored) {
            $page = $this->page($this->render($template, [], $stored));
            self::assertSame([], $this->selectedIn($page));
            self::assertSame('', $this->textIn($page));
        }
    }

    /**
     * The layout has to pass the argument the template reads, or the template fatals.
     *
     * @return array<string, array{0: string}>
     */
    public static function layoutProvider(): array
    {
        return [
            'cart' => [__DIR__ . '/../../../view/frontend/layout/hyva_checkout_cart_index.xml'],
            'checkout' => [__DIR__ . '/../../../view/frontend/layout/hyva_checkout_index_index.xml'],
        ];
    }

    /**
     * @dataProvider layoutProvider
     * @param string $layout
     */
    #[DataProvider('layoutProvider')]
    public function testTheLayoutSuppliesTheCommentValuesArgument(string $layout): void
    {
        self::assertFileExists($layout, 'the layout moved - this test is measuring nothing');
        $source = (string) file_get_contents($layout);

        self::assertStringContainsString('name="comment_values"', $source);
        self::assertStringContainsString(
            'BlueFairy\OrderComments\Model\Quote\CurrentComment',
            $source,
            'the argument must resolve to the class the template calls getDropdown()/getText() on'
        );
    }

    /**
     * The panel holds one shopper's comment, so no page with it may go into the full page cache.
     *
     * @dataProvider layoutProvider
     * @param string $layout
     */
    #[DataProvider('layoutProvider')]
    public function testTheBlockIsNotCacheable(string $layout): void
    {
        $blocks = simplexml_load_file($layout)->xpath('//block[starts-with(@name, "bluefairy.ordercomments.")]');

        self::assertCount(1, $blocks);
        self::assertSame('false', (string) $blocks[0]['cacheable']);
    }
}
