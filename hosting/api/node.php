<?php
declare(strict_types=1);

require dirname(__DIR__) . '/app/bootstrap.php';

send_json([
    'protocol' => protocol_name(),
    'runtime' => 'php',
    'node_id' => node_id($db),
    'name' => 'CoNetRes',
    'resources_url' => 'api/resources.php',
    'exchange_url' => 'api/exchange.php',
]);
