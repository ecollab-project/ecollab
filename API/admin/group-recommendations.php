<?php
declare(strict_types=1);

header('Content-Type: application/json');
header('Cache-Control: no-store');
http_response_code(410);
echo json_encode(['success' => false, 'error' => 'Study groups are available in the facilitator workspace for spaces you own.']);
