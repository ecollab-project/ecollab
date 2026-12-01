<?php
$fac=$learningMode==='facilitator';
$studyGroups=$fac && ($user['role']??'')==='facilitator';
$learningName=(string)($user['full_name']?:$user['username']);
$nav=$fac?['overview'=>['◈','Overview'],'spaces'=>['▦','My spaces'],'members'=>['◎','Members & participation'],'announcements'=>['◉','Announcements'],'sessions'=>['◷','Study sessions'],'resources'=>['▤','Resources'],'reports'=>['⚑','Reports'],'permissions'=>['◇','Space permissions'],'notes'=>['▧','My notes'],'calendar'=>['▦','My planner'],'notifications'=>['◉','Notifications'],'preferences'=>['☷','Preferences']]:['overview'=>['◈','Overview'],'spaces'=>['▦','My spaces'],'discover'=>['⊕','Discover spaces'],'sessions'=>['◷','Study sessions'],'resources'=>['▤','Resources'],'notes'=>['▧','My notes'],'calendar'=>['▦','My planner'],'activity'=>['↗','My activity'],'notifications'=>['◉','Notifications'],'preferences'=>['☷','Preferences']];

$nav+=['tools'=>['◇','Tools & workflows'],'profile'=>['◎','Learning profile'],'workspace'=>['▤','Documents & whiteboards']];
if($studyGroups)$nav+=['studygroups'=>['◎','Study groups']];
if($fac)$nav+=['monitor'=>['↗','Space monitor'],'banned'=>['⚑','Banned users'],'spacesettings'=>['☷','Space settings']];
else if(($user['role']??'')==='student')$nav+=['studygroupinvites'=>['◎','Study group invitations'],'facaccess'=>['◇','Facilitator access']];
$nav+=['help'=>['?','Help & policy']];
$navGroups = $fac ? [
    'Workspace' => ['overview', 'spaces', 'members', 'announcements', 'sessions'],
    'Teaching tools' => [...($studyGroups ? ['studygroups'] : []), 'resources', 'workspace', 'tools'],
    'Space administration' => ['monitor', 'reports', 'permissions', 'banned', 'spacesettings'],
    'Personal' => ['notes', 'calendar', 'notifications', 'profile', 'preferences', 'help'],
] : ['' => array_keys($nav)];
$e=static fn($v)=>htmlspecialchars((string)$v,ENT_QUOTES,'UTF-8');
?>
<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="csrf-token" content="<?= $e($csrfToken) ?>"><title><?= $fac?'Facilitator':'Student' ?> workspace · Ecollab</title><link rel="icon" href="<?= $e(BASE_URL) ?>/assets/ecollab-icon.webp"><link rel="stylesheet" href="<?= $e(BASE_URL) ?>/assets/css/desktop/learning-workspace.css?v=facilitator-nav-1"><link rel="stylesheet" href="<?= $e(BASE_URL) ?>/assets/css/peer-matching.css?v=1"><link rel="stylesheet" href="<?= BASE_URL ?>/assets/css/device-layout.css?v=1">
<script defer src="<?= BASE_URL ?>/assets/js/device-layout.js?v=1"></script>
<script defer src="<?= BASE_URL ?>/assets/js/mobile-viewport.js?v=2"></script>
<?php require_once ROOT_PATH.'/includes/layout/color-theme.php'; ?>
</head>
<body data-learning-mode="<?= $e($learningMode) ?>">
<button class="lw-scrim" aria-label="Close navigation" hidden></button>
<a class="lw-skip" href="#lw-title">Skip to workspace content</a>
<aside class="lw-sidebar" id="lw-sidebar">
  <a class="lw-brand" href="?page=overview"><span>e</span> ecollab<span class="lw-dot">.</span></a>
  <div class="lw-workspace-label"><?= $fac ? 'Facilitator workspace' : 'STUDENT WORKSPACE' ?></div>
  <nav aria-label="Workspace">
    <?php foreach ($navGroups as $group => $pages): ?>
      <div class="lw-nav-group"<?= $group !== '' ? ' role="group" aria-label="' . $e($group) . '"' : '' ?>>
        <?php if ($group !== ''): ?><div class="lw-nav-label" aria-hidden="true"><?= $e($group) ?></div><?php endif; ?>
        <?php foreach ($pages as $id): [$icon, $label] = $nav[$id]; ?>
          <button type="button" data-page="<?= $e($id) ?>"><span aria-hidden="true"><?= $e($icon) ?></span><?= $e($label) ?><?= $id === 'notifications' ? '<small id="lw-unread"></small>' : '' ?></button>
        <?php endforeach; ?>
      </div>
    <?php endforeach; ?>
  </nav>
<div class="lw-side-tools"><a href="<?= $e(BASE_URL) ?>/modules/chat/chat.php">↗ Messages</a><a href="<?= $e(BASE_URL) ?>/modules/collaboration/index.php">↗ Collaboration hub</a><a href="<?= $e(BASE_URL) ?>/modules/code-lab/index.php">↗ Code Lab</a><button data-modal="aiModal">✧ Jarred study assistant</button><?php if(!$fac):?><button data-modal="findBuddiesModal">◎ Find study buddies</button><?php endif;?></div><div class="lw-account"><span class="lw-avatar"><?= $e(strtoupper(substr($learningName,0,2))) ?></span><div><strong><?= $e($learningName) ?></strong><small><?= $fac?'Facilitator':'Student' ?></small></div><button type="button" data-page="preferences" aria-label="Account preferences">☷</button></div></aside>
<main class="lw-main"><header class="lw-header"><button id="lw-menu" aria-controls="lw-sidebar" aria-label="Open navigation" aria-expanded="false">☰</button><label class="lw-search"><span>⌕</span><input id="lw-search" type="search" placeholder="Search this view…" aria-label="Search this view"><kbd>/</kbd></label><div class="lw-header-actions"><button id="lw-refresh">↻ <span>Refresh</span></button><button data-page="notifications" aria-label="Notifications">◉</button><button data-page="preferences" aria-label="Preferences">☷</button></div></header><div class="lw-content"><div class="lw-heading"><div><?php if (!$fac): ?><p class="lw-eyebrow" id="lw-eyebrow">YOUR LEARNING, ORGANIZED</p><?php endif; ?><h1 id="lw-title" tabindex="-1">Overview</h1><p id="lw-description">A clear place to pick up where you left off.</p></div><?php if($fac):?><label class="lw-space-select">Selected space<select id="lw-space" aria-label="Choose a space you own"><option value="0">Loading spaces…</option></select></label><?php else:?><a class="lw-button primary" href="<?= $e(BASE_URL) ?>/modules/chat/chat.php">Open messages ↗</a><?php endif;?></div><div id="lw-status" role="status"></div><section id="lw-view" aria-live="polite" aria-busy="true"><div class="lw-empty">Loading your workspace…</div></section><footer class="lw-footer"><?= $fac ? '' : 'A little progress, every day.' ?><span id="lw-updated"></span></footer></div></main>
<div id="lw-toast" role="status" hidden></div><dialog id="lw-dialog"><form id="lw-form"><header><h2 id="lw-dialog-title"></h2><button type="button" data-close aria-label="Close dialog">×</button></header><div id="lw-fields"></div><p id="lw-form-error" role="alert"></p><footer><button type="button" data-close>Cancel</button><button type="submit" class="primary">Save</button></footer></form></dialog>
<div class="mo" id="aiModal" role="dialog" aria-modal="true" aria-label="Jarred study assistant"><div class="md"><div class="mh"><h2>Jarred study assistant</h2><button type="button" onclick="closeModal('aiModal')" aria-label="Close">×</button></div><div class="mb"></div></div></div>
<div class="mo" id="findBuddiesModal" role="dialog" aria-modal="true" aria-label="Study buddies"><div class="md"><div class="mh"><h2>Find study buddies</h2><button type="button" onclick="closeModal('findBuddiesModal')" aria-label="Close">×</button></div><div class="mb"><p>Match through shared subjects, interests, and study preferences.</p><a href="<?= $e(BASE_URL) ?>/modules/<?= $learningMode ?>/dashboard.php?page=profile">Update your learning profile ↗</a></div></div></div>
<script>window.ECOLLAB_BASE=<?= json_encode(BASE_URL,JSON_HEX_TAG|JSON_HEX_AMP|JSON_HEX_QUOT|JSON_HEX_APOS) ?>;window.LEARNING_WORKSPACE=<?= json_encode(['mode'=>$learningMode,'role'=>$user['role'],'name'=>$learningName,'pages'=>array_map(fn($n)=>$n[1],$nav)],JSON_HEX_TAG|JSON_HEX_AMP|JSON_HEX_QUOT|JSON_HEX_APOS) ?>;</script><script src="<?= $e(BASE_URL) ?>/assets/js/learning/workspace.js?v=study-group-invites-1"></script><script src="https://cdn.jsdelivr.net/npm/marked/marked.min.js"></script><script src="https://cdn.jsdelivr.net/npm/dompurify@3.1.6/dist/purify.min.js"></script><script src="<?= $e(BASE_URL) ?>/assets/js/ai-markdown.js"></script><script src="<?= $e(BASE_URL) ?>/assets/js/ai-session.js?v=settings-speed-1"></script><?php if(!$fac):?><script src="<?= $e(BASE_URL) ?>/assets/js/peer-matching.js?v=1"></script><?php endif;?>
<?php require ROOT_PATH.'/includes/calls/bootstrap.php'; ?>
</body></html>
