<?php

/**
 * Copyright (c) 2026 Blue Fairy Development LLC. MIT licence; see LICENSE.txt.
 */

declare(strict_types=1);

namespace BlueFairy\OrderCommentsHyva\Test\Unit\Template;

use BlueFairy\OrderComments\Model\Config\ConfigProvider;
use BlueFairy\OrderComments\Model\Quote\CurrentComment;
use BlueFairy\OrderComments\ViewModel\Frontend\OrderComment;
use BlueFairy\OrderCommentsHyva\ViewModel\CartMark;
use BlueFairy\OrderCommentsHyva\ViewModel\CommentFields;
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

    /** @return array<string, array{string}> the templates with the fields */
    public static function bothTemplates(): array
    {
        return ['cart' => ['cart'], 'checkout' => ['checkout']];
    }

    private static function pathOf(string $template): string
    {
        return dirname(__DIR__, 3) . '/view/frontend/templates/'
            . ($template === 'order' ? 'order/view/comment.phtml' : $template . '/order-comment.phtml');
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
        return $this->runTemplate($path ?? self::pathOf($template), $this->block($settings, $stored));
    }

    /**
     * The section of the customer's order page.
     *
     * @param array{0: string|null, 1: string|null, 2?: string|null} $stored option, text and label of the option
     * @param array{string, string} $labels of the two fields
     * @param string|null $path another file to run in place of the template
     */
    private function renderOrder(
        array $stored,
        array $labels = ['Delivery preference', 'Order instructions'],
        ?string $path = null
    ): string {
        $values = [
            'hasAnyValue' => $stored[0] !== null || $stored[1] !== null,
            'getDropdownValue' => $stored[0],
            'getDropdownLabel' => $labels[0],
            'getDropdownOptionLabel' => $stored[2] ?? $stored[0],
            'getTextValue' => $stored[1],
            'getTextLabel' => $labels[1],
        ];

        return $this->runTemplate($path ?? self::pathOf('order'), $this->blockWith([
            'view_model' => $this->answering(OrderComment::class, $values),
        ]));
    }

    private function runTemplate(string $path, object $block): string
    {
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
            $this->includeTemplate($path, $block, new Escaper(), $this->viewModels($csp));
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
        // phpcs:ignore Magento2.Security.IncludeFile -- test only: runs one of this package's templates; the path is built here, not from input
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
                return match ($class) {
                    HyvaCsp::class => $this->csp,
                    // The real one: what it makes of the settings is on the page.
                    CommentFields::class => new CommentFields(),
                    CartMark::class => new class {
                        public function get(): string
                        {
                            return 'mark-of-the-cart';
                        }
                    },
                    default => throw new LogicException('the template asked for ' . $class),
                };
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

        return $this->blockWith(['view_model' => $config, 'comment_values' => $values]);
    }

    /** @param array<string, object|null> $data */
    private function blockWith(array $data): object
    {
        return new class ($data) {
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

        return $this->answering(ConfigProvider::class, $settings);
    }

    /**
     * A stand-in for $class that gives these answers, and refuses a method the installed class does not have.
     *
     * @param class-string $class
     * @param array<string, mixed> $answers
     */
    private function answering(string $class, array $answers): object
    {
        return new class ($class, $answers) {
            /** @param array<string, mixed> $answers */
            public function __construct(private readonly string $class, private readonly array $answers)
            {
            }

            /** @param mixed[] $arguments */
            public function __call(string $name, array $arguments): mixed
            {
                if (!method_exists($this->class, $name) || !array_key_exists($name, $this->answers)) {
                    $asked = substr((string) strrchr($this->class, '\\'), 1);
                    throw new LogicException('the template asked for ' . $asked . '::' . $name . '()');
                }

                return $this->answers[$name];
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
