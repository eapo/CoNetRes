<?php
declare(strict_types=1);

require __DIR__ . '/app/bootstrap.php';

$page = (string) ($_GET['p'] ?? 'home');
$profile = ensure_profile($db, $ownerId);

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    if (!csrf_ok($_POST['csrf'] ?? null)) {
        http_response_code(400);
        echo 'The form token expired. Reload and try again.';
        exit;
    }

    $action = (string) ($_POST['action'] ?? '');
    if ($action === 'form-next' || $action === 'form-back' || $action === 'form-send') {
        $draft = $_SESSION['draft'] ?? [
            'step' => 0,
            'kind' => '',
            'title' => '',
            'category' => '',
            'location' => '',
            'detail' => '',
            'terms' => false,
        ];
        $step = (int) $draft['step'];
        $keys = ['kind', 'title', 'category', 'location', 'detail', 'terms'];
        if ($step < 5) {
            $key = $keys[$step];
            $draft[$key] = trim((string) ($_POST[$key] ?? ''));
        } else {
            $draft['terms'] = !empty($_POST['terms']);
        }

        if ($action === 'form-back') {
            $draft['step'] = max(0, $step - 1);
            $_SESSION['draft'] = $draft;
            redirect('p=form');
        }

        $valid = $step === 5 ? $draft['terms'] : $draft[$keys[$step]] !== '';
        if (!$valid) {
            $_SESSION['form_error'] = 'Please complete this step.';
            $_SESSION['draft'] = $draft;
            redirect('p=form');
        }

        if ($action === 'form-send' || $step === 5) {
            $stamp = now_iso();
            save_resource($db, [
                ':id' => new_id(),
                ':kind' => $draft['kind'] === 'needed' ? 'needed' : 'available',
                ':title' => $draft['title'],
                ':category' => $draft['category'],
                ':location' => $draft['location'],
                ':detail' => $draft['detail'],
                ':owner_id' => $ownerId,
                ':origin_node' => node_id($db),
                ':created_at' => $stamp,
                ':updated_at' => $stamp,
            ]);
            unset($_SESSION['draft']);
            redirect('p=thanks&kind=' . urlencode($draft['kind']));
        }

        $draft['step'] = $step + 1;
        $_SESSION['draft'] = $draft;
        redirect('p=form');
    }

    if ($action === 'contact') {
        $resource = get_resource($db, (string) ($_POST['resource_id'] ?? ''));
        if ($resource) {
            $stamp = now_iso();
            $db->prepare(
                'INSERT INTO contacts (id, resource_id, from_id, status, created_at, updated_at)
                 VALUES (:id, :resource_id, :from_id, :status, :created_at, :updated_at)'
            )->execute([
                ':id' => new_id(),
                ':resource_id' => $resource['id'],
                ':from_id' => $ownerId,
                ':status' => 'pending',
                ':created_at' => $stamp,
                ':updated_at' => $stamp,
            ]);
        }
        redirect('p=contacts');
    }

    if ($action === 'contact-status') {
        $id = (string) ($_POST['contact_id'] ?? '');
        $status = (string) ($_POST['status'] ?? '');
        if (in_array($status, ['accepted', 'declined'], true)) {
            $stmt = $db->prepare(
                'SELECT contacts.*, resources.owner_id
                 FROM contacts JOIN resources ON resources.id = contacts.resource_id
                 WHERE contacts.id = :id'
            );
            $stmt->execute([':id' => $id]);
            $contact = $stmt->fetch();
            if ($contact && $contact['owner_id'] === $ownerId) {
                $db->prepare('UPDATE contacts SET status = :status, updated_at = :updated_at WHERE id = :id')
                    ->execute([':status' => $status, ':updated_at' => now_iso(), ':id' => $id]);
            }
        }
        redirect('p=contacts');
    }

    if ($action === 'peer-add') {
        $base = peer_base_url((string) ($_POST['peer'] ?? ''));
        if ($base) {
            $peers = load_peers();
            $peers[] = $base;
            save_peers($peers);
        }
        redirect('p=peers');
    }

    if ($action === 'peer-sync') {
        $report = [];
        foreach (load_peers() as $peer) {
            $pulled = fetch_peer_resources($peer);
            if (!$pulled) {
                $report[] = $peer . ' could not be read';
                continue;
            }
            $in = merge_remote_resources($db, $pulled['resources']);
            $pushed = push_peer_resources($peer, node_id($db), export_resources($db));
            if ($pushed && isset($pushed['resources']) && is_array($pushed['resources'])) {
                merge_remote_resources($db, $pushed['resources']);
            }
            $report[] = $peer . ' synced, received ' . $in['accepted'];
        }
        $_SESSION['peer_report'] = $report;
        redirect('p=peers');
    }

    if ($action === 'profile') {
        $db->prepare(
            'UPDATE profiles SET name = :name, skills = :skills, location = :location, status = :status, updated_at = :updated_at
             WHERE owner_id = :owner_id'
        )->execute([
            ':name' => trim((string) ($_POST['name'] ?? '')) ?: 'Anonymous neighbor',
            ':skills' => trim((string) ($_POST['skills'] ?? '')),
            ':location' => trim((string) ($_POST['location'] ?? '')),
            ':status' => trim((string) ($_POST['status'] ?? '')) ?: 'Preparing at home',
            ':updated_at' => now_iso(),
            ':owner_id' => $ownerId,
        ]);
        redirect('p=profile');
    }
}

function layout_start(string $title): void
{
    echo '<!DOCTYPE html><html lang="en"><head>';
    echo '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">';
    echo '<meta name="csrf" content="' . h(csrf_token()) . '">';
    echo '<title>' . h($title) . '</title>';
    echo '<link rel="icon" href="favicon.ico">';
    echo '<link rel="manifest" href="manifest.webmanifest">';
    echo '<link rel="stylesheet" href="assets/styles.css">';
    echo '</head><body><div class="page">';
    echo '<div class="phone">';
    echo '<header class="topbar">';
    echo '<a class="icon-btn" href="index.php" aria-label="Home"><span class="logo" aria-hidden="true"></span></a>';
    echo '<nav class="tabs" aria-label="Main">';
    echo '<a href="index.php">CNRM</a><span>|</span>';
    echo '<a href="index.php?p=form">FORM</a><span>|</span>';
    echo '<a href="index.php?p=list">MAP</a>';
    echo '</nav>';
    echo '<button class="icon-btn menu-btn" id="menu-btn" type="button" aria-label="Open menu">☰</button>';
    echo '</header>';
    echo '<div class="status-row"><span class="chip" id="net-chip">Online</span><span class="chip muted" id="pending-count">0 pending</span></div>';
    echo '<main id="screen">';
}

function layout_end(): void
{
    echo '</main></div></div>';
    echo '<aside class="drawer" id="drawer" hidden><div class="drawer-card"><h2>Menu</h2>';
    echo '<a href="index.php">Home</a>';
    echo '<a href="index.php?p=form">Add offer or need</a>';
    echo '<a href="index.php?p=list">Resource list</a>';
    echo '<a href="index.php?p=profile">Anonymous profile</a>';
    echo '<a href="index.php?p=contacts">Contact requests</a>';
    echo '<a href="index.php?p=peers">Peer nodes</a>';
    echo '<button type="button" id="close-menu">Close</button>';
    echo '</div></aside>';
    echo '<script src="assets/app.js"></script></body></html>';
}

function render_resource_button(array $item, string $ownerId): void
{
    $mine = $item['owner_id'] === $ownerId ? ' · yours' : '';
    echo '<a class="resource" href="index.php?p=detail&id=' . h($item['id']) . '">';
    echo '<span class="dot ' . h($item['kind']) . '">' . ($item['kind'] === 'available' ? 'A' : 'N') . '</span>';
    echo '<span><strong>' . h($item['title']) . '</strong><span>' . h($item['category']) . ' · ' . h($item['location']) . $mine . '</span></span>';
    echo '</a>';
}

layout_start('CoNetRes');

if ($page === 'home') {
    echo '<section class="hero"><div class="logo" aria-hidden="true"></div>';
    echo '<h1>Community Network Resource Mapping</h1>';
    echo '<p class="lead">Map what a neighborhood can offer and what it needs during a pandemic, local crisis, or preparedness season.</p>';
    echo '<div class="actions">';
    echo '<a class="primary" href="index.php?p=form">Add an offer or need</a>';
    echo '<a href="index.php?p=list">Browse community resources</a>';
    echo '<a href="index.php?p=profile">Open anonymous profile</a>';
    echo '</div></section>';
} elseif ($page === 'form') {
    $draft = $_SESSION['draft'] ?? ['step' => 0, 'kind' => '', 'title' => '', 'category' => '', 'location' => '', 'detail' => '', 'terms' => false];
    $step = (int) $draft['step'];
    $questions = ['Offer or need?', 'What is it?', 'Category?', 'Where?', 'Details?', 'Terms'];
    $error = $_SESSION['form_error'] ?? '';
    unset($_SESSION['form_error']);
    echo '<p class="step-label">Step ' . ($step + 1) . ' of 6</p>';
    echo '<h2 class="question">' . h($questions[$step]) . '</h2>';
    if ($error !== '') {
        echo '<p class="notice">' . h($error) . '</p>';
    }
    echo '<form method="post" action="index.php?p=form" id="resource-form">';
    echo '<input type="hidden" name="csrf" value="' . h(csrf_token()) . '">';
    if ($step === 0) {
        echo '<div class="choice">';
        echo '<button type="submit" name="kind" value="available">I can offer a resource</button>';
        echo '<button type="submit" name="kind" value="needed">I need a resource</button>';
        echo '</div><input type="hidden" name="action" value="form-next">';
    } elseif ($step === 1) {
        echo '<input class="field" name="title" value="' . h($draft['title']) . '" placeholder="Water store, ride, repair help" required>';
    } elseif ($step === 2) {
        echo '<div class="choice">';
        foreach (categories() as $category) {
            echo '<button type="submit" name="category" value="' . h($category) . '">' . h($category) . '</button>';
        }
        echo '</div><input type="hidden" name="action" value="form-next">';
    } elseif ($step === 3) {
        echo '<input class="field" name="location" value="' . h($draft['location']) . '" placeholder="Street, hall, or area" required>';
    } elseif ($step === 4) {
        echo '<textarea name="detail" placeholder="What someone should know" required>' . h($draft['detail']) . '</textarea>';
    } else {
        $terms = nl2br(h((string) file_get_contents(__DIR__ . '/content/terms.md')));
        echo '<div class="terms">' . $terms . '</div>';
        echo '<label class="check"><input type="checkbox" name="terms" value="1"' . (!empty($draft['terms']) ? ' checked' : '') . '> I accept the terms for anonymous data collection</label>';
    }
    if ($step !== 0 && $step !== 2) {
        echo '<div class="nav-row">';
        echo '<button type="submit" name="action" value="form-back" formnovalidate>&lt;&lt;</button>';
        echo '<button type="submit" name="action" value="' . ($step === 5 ? 'form-send' : 'form-next') . '">' . ($step === 5 ? 'Send' : '&gt;&gt;') . '</button>';
        echo '</div>';
    } elseif ($step > 0) {
        echo '<div class="nav-row"><button type="submit" name="action" value="form-back" formnovalidate>&lt;&lt;</button><span></span></div>';
    }
    echo '</form>';
} elseif ($page === 'list') {
    $kind = ($_GET['kind'] ?? 'available') === 'needed' ? 'needed' : 'available';
    $category = (string) ($_GET['category'] ?? 'all');
    $query = trim((string) ($_GET['q'] ?? ''));
    $items = list_resources($db, $kind, $category, $query);
    echo '<div class="list-toggle">';
    echo '<a class="' . ($kind === 'available' ? 'active' : '') . '" href="index.php?p=list&kind=available">Available</a>';
    echo '<a class="' . ($kind === 'needed' ? 'active' : '') . '" href="index.php?p=list&kind=needed">Needed</a>';
    echo '</div>';
    echo '<form class="filters" method="get" action="index.php">';
    echo '<input type="hidden" name="p" value="list"><input type="hidden" name="kind" value="' . h($kind) . '">';
    echo '<select name="category" onchange="this.form.submit()"><option value="all">All types</option>';
    foreach (categories() as $cat) {
        echo '<option value="' . h($cat) . '"' . ($category === $cat ? ' selected' : '') . '>' . h($cat) . '</option>';
    }
    echo '</select><input class="field" name="q" value="' . h($query) . '" placeholder="Search">';
    echo '</form>';
    if (!$items) {
        echo '<p class="empty">No matching resources.</p>';
    }
    foreach ($items as $item) {
        render_resource_button($item, $ownerId);
    }
} elseif ($page === 'detail') {
    $item = get_resource($db, (string) ($_GET['id'] ?? ''));
    if (!$item) {
        echo '<p class="empty">Resource not found.</p>';
    } else {
        echo '<p class="meta">' . ($item['kind'] === 'available' ? 'Available' : 'Needed') . ' · ' . h($item['category']) . '</p>';
        echo '<h2>' . h($item['title']) . '</h2>';
        echo '<p>' . h($item['detail']) . '</p>';
        echo '<p class="meta">' . h($item['location']) . '</p>';
        echo '<div class="actions">';
        if ($item['owner_id'] !== $ownerId) {
            echo '<form method="post" action="index.php?p=detail&id=' . h($item['id']) . '">';
            echo '<input type="hidden" name="csrf" value="' . h(csrf_token()) . '">';
            echo '<input type="hidden" name="action" value="contact">';
            echo '<input type="hidden" name="resource_id" value="' . h($item['id']) . '">';
            echo '<button class="primary" type="submit">Request contact</button></form>';
        }
        echo '<a href="index.php?p=list&kind=' . h($item['kind']) . '">Back to list</a></div>';
        $matches = matching_resources($db, $item);
        if ($matches) {
            echo '<h3>Possible matches</h3>';
            foreach ($matches as $match) {
                render_resource_button($match, $ownerId);
            }
        }
    }
} elseif ($page === 'profile') {
    $mine = $db->prepare('SELECT COUNT(*) FROM resources WHERE owner_id = :id');
    $mine->execute([':id' => $ownerId]);
    $count = (int) $mine->fetchColumn();
    $contacts = $db->prepare('SELECT COUNT(*) FROM contacts WHERE from_id = :id');
    $contacts->execute([':id' => $ownerId]);
    echo '<p class="step-label">Anonymous mode</p>';
    echo '<h2>' . h($profile['name']) . '</h2>';
    echo '<div class="menu-list">';
    echo '<div class="profile-row"><span class="dot available">I</span><span><strong>I am</strong><span>' . h($profile['status']) . '</span></span></div>';
    echo '<a class="profile-row" href="index.php?p=list"><span class="dot needed">R</span><span><strong>My resources and needs</strong><span>' . $count . ' saved on this host</span></span><span class="chev" aria-hidden="true">›</span></a>';
    echo '<div class="profile-row"><span class="dot available">S</span><span><strong>My skills</strong><span>' . h($profile['skills'] ?: 'Not set') . '</span></span></div>';
    echo '<div class="profile-row"><span class="dot needed">L</span><span><strong>My locations</strong><span>' . h($profile['location'] ?: 'Not set') . '</span></span></div>';
    echo '<a class="profile-row" href="index.php?p=contacts"><span class="dot pending">C</span><span><strong>Contact requests</strong><span>' . (int) $contacts->fetchColumn() . ' sent</span></span><span class="chev" aria-hidden="true">›</span></a>';
    echo '</div>';
    echo '<form class="stack" method="post" action="index.php?p=profile">';
    echo '<input type="hidden" name="csrf" value="' . h(csrf_token()) . '">';
    echo '<input type="hidden" name="action" value="profile">';
    echo '<label>Display label<input class="field" name="name" value="' . h($profile['name']) . '"></label>';
    echo '<label>Skills<input class="field" name="skills" value="' . h($profile['skills']) . '"></label>';
    echo '<label>Location<input class="field" name="location" value="' . h($profile['location']) . '"></label>';
    echo '<label>Current situation<input class="field" name="status" value="' . h($profile['status']) . '"></label>';
    echo '<button class="primary" type="submit">Save profile</button></form>';
} elseif ($page === 'contacts') {
    $stmt = $db->prepare(
        'SELECT contacts.*, resources.title, resources.owner_id
         FROM contacts JOIN resources ON resources.id = contacts.resource_id
         WHERE contacts.from_id = :id OR resources.owner_id = :id
         ORDER BY contacts.updated_at DESC'
    );
    $stmt->execute([':id' => $ownerId]);
    $rows = $stmt->fetchAll();
    echo '<h2>Contact requests</h2>';
    if (!$rows) {
        echo '<p class="empty">No requests yet. Open a resource and request contact.</p>';
    }
    foreach ($rows as $row) {
        $incoming = $row['owner_id'] === $ownerId && $row['from_id'] !== $ownerId;
        echo '<div class="contact-card">';
        echo '<span class="dot ' . ($row['status'] === 'pending' ? 'pending' : 'available') . '">C</span>';
        $label = $row['status'] === 'pending' ? 'Waiting for a reply' : ucfirst($row['status']);
        echo '<div><strong>' . h($row['title']) . '</strong><span class="meta">' . h($label) . ($incoming ? ' · incoming' : ' · sent') . '</span>';
        if ($incoming && $row['status'] === 'pending') {
            echo '<form method="post" action="index.php?p=contacts" class="inline-actions">';
            echo '<input type="hidden" name="csrf" value="' . h(csrf_token()) . '">';
            echo '<input type="hidden" name="action" value="contact-status">';
            echo '<input type="hidden" name="contact_id" value="' . h($row['id']) . '">';
            echo '<button type="submit" name="status" value="accepted">Accept</button>';
            echo '<button type="submit" name="status" value="declined">Decline</button>';
            echo '</form>';
        }
        echo '</div></div>';
    }
} elseif ($page === 'peers') {
    echo '<h2>Peer nodes</h2>';
    echo '<p class="lead">Sync this map with another CoNetRes node. A PHP shared host and a Node host use the same protocol.</p>';
    echo '<p class="meta">This node: ' . h(node_id($db)) . '</p>';
    $report = $_SESSION['peer_report'] ?? [];
    unset($_SESSION['peer_report']);
    foreach ($report as $line) {
        echo '<p class="notice">' . h($line) . '</p>';
    }
    $peers = load_peers();
    if (!$peers) {
        echo '<p class="empty">No peer nodes yet.</p>';
    }
    foreach ($peers as $peer) {
        echo '<p class="meta">Peer: ' . h($peer) . '</p>';
    }
    echo '<form class="stack" method="post" action="index.php?p=peers">';
    echo '<input type="hidden" name="csrf" value="' . h(csrf_token()) . '">';
    echo '<input type="hidden" name="action" value="peer-add">';
    echo '<label>Peer address<input class="field" name="peer" placeholder="https://other-node.example"></label>';
    echo '<button type="submit">Add peer</button></form>';
    echo '<form class="stack" method="post" action="index.php?p=peers">';
    echo '<input type="hidden" name="csrf" value="' . h(csrf_token()) . '">';
    echo '<input type="hidden" name="action" value="peer-sync">';
    echo '<button class="primary" type="submit">Sync peers</button></form>';
} elseif ($page === 'thanks') {
    $kind = ($_GET['kind'] ?? 'available') === 'needed' ? 'needed' : 'available';
    echo '<h2>Saved on this host</h2>';
    echo '<p class="lead">Your entry is in the community map.</p>';
    echo '<div class="actions"><a class="primary" href="index.php?p=list&kind=' . h($kind) . '">See the list</a><a href="index.php">Home</a></div>';
} else {
    echo '<p class="empty">Page not found.</p>';
}

layout_end();
