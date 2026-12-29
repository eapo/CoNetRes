<?php
declare(strict_types=1);

require dirname(__DIR__) . '/app/bootstrap.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    send_json(['error' => 'POST required'], 405);
}

$raw = file_get_contents('php://input') ?: '';
if (strlen($raw) > 500000) {
    send_json(['error' => 'Payload too large'], 413);
}

$input = json_decode($raw, true);
if (!is_array($input) || ($input['protocol'] ?? '') !== protocol_name() || !isset($input['resources']) || !is_array($input['resources'])) {
    send_json(['error' => 'Invalid exchange'], 400);
}

$result = merge_remote_resources($db, $input['resources']);
send_json([
    'protocol' => protocol_name(),
    'runtime' => 'php',
    'node_id' => node_id($db),
    'accepted' => $result['accepted'],
    'kept' => $result['kept'],
    'resources' => export_resources($db),
]);
