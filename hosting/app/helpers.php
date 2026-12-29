<?php
declare(strict_types=1);

function h(?string $value): string
{
    return htmlspecialchars((string) $value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function csrf_token(): string
{
    return (string) ($_SESSION['csrf'] ?? '');
}

function csrf_ok(?string $token): bool
{
    return is_string($token) && hash_equals(csrf_token(), $token);
}

function now_iso(): string
{
    return gmdate('c');
}

function new_id(): string
{
    return bin2hex(random_bytes(16));
}

function categories(): array
{
    return ['Supplies', 'Care', 'Shelter', 'Transport', 'Skills', 'Information', 'Support', 'Infrastructure'];
}

function json_input(): array
{
    $raw = file_get_contents('php://input');
    $data = json_decode($raw ?: '[]', true);
    return is_array($data) ? $data : [];
}

function send_json(array $payload, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE);
    exit;
}

function redirect(string $query): void
{
    header('Location: index.php?' . $query);
    exit;
}

function protocol_name(): string
{
    return 'conetres-node-v1';
}

function public_resource(array $row): array
{
    return [
        'id' => (string) $row['id'],
        'kind' => $row['kind'] === 'needed' ? 'needed' : 'available',
        'title' => (string) $row['title'],
        'category' => (string) $row['category'],
        'location' => (string) $row['location'],
        'detail' => (string) $row['detail'],
        'owner_id' => (string) $row['owner_id'],
        'origin_node' => (string) ($row['origin_node'] ?? ''),
        'created_at' => (string) $row['created_at'],
        'updated_at' => (string) $row['updated_at'],
    ];
}

function clean_remote_resource(array $row): ?array
{
    $id = trim((string) ($row['id'] ?? ''));
    $title = trim((string) ($row['title'] ?? ''));
    $category = trim((string) ($row['category'] ?? ''));
    $location = trim((string) ($row['location'] ?? ''));
    $detail = trim((string) ($row['detail'] ?? ''));
    if ($id === '' || $title === '' || $category === '' || $location === '' || $detail === '') {
        return null;
    }
    if (strlen($id) > 80 || strlen($title) > 160 || strlen($detail) > 2000) {
        return null;
    }
    return [
        'id' => $id,
        'kind' => (($row['kind'] ?? '') === 'needed') ? 'needed' : 'available',
        'title' => $title,
        'category' => $category,
        'location' => $location,
        'detail' => $detail,
        'owner_id' => trim((string) ($row['owner_id'] ?? 'remote')) ?: 'remote',
        'origin_node' => trim((string) ($row['origin_node'] ?? 'remote')) ?: 'remote',
        'created_at' => trim((string) ($row['created_at'] ?? now_iso())) ?: now_iso(),
        'updated_at' => trim((string) ($row['updated_at'] ?? now_iso())) ?: now_iso(),
    ];
}

function merge_remote_resources(PDO $db, array $resources): array
{
    $accepted = 0;
    $kept = 0;
    $count = 0;
    foreach ($resources as $row) {
        if (!is_array($row) || $count >= 200) {
            continue;
        }
        $clean = clean_remote_resource($row);
        if (!$clean) {
            continue;
        }
        $count += 1;
        $existing = get_resource($db, $clean['id']);
        if ($existing && $existing['updated_at'] >= $clean['updated_at']) {
            $kept += 1;
            continue;
        }
        $db->prepare(
            'INSERT INTO resources (id, kind, title, category, location, detail, owner_id, origin_node, created_at, updated_at)
             VALUES (:id, :kind, :title, :category, :location, :detail, :owner_id, :origin_node, :created_at, :updated_at)
             ON CONFLICT(id) DO UPDATE SET
                kind = excluded.kind,
                title = excluded.title,
                category = excluded.category,
                location = excluded.location,
                detail = excluded.detail,
                owner_id = excluded.owner_id,
                origin_node = excluded.origin_node,
                updated_at = excluded.updated_at
             WHERE resources.updated_at < excluded.updated_at'
        )->execute([
            ':id' => $clean['id'],
            ':kind' => $clean['kind'],
            ':title' => $clean['title'],
            ':category' => $clean['category'],
            ':location' => $clean['location'],
            ':detail' => $clean['detail'],
            ':owner_id' => $clean['owner_id'],
            ':origin_node' => $clean['origin_node'],
            ':created_at' => $existing['created_at'] ?? $clean['created_at'],
            ':updated_at' => $clean['updated_at'],
        ]);
        $accepted += 1;
    }
    return ['accepted' => $accepted, 'kept' => $kept];
}

function export_resources(PDO $db): array
{
    $rows = $db->query('SELECT * FROM resources ORDER BY updated_at DESC')->fetchAll();
    return array_map('public_resource', $rows);
}

function peer_base_url(string $url): ?string
{
    $url = trim($url);
    $parts = parse_url($url);
    if (!$parts || !in_array($parts['scheme'] ?? '', ['http', 'https'], true) || empty($parts['host'])) {
        return null;
    }
    return rtrim($url, '/');
}

function http_json(string $url, string $method = 'GET', ?array $payload = null): ?array
{
    $header = "Accept: application/json\r\n";
    $content = '';
    if ($payload !== null) {
        $header .= "Content-Type: application/json\r\n";
        $content = json_encode($payload, JSON_UNESCAPED_UNICODE);
    }
    $context = stream_context_create([
        'http' => [
            'method' => $method,
            'header' => $header,
            'content' => $content,
            'timeout' => 8,
            'ignore_errors' => true,
        ],
    ]);
    $raw = @file_get_contents($url, false, $context);
    if ($raw === false) {
        return null;
    }
    $data = json_decode($raw, true);
    return is_array($data) ? $data : null;
}

function fetch_peer_resources(string $base): ?array
{
    foreach (['/api/resources.php', '/api/resources'] as $path) {
        $data = http_json($base . $path);
        if ($data && ($data['protocol'] ?? '') === protocol_name() && isset($data['resources']) && is_array($data['resources'])) {
            return $data;
        }
    }
    return null;
}

function push_peer_resources(string $base, string $nodeId, array $resources): ?array
{
    $payload = [
        'protocol' => protocol_name(),
        'node_id' => $nodeId,
        'resources' => $resources,
    ];
    foreach (['/api/exchange.php', '/api/exchange'] as $path) {
        $data = http_json($base . $path, 'POST', $payload);
        if ($data && ($data['protocol'] ?? '') === protocol_name()) {
            return $data;
        }
    }
    return null;
}

function load_peers(): array
{
    $path = dirname(__DIR__) . '/data/peers.json';
    if (!is_file($path)) {
        return [];
    }
    $data = json_decode((string) file_get_contents($path), true);
    return is_array($data) ? array_values(array_filter($data, 'is_string')) : [];
}

function save_peers(array $peers): void
{
    file_put_contents(
        dirname(__DIR__) . '/data/peers.json',
        json_encode(array_values(array_unique($peers)), JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES)
    );
}
