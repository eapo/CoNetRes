<?php
declare(strict_types=1);

if (PHP_VERSION_ID < 80100) {
    http_response_code(500);
    echo 'CoNetRes needs PHP 8.1 or newer.';
    exit;
}

session_set_cookie_params([
    'lifetime' => 0,
    'path' => '/',
    'secure' => (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off'),
    'httponly' => true,
    'samesite' => 'Lax',
]);
session_start();

require __DIR__ . '/helpers.php';
require __DIR__ . '/db.php';

if (empty($_SESSION['csrf'])) {
    $_SESSION['csrf'] = bin2hex(random_bytes(16));
}

$ownerId = $_COOKIE['cnr_id'] ?? '';
if (!preg_match('/^[a-f0-9]{32}$/', $ownerId)) {
    $ownerId = bin2hex(random_bytes(16));
    setcookie('cnr_id', $ownerId, [
        'expires' => time() + 60 * 60 * 24 * 400,
        'path' => '/',
        'secure' => (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off'),
        'httponly' => false,
        'samesite' => 'Lax',
    ]);
    $_COOKIE['cnr_id'] = $ownerId;
}

try {
    $db = conetres_db();
} catch (Throwable $e) {
    http_response_code(500);
    echo 'CoNetRes could not open the SQLite store. Make the data folder writable.';
    exit;
}
