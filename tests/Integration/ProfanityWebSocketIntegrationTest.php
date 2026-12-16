<?php
declare(strict_types=1);

namespace Tests\Integration;

use PHPUnit\Framework\TestCase;
use Ratchet\ConnectionInterface;

/**
 * Exercises ChatServer's real message dispatch, channel authorization and
 * profanity gate against the disposable integration database. Connections
 * are Ratchet interface doubles; this validates the server handler path but
 * is not a TCP/WebSocket handshake test.
 */
final class ProfanityWebSocketIntegrationTest extends TestCase
{
    private \PDO $db;
    private int $ownerId;
    private int $senderId;
    private int $receiverId;
    private int $serverId;
    private int $channelId;

    protected function setUp(): void
    {
        $this->db = \Database::getInstance();
        $suffix = bin2hex(random_bytes(6));

        $insertUser = $this->db->prepare(
            "INSERT INTO users (username,email,full_name,role,status)
             VALUES (:username,:email,:name,'student','offline')"
        );
        foreach (['owner','sender','receiver'] as $role) {
            $insertUser->execute([
                ':username' => 'pm_ws_' . $role . '_' . $suffix,
                ':email' => 'pm_ws_' . $role . '_' . $suffix . '@example.test',
                ':name' => 'Profanity WS ' . $role,
            ]);
            $id = (int)$this->db->lastInsertId();
            $this->{$role . 'Id'} = $id;
        }

        $this->db->prepare(
            "INSERT INTO servers (owner_id,name,slug,type,status)
             VALUES (:owner,:name,:slug,'private','active')"
        )->execute([
            ':owner' => $this->ownerId,
            ':name' => 'Profanity WS ' . $suffix,
            ':slug' => 'profanity-ws-' . $suffix,
        ]);
        $this->serverId = (int)$this->db->lastInsertId();

        $member = $this->db->prepare(
            "INSERT INTO server_members (server_id,user_id,server_role)
             VALUES (:sid,:uid,'member')"
        );
        foreach ([$this->ownerId,$this->senderId,$this->receiverId] as $uid) {
            $member->execute([':sid'=>$this->serverId,':uid'=>$uid]);
        }

        $this->db->prepare(
            "INSERT INTO channels (server_id,name,slug,type,is_private,is_locked,created_by)
             VALUES (:sid,'Moderation test','moderation-test','text',0,0,:owner)"
        )->execute([':sid'=>$this->serverId,':owner'=>$this->ownerId]);
        $this->channelId = (int)$this->db->lastInsertId();
    }

    protected function tearDown(): void
    {
        if (isset($this->serverId)) {
            $this->db->prepare('DELETE FROM servers WHERE id=?')->execute([$this->serverId]);
        }
        foreach (['ownerId','senderId','receiverId'] as $key) {
            if (isset($this->{$key})) {
                $this->db->prepare('DELETE FROM users WHERE id=?')->execute([$this->{$key}]);
            }
        }
    }

    public function testBlockedMessageIsNotDeliveredToOtherChannelClient(): void
    {
        $server = new \ChatServer();
        $sender = $this->createMock(ConnectionInterface::class);
        $receiver = $this->createMock(ConnectionInterface::class);
        $sender->resourceId = 91001;
        $receiver->resourceId = 91002;
        $senderEvents = [];
        $receiverEvents = [];
        $sender->expects(self::any())->method('send')->willReturnCallback(
            function ($payload) use (&$senderEvents, $sender) { $senderEvents[] = (string)$payload; return $sender; }
        );
        $receiver->expects(self::any())->method('send')->willReturnCallback(
            function ($payload) use (&$receiverEvents, $receiver) { $receiverEvents[] = (string)$payload; return $receiver; }
        );

        $server->onOpen($sender);
        $server->onOpen($receiver);
        $meta = new \ReflectionProperty(\ChatServer::class, 'connMeta');
        $meta->setAccessible(true);
        $connMeta = $meta->getValue($server);
        foreach ([91001=>$this->senderId,91002=>$this->receiverId] as $rid=>$uid) {
            $connMeta[$rid]['user_id'] = $uid;
            $connMeta[$rid]['username'] = 'pm_ws_' . $uid;
            $connMeta[$rid]['role'] = 'student';
            $connMeta[$rid]['authed'] = true;
            $connMeta[$rid]['channel_id'] = $this->channelId;
        }
        $meta->setValue($server, $connMeta);

        $subs = new \ReflectionProperty(\ChatServer::class, 'channelSubs');
        $subs->setAccessible(true);
        $subs->setValue($server, [$this->channelId=>[$sender,$receiver]]);

        $server->onMessage($sender, json_encode([
            'type'=>'message',
            'channel_id'=>$this->channelId,
            'message'=>['content'=>'fuck this'],
        ]));

        self::assertNotEmpty($senderEvents);
        self::assertStringContainsString('moderation_blocked', implode("\n",$senderEvents));
        self::assertSame([], $receiverEvents, 'A blocked message must never be broadcast to the receiver.');
    }

    public function testCleanMessageIsDeliveredToOtherAuthorizedChannelClient(): void
    {
        $server = new \ChatServer();
        $sender = $this->createMock(ConnectionInterface::class);
        $receiver = $this->createMock(ConnectionInterface::class);
        $sender->resourceId = 92001;
        $receiver->resourceId = 92002;
        $receiverEvents = [];
        $sender->method('send')->willReturnSelf();
        $receiver->expects(self::atLeastOnce())->method('send')->willReturnCallback(
            function ($payload) use (&$receiverEvents, $receiver) { $receiverEvents[] = (string)$payload; return $receiver; }
        );

        $server->onOpen($sender);
        $server->onOpen($receiver);
        $meta = new \ReflectionProperty(\ChatServer::class, 'connMeta');
        $meta->setAccessible(true);
        $connMeta = $meta->getValue($server);
        foreach ([92001=>$this->senderId,92002=>$this->receiverId] as $rid=>$uid) {
            $connMeta[$rid]['user_id'] = $uid;
            $connMeta[$rid]['username'] = 'pm_ws_' . $uid;
            $connMeta[$rid]['role'] = 'student';
            $connMeta[$rid]['authed'] = true;
            $connMeta[$rid]['channel_id'] = $this->channelId;
        }
        $meta->setValue($server, $connMeta);
        $subs = new \ReflectionProperty(\ChatServer::class, 'channelSubs');
        $subs->setAccessible(true);
        $subs->setValue($server, [$this->channelId=>[$sender,$receiver]]);

        $server->onMessage($sender, json_encode([
            'type'=>'message',
            'channel_id'=>$this->channelId,
            'message'=>['content'=>'Hello study group'],
        ]));

        self::assertStringContainsString('"type":"message"', implode("\n",$receiverEvents));
        self::assertStringContainsString('Hello study group', implode("\n",$receiverEvents));
    }
}
