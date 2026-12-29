<?php
declare(strict_types=1);

function conetres_db(): PDO
{
    $dir = dirname(__DIR__) . '/data';
    if (!is_dir($dir) && !mkdir($dir, 0775, true) && !is_dir($dir)) {
        throw new RuntimeException('data directory missing');
    }
    if (!is_writable($dir)) {
        throw new RuntimeException('data directory not writable');
    }

    $pdo = new PDO('sqlite:' . $dir . '/conetres.sqlite', null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    $pdo->exec('PRAGMA foreign_keys = ON');
    $pdo->exec('PRAGMA journal_mode = WAL');

    $pdo->exec(
        'CREATE TABLE IF NOT EXISTS resources (
            id TEXT PRIMARY KEY,
            kind TEXT NOT NULL,
            title TEXT NOT NULL,
            category TEXT NOT NULL,
            location TEXT NOT NULL,
            detail TEXT NOT NULL,
            owner_id TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )'
    );
    $pdo->exec(
        'CREATE TABLE IF NOT EXISTS contacts (
            id TEXT PRIMARY KEY,
            resource_id TEXT NOT NULL,
            from_id TEXT NOT NULL,
            status TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )'
    );
    $pdo->exec(
        'CREATE TABLE IF NOT EXISTS profiles (
            owner_id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            skills TEXT NOT NULL,
            location TEXT NOT NULL,
            status TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )'
    );
    $pdo->exec(
        'CREATE TABLE IF NOT EXISTS meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        )'
    );

    $columns = $pdo->query('PRAGMA table_info(resources)')->fetchAll();
    $names = array_column($columns, 'name');
    if (!in_array('origin_node', $names, true)) {
        $pdo->exec("ALTER TABLE resources ADD COLUMN origin_node TEXT NOT NULL DEFAULT ''");
    }

    $seeded = $pdo->query("SELECT value FROM meta WHERE key = 'seeded'")->fetchColumn();
    if ($seeded !== '1') {
        $seed = json_decode((string) file_get_contents(dirname(__DIR__) . '/content/seed.json'), true);
        $stamp = now_iso();
        $insert = $pdo->prepare(
            'INSERT OR IGNORE INTO resources
            (id, kind, title, category, location, detail, owner_id, created_at, updated_at)
            VALUES (:id, :kind, :title, :category, :location, :detail, :owner_id, :created_at, :updated_at)'
        );
        foreach ($seed as $row) {
            $insert->execute([
                ':id' => $row['id'],
                ':kind' => $row['kind'],
                ':title' => $row['title'],
                ':category' => $row['category'],
                ':location' => $row['location'],
                ':detail' => $row['detail'],
                ':owner_id' => $row['owner_id'],
                ':created_at' => $stamp,
                ':updated_at' => $stamp,
            ]);
        }
        $pdo->prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('seeded', '1')")->execute();
    }

    $nodeId = $pdo->query("SELECT value FROM meta WHERE key = 'node_id'")->fetchColumn();
    if (!$nodeId) {
        $nodeId = 'php-' . bin2hex(random_bytes(8));
        $pdo->prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('node_id', :value)")->execute([':value' => $nodeId]);
    }
    $pdo->prepare("UPDATE resources SET origin_node = :node WHERE origin_node = ''")->execute([':node' => $nodeId]);

    return $pdo;
}

function node_id(PDO $db): string
{
    return (string) $db->query("SELECT value FROM meta WHERE key = 'node_id'")->fetchColumn();
}

function ensure_profile(PDO $db, string $ownerId): array
{
    $stmt = $db->prepare('SELECT * FROM profiles WHERE owner_id = :id');
    $stmt->execute([':id' => $ownerId]);
    $row = $stmt->fetch();
    if ($row) {
        return $row;
    }
    $profile = [
        'owner_id' => $ownerId,
        'name' => 'Anonymous neighbor',
        'skills' => '',
        'location' => '',
        'status' => 'Preparing at home',
        'updated_at' => now_iso(),
    ];
    $db->prepare(
        'INSERT INTO profiles (owner_id, name, skills, location, status, updated_at)
         VALUES (:owner_id, :name, :skills, :location, :status, :updated_at)'
    )->execute([
        ':owner_id' => $profile['owner_id'],
        ':name' => $profile['name'],
        ':skills' => $profile['skills'],
        ':location' => $profile['location'],
        ':status' => $profile['status'],
        ':updated_at' => $profile['updated_at'],
    ]);
    return $profile;
}

function list_resources(PDO $db, string $kind, string $category, string $query): array
{
    $sql = 'SELECT * FROM resources WHERE kind = :kind';
    $params = [':kind' => $kind];
    if ($category !== '' && $category !== 'all') {
        $sql .= ' AND category = :category';
        $params[':category'] = $category;
    }
    if ($query !== '') {
        $sql .= ' AND (title LIKE :q OR detail LIKE :q OR location LIKE :q OR category LIKE :q)';
        $params[':q'] = '%' . $query . '%';
    }
    $sql .= ' ORDER BY updated_at DESC, title ASC';
    $stmt = $db->prepare($sql);
    $stmt->execute($params);
    return $stmt->fetchAll();
}

function get_resource(PDO $db, string $id): ?array
{
    $stmt = $db->prepare('SELECT * FROM resources WHERE id = :id');
    $stmt->execute([':id' => $id]);
    $row = $stmt->fetch();
    return $row ?: null;
}

function save_resource(PDO $db, array $row): void
{
    $db->prepare(
        'INSERT INTO resources (id, kind, title, category, location, detail, owner_id, origin_node, created_at, updated_at)
         VALUES (:id, :kind, :title, :category, :location, :detail, :owner_id, :origin_node, :created_at, :updated_at)
         ON CONFLICT(id) DO UPDATE SET
            kind = excluded.kind,
            title = excluded.title,
            category = excluded.category,
            location = excluded.location,
            detail = excluded.detail,
            origin_node = excluded.origin_node,
            updated_at = excluded.updated_at
         WHERE resources.owner_id = excluded.owner_id
           AND resources.updated_at <= excluded.updated_at'
    )->execute($row);
}

function matching_resources(PDO $db, array $resource): array
{
    $want = $resource['kind'] === 'available' ? 'needed' : 'available';
    $stmt = $db->prepare(
        'SELECT * FROM resources
         WHERE kind = :kind AND id != :id
           AND (category = :category OR title LIKE :title)
         ORDER BY updated_at DESC
         LIMIT 5'
    );
    $stmt->execute([
        ':kind' => $want,
        ':id' => $resource['id'],
        ':category' => $resource['category'],
        ':title' => '%' . $resource['title'] . '%',
    ]);
    return $stmt->fetchAll();
}
