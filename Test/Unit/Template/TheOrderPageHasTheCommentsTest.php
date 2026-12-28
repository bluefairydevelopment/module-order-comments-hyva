<?php

/**
 * Copyright (c) 2026 Blue Fairy Development LLC. MIT licence; see LICENSE.txt.
 */

declare(strict_types=1);

namespace BlueFairy\OrderCommentsHyva\Test\Unit\Template;

use BlueFairy\OrderComments\Model\Config\ConfigProvider;
use PHPUnit\Framework\TestCase;
use ReflectionClass;
use SimpleXMLElement;

/**
 * What the customer reads on an order's page in a Hyvä theme, and where.
 */
class TheOrderPageHasTheCommentsTest extends TestCase
{
    use RendersTheTemplates;

    /** @return array<string, string> what is under each label */
    private function readIn(string $html): array
    {
        $read = [];
        $page = $this->page($html);
        foreach ($page->query('//dl/dt') as $label) {
            $read[$label->textContent] = $page->evaluate('string(following-sibling::dd[1])', $label);
        }

        return $read;
    }

    public function testBothValuesAreThereUnderTheirLabels(): void
    {
        $html = $this->renderOrder(['door', 'Ring twice.', 'Leave at the door']);
        self::assertSame(
            ['Delivery preference' => 'Leave at the door', 'Order instructions' => 'Ring twice.'],
            $this->readIn($html)
        );
        self::assertSame('Order Comments', $this->page($html)->evaluate('string(//h2)'));
    }

    public function testAFieldWithoutAValueIsLeftOutAndSoIsAnEmptySection(): void
    {
        self::assertSame(['Order instructions' => 'Ring.'], $this->readIn($this->renderOrder([null, 'Ring.'])));
        self::assertSame(['Delivery preference' => 'door'], $this->readIn($this->renderOrder(['door', null])));
        self::assertSame('', trim($this->renderOrder([null, null])));
        self::assertSame(
            '',
            trim($this->runTemplate(self::pathOf('order'), $this->blockWith(['view_model' => null]))),
            'a layout without the view model'
        );
    }

    public function testEachLineIsOnItsOwnLine(): void
    {
        foreach (["Ring twice.\nThen wait.\n\nThanks", "Ring twice.\r\nThen wait.\r\n\r\nThanks"] as $typed) {
            $page = $this->page($this->renderOrder([null, $typed]));
            self::assertSame(3, $page->query('//dd/br')->length);
            self::assertSame('Ring twice.', $page->evaluate('string(//dd/text()[1])'));
            self::assertSame('Then wait.', $page->evaluate('string(//dd/text()[2])'));
            self::assertSame('Thanks', $page->evaluate('string(//dd/text()[3])'));
        }
    }

    /** What was typed is read as it was typed, also "&amp;", and is never markup. */
    public function testEveryValueStaysText(): void
    {
        $typed = '<script>alert(1)</script> &amp; & "please"';
        $html = $this->renderOrder([$typed, $typed], [$typed . '1', $typed . '2']);
        self::assertStringNotContainsString('<script', $html);
        $page = $this->page($html);
        self::assertSame($typed, $page->evaluate('string(//dd[1])'));
        self::assertSame($typed, $page->evaluate('string(//dd[2])'));
        self::assertSame(2, $page->query('//dt')->length);
        self::assertSame(0, $page->query('//dl//*[not(self::dt or self::dd)]')->length);
    }

    private function layout(string $file): SimpleXMLElement
    {
        $xml = simplexml_load_file($file);
        self::assertNotFalse($xml, $file);

        return $xml;
    }

    /** The block of the base module gets this package's template, above the order information, on Hyvä only. */
    public function testTheLayoutChangesTheBlockOfTheBaseModule(): void
    {
        $name = 'bluefairy.order.comment.frontend';
        $base = dirname((string) (new ReflectionClass(ConfigProvider::class))->getFileName(), 3);
        $declared = $this->layout($base . '/view/frontend/layout/sales_order_view.xml')
            ->xpath('//block[@name="' . $name . '"]//argument[@name="view_model"]');
        self::assertCount(1, $declared, 'the base module has no such block any more, and the layout below changes nothing');

        $folder = dirname(__DIR__, 3) . '/view/frontend/layout/';
        $layout = $this->layout($folder . 'hyva_sales_order_view.xml');
        $changed = $layout->xpath('//referenceBlock[@name="' . $name . '"]');
        self::assertCount(1, $changed);
        self::assertSame('BlueFairy_OrderCommentsHyva::order/view/comment.phtml', (string) $changed[0]['template']);
        self::assertFileExists(self::pathOf('order'));
        $moved = $layout->xpath('//move[@element="' . $name . '"]');
        self::assertCount(1, $moved);
        self::assertSame('order_top_items', (string) $moved[0]['destination']);

        // The page to print is asked for by its own handle.
        $print = $this->layout($folder . 'hyva_sales_order_print.xml')->xpath('/page/update');
        self::assertSame('hyva_sales_order_view', (string) ($print[0]['handle'] ?? ''));

        // A handle without the prefix would change the page of a Luma theme too.
        foreach ((array) glob($folder . '*.xml') as $file) {
            self::assertStringStartsWith('hyva_', basename((string) $file));
        }
    }

    /** Hyvä prints that container before the order information. */
    public function testHyvaHasThatPlaceAboveTheOrderInformation(): void
    {
        $theme = getenv('MAGENTO_ROOT') . '/vendor/hyva-themes/magento2-default-theme/Magento_Sales/';
        self::assertFileExists($theme . 'layout/sales_order_view.xml', 'this test needs the default theme of Hyvä');
        self::assertCount(
            1,
            $this->layout($theme . 'layout/sales_order_view.xml')
                ->xpath('//block[@name="sales.order.view"]/container[@name="order_top_items"]')
        );
        $template = (string) file_get_contents($theme . 'templates/order/view.phtml');
        $place = strpos($template, "getChildHtml('order_top_items')");
        $information = strpos($template, "getChildHtml('sales.order.info')");
        self::assertIsInt($place);
        self::assertIsInt($information);
        self::assertLessThan($information, $place);
    }
}
