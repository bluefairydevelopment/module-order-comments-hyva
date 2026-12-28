<?php

/**
 * Copyright (c) 2026 Blue Fairy Development LLC. MIT licence; see LICENSE.txt.
 */

declare(strict_types=1);

namespace BlueFairy\OrderCommentsHyva\Test\Unit\Template;

use BlueFairy\OrderComments\Model\Config\ConfigProvider;
use BlueFairy\OrderComments\Model\Quote\CurrentComment;
use DOMDocument;
use DOMXPath;
use Hyva\Theme\ViewModel\HyvaCsp;
use LogicException;
use Magento\Framework\App\ObjectManager;
use Magento\Framework\Escaper;
use Magento\Framework\ObjectManagerInterface;
use Magento\Framework\Translate\InlineInterface;
use Magento\Framework\ZendEscaper;
use ReflectionProperty;

/**
 * Runs a shipped template with stand-ins for its block, its settings and Hyvä's view models, and
 * Magento's own escaper. What comes back is the page as it is before any script has run.
 */
trait RendersTheTemplates
{
    /** @var int how often the last rendered template called registerInlineScript() */
    private int $registeredScripts = 0;

    /** @return array<string, array{string}> */
    public static function bothTemplates(): array
    {
        return ['cart' => ['cart'], 'checkout' => ['checkout']];
    }

    private static function pathOf(string $template): string
    {
        return dirname(__DIR__, 3) . '/view/frontend/templates/' . $template . '/order-comment.phtml';
    }

    /**
     * @param string $template cart or checkout
     * @param array<string, mixed>|null $settings overrides of a store with both fields switched on; null is a layout
     *     without view_model
     * @param array{string, string}|null $stored dropdown and text of the cart; null is a layout without comment_values
     * @param string|null $path another file to run in place of the template
     */
    private function render(
        string $template,
        ?array $settings = [],
        ?array $stored = ['', ''],
        ?string $path = null
    ): string {
        $path ??= self::pathOf($template);
        self::assertFileExists($path, 'the template moved - this test is measuring nothing');

        $instance = new ReflectionProperty(ObjectManager::class, '_instance');
        $before = $instance->getValue();
        $inline = $this->createStub(InlineInterface::class);
        $inline->method('isAllowed')->willReturn(false);
        $objects = $this->createStub(ObjectManagerInterface::class);
        $objects->method('get')->willReturnCallback(
            static fn (string $type): object => match ($type) {
                InlineInterface::class => $inline,
                ZendEscaper::class => new ZendEscaper(),
            }
        );
        $instance->setValue(null, $objects);

        $csp = $this->hyvaCsp();
        ob_start();
        try {
            $this->includeTemplate($path, $this->block($settings, $stored), new Escaper(), $this->viewModels($csp));
        } finally {
            $html = (string) ob_get_clean();
            $instance->setValue(null, $before);
        }
        $this->registeredScripts = $csp->registered;

        return $html;
    }

    /**
     * The variables of a Hyvä template. They are used by the included file.
     *
     * @SuppressWarnings(PHPMD.UnusedFormalParameter)
     */
    private function includeTemplate(string $path, object $block, Escaper $escaper, object $viewModels): void
    {
        // phpcs:ignore Magento2.Security.IncludeFile -- test only: runs one of this package's two templates; the path is built here, not from input
        include $path;
    }

    /** A stand-in has only what the installed class has, or a test passes on a page that fails. */
    private static function demand(string $class, string $method): void
    {
        if (!method_exists($class, $method)) {
            throw new LogicException("{$class}::{$method}() does not exist");
        }
    }

    private function hyvaCsp(): object
    {
        self::demand(HyvaCsp::class, 'registerInlineScript');

        return new class {
            /** @var int */
            public int $registered = 0;

            public function registerInlineScript(): void
            {
                $this->registered++;
            }
        };
    }

    private function viewModels(object $csp): object
    {
        return new class ($csp) {
            public function __construct(private readonly object $csp)
            {
            }

            public function require(string $class): object
            {
                if ($class !== HyvaCsp::class) {
                    throw new LogicException('the template asked for ' . $class);
                }

                return $this->csp;
            }
        };
    }

    /**
     * @param array<string, mixed>|null $settings
     * @param array{string, string}|null $stored
     */
    private function block(?array $settings, ?array $stored): object
    {
        $config = $settings === null ? null : $this->settings($settings);
        self::demand(CurrentComment::class, 'getDropdown');
        self::demand(CurrentComment::class, 'getText');
        $values = $stored === null ? null : new class (...$stored) {
            public function __construct(private readonly string $dropdown, private readonly string $text)
            {
            }

            public function getDropdown(): string
            {
                return $this->dropdown;
            }

            public function getText(): string
            {
                return $this->text;
            }
        };

        return new class (['view_model' => $config, 'comment_values' => $values]) {
            /** @param array<string, object|null> $data */
            public function __construct(private readonly array $data)
            {
            }

            public function getData(string $key): ?object
            {
                return $this->data[$key];
            }

            public function getUrl(string $route): string
            {
                return 'https://store.invalid/' . $route . '/';
            }
        };
    }

    /** @param array<string, mixed> $settings */
    private function settings(array $settings): object
    {
        $settings += [
            'isEnabled' => true,
            'isShowOnCart' => true,
            'isDropdownEnabled' => true,
            'isDropdownRequired' => false,
            'getDropdownLabel' => 'Delivery preference',
            'getDropdownPlaceholder' => 'Please select...',
            'getDropdownValues' => [
                ['value' => 'door', 'label' => 'Leave at the door'],
                ['value' => 'neighbour', 'label' => 'Leave with a neighbour'],
            ],
            'isTextEnabled' => true,
            'isTextRequired' => false,
            'getTextLabel' => 'Order instructions',
            'getCharLimit' => 120,
        ];

        return new class ($settings) {
            /** @param array<string, mixed> $settings */
            public function __construct(private readonly array $settings)
            {
            }

            /** @param mixed[] $arguments */
            public function __call(string $name, array $arguments): mixed
            {
                if (!method_exists(ConfigProvider::class, $name) || !array_key_exists($name, $this->settings)) {
                    throw new LogicException('the template asked for ConfigProvider::' . $name . '()');
                }

                return $this->settings[$name];
            }
        };
    }

    private function page(string $html): DOMXPath
    {
        $document = new DOMDocument();
        $before = libxml_use_internal_errors(true);
        $document->loadHTML('<?xml encoding="utf-8"?><body>' . $html . '</body>');
        libxml_clear_errors();
        libxml_use_internal_errors($before);

        return new DOMXPath($document);
    }

    /** The text a shopper finds in the text field, or null when there is no such field. */
    private function textIn(DOMXPath $page): ?string
    {
        $text = $page->query('//textarea[@name="order_comment_text"]')->item(0)?->textContent;

        // A browser drops one line break after the opening tag. This parser keeps it.
        return $text === null ? null : (string) preg_replace('/^\n/', '', $text);
    }

    /** @return string[] the values of the options that are selected in the page's HTML */
    private function selectedIn(DOMXPath $page): array
    {
        $values = [];
        foreach ($page->query('//select[@name="order_comment_dropdown"]/option[@selected]') as $option) {
            $values[] = $option->getAttribute('value');
        }

        return $values;
    }
}
