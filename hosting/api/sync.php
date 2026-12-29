<?php
declare(strict_types=1);

require dirname(__DIR__) . '/app/bootstrap.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    send_json(['error' => 'POST required'], 405);
}

$input = json_input();
if (!csrf_ok($input['csrf'] ?? null)) {
    send_json(['error' => 'Invalid token'], 400);
}

$mutations = $input['mutations'] ?? [];
if (!is_array($mutations)) {
    send_json(['error' => 'Invalid mutations'], 400);
}

$accepted = [];
foreach ($mutations as $mutation) {
    if (!is_array($mutation)) {
        continue;
    }
    $type = (string) ($mutation['type'] ?? '');
    $stamp = (string) ($mutation['updated_at'] ?? now_iso());

    if ($type === 'resource') {
        $id = (string) ($mutation['id'] ?? '');
        $kind = (($mutation['kind'] ?? '') === 'needed') ? 'needed' : 'available';
        $title = trim((string) ($mutation['title'] ?? ''));
        $category = trim((string) ($mutation['category'] ?? ''));
        $location = trim((string) ($mutation['location'] ?? ''));
        $detail = trim((string) ($mutation['detail'] ?? ''));
        if ($id === '' || $title === '' || $category === '' || $location === '' || $detail === '') {
            continue;
        }
        $existing = get_resource($db, $id);
        if ($existing && $existing['owner_id'] !== $ownerId) {
            continue;
        }
        if ($existing && $existing['updated_at'] > $stamp) {
            $accepted[] = ['type' => 'resource', 'id' => $id, 'status' => 'server-kept'];
            continue;
        }
        save_resource($db, [
            ':id' => $id,
            ':kind' => $kind,
            ':title' => $title,
            ':category' => $category,
            ':location' => $location,
            ':detail' => $detail,
            ':owner_id' => $ownerId,
            ':origin_node' => node_id($db),
            ':created_at' => $existing['created_at'] ?? $stamp,
            ':updated_at' => $stamp,
        ]);
        $accepted[] = ['type' => 'resource', 'id' => $id, 'status' => 'saved'];
    }

    if ($type === 'contact') {
        $id = (string) ($mutation['id'] ?? '');
        $resourceId = (string) ($mutation['resource_id'] ?? '');
        $resource = get_resource($db, $resourceId);
        if ($id === '' || !$resource) {
            continue;
        }
        $stmt = $db->prepare('SELECT * FROM contacts WHERE id = :id');
        $stmt->execute([':id' => $id]);
        $existing = $stmt->fetch();
        if ($existing && $existing['from_id'] !== $ownerId) {
            continue;
        }
        if (!$existing) {
            $db->prepare(
                'INSERT INTO contacts (id, resource_id, from_id, status, created_at, updated_at)
                 VALUES (:id, :resource_id, :from_id, :status, :created_at, :updated_at)'
            )->execute([
                ':id' => $id,
                ':resource_id' => $resourceId,
                ':from_id' => $ownerId,
                ':status' => 'pending',
                ':created_at' => $stamp,
                ':updated_at' => $stamp,
            ]);
        }
        $accepted[] = ['type' => 'contact', 'id' => $id, 'status' => 'saved'];
    }

    if ($type === 'profile') {
        $current = ensure_profile($db, $ownerId);
        if ($current['updated_at'] > $stamp) {
            $accepted[] = ['type' => 'profile', 'id' => $ownerId, 'status' => 'server-kept'];
            continue;
        }
        $db->prepare(
            'UPDATE profiles SET name = :name, skills = :skills, location = :location, status = :status, updated_at = :updated_at
             WHERE owner_id = :owner_id'
        )->execute([
            ':name' => trim((string) ($mutation['name'] ?? '')) ?: 'Anonymous neighbor',
            ':skills' => trim((string) ($mutation['skills'] ?? '')),
            ':location' => trim((string) ($mutation['location'] ?? '')),
            ':status' => trim((string) ($mutation['status'] ?? '')) ?: 'Preparing at home',
            ':updated_at' => $stamp,
            ':owner_id' => $ownerId,
        ]);
        $accepted[] = ['type' => 'profile', 'id' => $ownerId, 'status' => 'saved'];
    }
}

$resources = $db->query('SELECT * FROM resources ORDER BY updated_at DESC')->fetchAll();
$profile = ensure_profile($db, $ownerId);
send_json([
    'ok' => true,
    'accepted' => $accepted,
    'server_time' => now_iso(),
    'profile' => $profile,
    'resources' => $resources,
]);
