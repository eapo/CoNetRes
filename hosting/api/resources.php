<?php
declare(strict_types=1);

require dirname(__DIR__) . '/app/bootstrap.php';

send_json([
    'protocol' => protocol_name(),
    'runtime' => 'php',
    'node_id' => node_id($db),
    'exported_at' => now_iso(),
    'resources' => export_resources($db),
]);
