<?php

/**
 * Copyright (c) 2026 Blue Fairy Development LLC. MIT licence; see LICENSE.txt.
 *
 * What the walkthrough does in the throwaway store besides using it: `php store.php <rig.json> <command>`, with the
 * data of the command as JSON on standard input. The answer is one line of JSON, the last one.
 *
 *   prepare   general settings and a made-up product
 *   theme     give the store view "default" the theme of the walkthrough
 *   settings  save these settings, as path => value, for the whole store
 *   order     the order comment of the order with this number or id
 *
 * Only for a throwaway copy: the database must be named shot_*. Any failure ends with exit status 255.
 */

declare(strict_types=1);

use Composer\InstalledVersions;
use Magento\Catalog\Api\Data\ProductInterfaceFactory;
use Magento\Catalog\Api\ProductRepositoryInterface;
use Magento\Catalog\Model\Product;
use Magento\Framework\App\Bootstrap;
use Magento\Framework\App\DeploymentConfig;
use Magento\Framework\App\ProductMetadataInterface;
use Magento\Framework\App\ResourceConnection;
use Magento\Framework\App\State;
use Magento\Framework\Indexer\IndexerRegistry;
use Magento\Framework\ObjectManager\ConfigLoaderInterface;
use Magento\Store\Model\StoreManagerInterface;

/** The store view of the rig's installs each theme is copied from. Luma is what "default" has already. */
const VIEWS = ['hyva-strict' => 'hyva', 'hyva-permissive' => 'hyvans'];

const PRODUCT = ['sku' => 'walkthrough-mug', 'name' => 'Walkthrough mug'];

const INDEXERS = [
    'cataloginventory_stock',
    'catalog_category_product',
    'catalog_product_attribute',
    'catalog_product_price',
    'catalogsearch_fulltext',
];

$file    = (string) ($argv[1] ?? '');
$command = (string) ($argv[2] ?? '');
if (!is_file($file) || !in_array($command, ['prepare', 'theme', 'settings', 'order'], true)) {
    throw new RuntimeException('Usage: php store.php <rig.json> prepare|theme|settings|order');
}
$rig  = json_decode((string) file_get_contents($file), true, 16, JSON_THROW_ON_ERROR);
$text = trim((string) stream_get_contents(STDIN));
$data = $text === '' ? [] : json_decode($text, true, 16, JSON_THROW_ON_ERROR);

// phpcs:ignore Magento2.Security.IncludeFile -- test only: Magento's own bootstrap, in the throwaway store this run made
require $rig['root'] . '/app/bootstrap.php';
$objects = Bootstrap::create(BP, [])->getObjectManager();
$objects->get(State::class)->setAreaCode('adminhtml');
$objects->configure($objects->get(ConfigLoaderInterface::class)->load('adminhtml'));

$database = (string) $objects->get(DeploymentConfig::class)->get('db/connection/default/dbname');
if (!str_starts_with($database, 'shot_')) {
    throw new RuntimeException("REFUSED: the database {$database} is not that of a throwaway copy");
}
$resource   = $objects->get(ResourceConnection::class);
$connection = $resource->getConnection();
$table      = $resource->getTableName('core_config_data');
$stores     = $objects->get(StoreManagerInterface::class);

/** Every setting a store view of its own has, but not its addresses. */
$settingsOf = static function (string $code) use ($connection, $table, $stores): array {
    $settings = $connection->fetchPairs(
        $connection->select()->from($table, ['path', 'value'])
            ->where('scope = ?', 'stores')
            ->where('scope_id = ?', (int) $stores->getStore($code)->getId())
            ->where('path NOT LIKE ?', 'web/%url%')
    );
    if (!isset($settings['design/theme/theme_id'])) {
        throw new RuntimeException("The store view \"{$code}\" of this install has no theme of its own");
    }

    return $settings;
};
/** These settings and no other of the same paths, in any scope. */
$save = static function (array $settings) use ($connection, $table): void {
    $connection->delete($table, ['path IN (?)' => array_keys($settings)]);
    foreach ($settings as $path => $value) {
        $connection->insert($table, ['scope' => 'default', 'scope_id' => 0, 'path' => $path, 'value' => $value]);
    }
};
$views = array_map($settingsOf, VIEWS);
$paths = array_keys(array_merge(...array_values($views)));
$ofThe = ['scope = ?' => 'stores', 'scope_id = ?' => (int) $stores->getStore('default')->getId(), 'path IN (?)' => $paths];

if ($command === 'prepare') {
    $save([
        // The addresses a shopper sees have no index.php in them.
        'web/seo/use_rewrites'           => '1',
        'checkout/cart/redirect_to_cart' => '0',
        'contact/contact/enabled'        => '1',
        'system/smtp/disable'            => '1',
        // What a guest needs to place an order. With two ways to pay, none is chosen beforehand.
        'checkout/options/guest_checkout'           => '1',
        'checkout/options/onepage_checkout_enabled' => '1',
        'sales/minimum_order/active'                => '0',
        'carriers/flatrate/active'                  => '1',
        'carriers/flatrate/type'                    => 'I',
        'carriers/flatrate/price'                   => '5',
        'payment/checkmo/active'                    => '1',
        'payment/banktransfer/active'               => '1',
        // The checkout is Luma's in every theme, and its Knockout needs eval. That one page gets it.
        'csp/policies/storefront_checkout_index_index/scripts/eval' => '1',
    ]);
    $product = $objects->get(ProductInterfaceFactory::class)->create();
    $product->setSku(PRODUCT['sku'])
        ->setName(PRODUCT['name'])
        ->setTypeId('simple')
        ->setAttributeSetId((int) $objects->get(Product::class)->getDefaultAttributeSetId())
        ->setPrice(10)
        ->setWeight(1)
        ->setStatus(1)
        ->setVisibility(4)
        ->setUrlKey(PRODUCT['sku'])
        ->setWebsiteIds([(int) $stores->getStore('default')->getWebsiteId()])
        ->setCustomAttribute('tax_class_id', 0)
        ->setStockData(['use_config_manage_stock' => 1, 'qty' => 100000, 'is_in_stock' => 1]);
    $product = $objects->get(ProductRepositoryInterface::class)->save($product);
    $id      = (int) $product->getId();
    // The installs index by schedule, which is their cron's work, and a throwaway store has no cron. Magento sells
    // nothing that is not in these. The stock comes first: the price index asks for it.
    foreach (INDEXERS as $indexer) {
        $objects->get(IndexerRegistry::class)->get($indexer)->reindexRow($id);
    }
    $indexes = ['cataloginventory_stock_status' => 'product_id', 'catalog_product_index_price' => 'entity_id'];
    foreach ($indexes as $index => $key) {
        $rows = $connection->select()
            ->from($resource->getTableName($index), ['count' => 'COUNT(*)'])
            ->where($key . ' = ?', $id);
        if ((int) $connection->fetchOne($rows) === 0) {
            throw new RuntimeException("The made-up product is not in {$index}, so no shopper can buy it");
        }
    }

    $select = $connection->select()->from($table, ['path', 'value']);
    foreach ($ofThe as $condition => $value) {
        $select->where($condition, $value);
    }
    $metadata = $objects->get(ProductMetadataInterface::class);
    $answer   = [
        'product' => ['id' => $id] + PRODUCT,
        'luma'    => $connection->fetchPairs($select),
        'version' => $metadata->getVersion(),
        'edition' => $metadata->getEdition(),
        'with'    => array_map(
            static fn (string $package): string => $package . ' ' . InstalledVersions::getPrettyVersion($package),
            [
                'bluefairy/module-order-comments',
                'hyva-themes/magento2-theme-module',
                'hyva-themes/magento2-default-theme',
                'hyva-themes/magento2-default-theme-csp',
            ]
        ),
    ];
} elseif ($command === 'order') {
    $answer = $connection->fetchRow(
        $connection->select()
            ->from(
                $resource->getTableName('sales_order'),
                ['option' => 'bfd_order_comment_dropdown', 'text' => 'bfd_order_comment_text']
            )
            ->where(
                isset($data['id']) ? 'entity_id = ?' : 'increment_id = ?',
                (string) ($data['id'] ?? $data['number'])
            )
            ->where('store_id = ?', (int) $stores->getStore('default')->getId())
    ) ?: throw new RuntimeException('There is no such order: ' . $text);
} elseif ($command === 'settings') {
    $save($data);
    $answer = ['settings' => count($data)];
} else {
    $settings = ['luma' => $rig['luma'] ?? []] + $views;
    if (!isset($settings[$data['theme']])) {
        throw new RuntimeException("Unknown theme {$data['theme']}");
    }
    $connection->delete($table, $ofThe);
    foreach ($settings[$data['theme']] as $path => $value) {
        $connection->insert($table, [
            'scope'    => 'stores',
            'scope_id' => $ofThe['scope_id = ?'],
            'path'     => $path,
            'value'    => $value,
        ]);
    }
    $answer = ['theme' => $data['theme'], 'settings' => count($settings[$data['theme']])];
}

fwrite(STDOUT, "\n" . json_encode($answer, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES) . "\n");
