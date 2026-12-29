<?php
declare(strict_types=1);

require dirname(__DIR__) . '/app/bootstrap.php';

$profile = ensure_profile($db, $ownerId);
$resources = $db->query('SELECT * FROM resources ORDER BY updated_at DESC')->fetchAll();
$contacts = $db->prepare(
    'SELECT contacts.*, resources.title, resources.owner_id
     FROM contacts JOIN resources ON resources.id = contacts.resource_id
     WHERE contacts.from_id = :id OR resources.owner_id = :id
     ORDER BY contacts.updated_at DESC'
);
$contacts->execute([':id' => $ownerId]);

send_json([
    'csrf' => csrf_token(),
    'owner_id' => $ownerId,
    'server_time' => now_iso(),
    'profile' => $profile,
    'resources' => $resources,
    'contacts' => $contacts->fetchAll(),
]);
