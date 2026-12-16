<?php
declare(strict_types=1);

namespace Tests\Integration;

use PHPUnit\Framework\TestCase;

/**
 * Sends real HTTP requests through PHP's built-in server to the actual DM
 * API endpoints. Requires the disposable ecollab_test schema/migrations.
 */
final class ProfanityHttpIntegrationTest extends TestCase
{
    private \PDO $db;
    private string $sessionDir;
    private string $sessionId;
    private string $csrf;
    private $serverProcess = null;
    private int $port;
    private int $senderId;
    private int $recipientId;
    private int $conversationId;
    private int $groupId;

    protected function setUp(): void
    {
        $this->db = \Database::getInstance();
        $suffix = bin2hex(random_bytes(6));
        $insert = $this->db->prepare(
            "INSERT INTO users (username,email,full_name,role,status)
             VALUES (:username,:email,:name,'student','offline')"
        );
        foreach (['sender','recipient'] as $role) {
            $insert->execute([
                ':username'=>'pm_http_' . $role . '_' . $suffix,
                ':email'=>'pm_http_' . $role . '_' . $suffix . '@example.test',
                ':name'=>'Profanity HTTP ' . $role,
            ]);
            $this->{$role . 'Id'} = (int)$this->db->lastInsertId();
        }

        $this->db->prepare('INSERT INTO dm_conversations (user_a,user_b) VALUES (:a,:b)')
            ->execute([':a'=>min($this->senderId,$this->recipientId),':b'=>max($this->senderId,$this->recipientId)]);
        $this->conversationId = (int)$this->db->lastInsertId();

        $this->db->prepare('INSERT INTO dm_groups (name,created_by) VALUES (:name,:uid)')
            ->execute([':name'=>'Profanity HTTP ' . $suffix,':uid'=>$this->senderId]);
        $this->groupId = (int)$this->db->lastInsertId();
        $member = $this->db->prepare('INSERT INTO dm_group_members (group_id,user_id,role) VALUES (:gid,:uid,:role)');
        $member->execute([':gid'=>$this->groupId,':uid'=>$this->senderId,':role'=>'owner']);
        $member->execute([':gid'=>$this->groupId,':uid'=>$this->recipientId,':role'=>'member']);

        $this->sessionDir = sys_get_temp_dir() . '/ecollab-profanity-session-' . bin2hex(random_bytes(5));
        if (!mkdir($this->sessionDir, 0700, true) && !is_dir($this->sessionDir)) {
            throw new \RuntimeException('Unable to create isolated PHP session directory.');
        }
        $this->sessionId = bin2hex(random_bytes(24));
        $this->csrf = bin2hex(random_bytes(32));
        session_save_path($this->sessionDir);
        session_id($this->sessionId);
        session_start();
        $_SESSION = [
            'user_id'=>$this->senderId,
            'username'=>'pm_http_sender',
            'email'=>'pm_http_sender@example.test',
            'full_name'=>'Profanity HTTP Sender',
            'role'=>'student',
            'csrf_token'=>$this->csrf,
        ];
        session_write_close();

        $socket = stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr);
        if (!$socket) throw new \RuntimeException('Unable to allocate test HTTP port: ' . $errstr);
        $address = stream_socket_get_name($socket, false);
        fclose($socket);
        $this->port = (int)substr(strrchr($address, ':'), 1);

        $root = dirname(__DIR__, 2);
        $command = [
            PHP_BINARY,
            '-d', 'session.save_path=' . $this->sessionDir,
            '-d', 'session.use_strict_mode=0',
            '-d', 'error_log=' . $this->sessionDir . '/php-error.log',
            '-d', 'log_errors=1',
            '-S', '127.0.0.1:' . $this->port,
            '-t', $root,
        ];
        $descriptor = [0=>['pipe','r'],1=>['file',$this->sessionDir . '/server-output.log','a'],2=>['file',$this->sessionDir . '/server-stderr.log','a']];
        $this->serverProcess = proc_open($command, $descriptor, $pipes, $root, array_merge($_ENV, [
            'DB_HOST'=>DB_HOST,
            'DB_PORT'=>(string)DB_PORT,
            'DB_NAME'=>DB_NAME,
            'DB_USER'=>DB_USER,
            'DB_PASS'=>DB_PASS,
            'APP_ENV'=>'testing',
            'APP_DEBUG'=>'true',
            'SESSION_SECURE'=>'false',
        ]));
        if (!is_resource($this->serverProcess)) throw new \RuntimeException('Unable to start PHP test server.');
        $ready = false;
        for ($i=0; $i<60; $i++) {
            $probe = @fsockopen('127.0.0.1', $this->port, $errno, $errstr, 0.1);
            if ($probe) { fclose($probe); $ready=true; break; }
            usleep(100000);
        }
        if (!$ready) throw new \RuntimeException('PHP test server did not become ready.');
    }

    protected function tearDown(): void
    {
        if (is_resource($this->serverProcess)) {
            proc_terminate($this->serverProcess);
            proc_close($this->serverProcess);
        }
        if (isset($this->conversationId)) {
            $this->db->prepare('DELETE FROM dm_conversations WHERE id=?')->execute([$this->conversationId]);
        }
        if (isset($this->groupId)) {
            $this->db->prepare('DELETE FROM dm_groups WHERE id=?')->execute([$this->groupId]);
        }
        foreach (['senderId','recipientId'] as $key) {
            if (isset($this->{$key})) $this->db->prepare('DELETE FROM users WHERE id=?')->execute([$this->{$key}]);
        }
        if (isset($this->sessionDir) && is_dir($this->sessionDir)) {
            foreach (glob($this->sessionDir . '/*') ?: [] as $file) @unlink($file);
            @rmdir($this->sessionDir);
        }
    }

    private function serverLogs(): string
    {
        $parts = [];
        foreach (['php-error.log','server-output.log','server-stderr.log'] as $name) {
            $file = $this->sessionDir . '/' . $name;
            if (is_file($file)) $parts[] = "---- {$name} ----\\n" . file_get_contents($file);
        }
        return implode("\\n", $parts);
    }

    private function post(string $path, array $payload): array
    {
        $context = stream_context_create(['http'=>[
            'method'=>'POST',
            'header'=>"Content-Type: application/json\r\n"
                . "Cookie: PHPSESSID={$this->sessionId}\r\n"
                . "X-CSRF-Token: {$this->csrf}\r\n",
            'content'=>json_encode($payload, JSON_THROW_ON_ERROR),
            'ignore_errors'=>true,
            'timeout'=>5,
        ]]);
        $body = file_get_contents('http://127.0.0.1:' . $this->port . $path, false, $context);
        $status = 0;
        foreach ($http_response_header ?? [] as $header) {
            if (preg_match('/^HTTP\/\S+\s+(\d+)/', $header, $match)) { $status=(int)$match[1]; break; }
        }
        return ['status'=>$status,'body'=>$body===false?'':$body];
    }

    public function testOneToOneDmRejectsProfanityBeforeWritingMessageOrIdentity(): void
    {
        $response = $this->post('/API/dm/send-message.php', [
            'conversation_id'=>$this->conversationId,
            'body'=>'fuck this',
            'client_message_id'=>sprintf('%08x-%04x-4%03x-a%03x-%012x',1,2,3,4,5),
        ]);
        self::assertSame(422, $response['status'], $response['body'] . "\\n" . $this->serverLogs());
        $count = $this->db->prepare('SELECT COUNT(*) FROM dm_messages WHERE conversation_id=?');
        $count->execute([$this->conversationId]);
        self::assertSame(0, (int)$count->fetchColumn(), 'Blocked DM must not be persisted.');
        $identity = $this->db->prepare('SELECT COUNT(*) FROM dm_client_identity WHERE sender_id=? AND kind=\'dm\' AND target_id=?');
        $identity->execute([$this->senderId,$this->conversationId]);
        self::assertSame(0, (int)$identity->fetchColumn(), 'Blocked DM must not consume a client identity.');
    }

    public function testGroupDmRejectsProfanityBeforeWritingMessageOrIdentity(): void
    {
        $response = $this->post('/API/dm/group-message.php', [
            'group_id'=>$this->groupId,
            'body'=>'f.u.c.k',
            'client_message_id'=>sprintf('%08x-%04x-4%03x-a%03x-%012x',6,7,8,9,10),
        ]);
        self::assertSame(422, $response['status'], $response['body']);
        $count = $this->db->prepare('SELECT COUNT(*) FROM dm_messages WHERE group_id=?');
        $count->execute([$this->groupId]);
        self::assertSame(0, (int)$count->fetchColumn(), 'Blocked group DM must not be persisted.');
        $identity = $this->db->prepare('SELECT COUNT(*) FROM dm_client_identity WHERE sender_id=? AND kind=\'group\' AND target_id=?');
        $identity->execute([$this->senderId,$this->groupId]);
        self::assertSame(0, (int)$identity->fetchColumn(), 'Blocked group DM must not consume a client identity.');
    }
}
