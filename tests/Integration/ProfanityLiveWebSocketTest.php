<?php
declare(strict_types=1);

namespace Tests\Integration;

use PHPUnit\Framework\TestCase;

/** End-to-end RFC6455 test against the real Ratchet server process. */
final class ProfanityLiveWebSocketTest extends TestCase
{
    private \PDO $db;
    private int $ownerId;
    private int $senderId;
    private int $receiverId;
    private int $serverId;
    private int $channelId;
    private int $port;
    private $process = null;
    private array $sockets = [];

    protected function setUp(): void
    {
        $this->db = \Database::getInstance();
        $suffix = bin2hex(random_bytes(5));
        $insert = $this->db->prepare("INSERT INTO users (username,email,full_name,role,status) VALUES (?,?,?,'student','offline')");
        foreach (['owner','sender','receiver'] as $role) {
            $insert->execute(["livews_{$role}_{$suffix}", "livews_{$role}_{$suffix}@example.test", "Live WS {$role}"]);
            $this->{$role.'Id'} = (int)$this->db->lastInsertId();
        }
        $this->db->prepare("INSERT INTO servers (owner_id,name,slug,type,status) VALUES (?,? ,?,'private','active')")
            ->execute([$this->ownerId, "Live WS {$suffix}", "live-ws-{$suffix}"]);
        $this->serverId = (int)$this->db->lastInsertId();
        $member = $this->db->prepare("INSERT INTO server_members (server_id,user_id,server_role) VALUES (?,?,'member')");
        foreach ([$this->ownerId,$this->senderId,$this->receiverId] as $uid) $member->execute([$this->serverId,$uid]);
        $this->db->prepare("INSERT INTO channels (server_id,name,slug,type,is_private,is_locked,created_by) VALUES (?,'Live moderation','live-moderation','text',0,0,?)")
            ->execute([$this->serverId,$this->ownerId]);
        $this->channelId = (int)$this->db->lastInsertId();

        $this->db->exec("CREATE TABLE IF NOT EXISTS ws_tokens (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            user_id INT UNSIGNED NOT NULL,
            token_hash CHAR(64) NOT NULL,
            expires_at DATETIME NOT NULL,
            PRIMARY KEY (id),
            UNIQUE KEY uk_token_hash (token_hash),
            KEY idx_user_id (user_id),
            KEY idx_expires_at (expires_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
        $tokenInsert = $this->db->prepare("INSERT INTO ws_tokens (user_id,token_hash,expires_at) VALUES (?,?,DATE_ADD(NOW(), INTERVAL 2 MINUTE))");
        foreach ([$this->senderId,$this->receiverId] as $uid) {
            $token = bin2hex(random_bytes(32));
            $tokenInsert->execute([$uid,hash('sha256',$token)]);
            $this->tokens[$uid] = $token;
        }
        $socket = stream_socket_server('tcp://127.0.0.1:0',$errno,$errstr);
        if (!$socket) throw new \RuntimeException("Unable to allocate WebSocket test port: {$errstr}");
        $address = stream_socket_get_name($socket,false); fclose($socket);
        $this->port = (int)substr(strrchr($address,':'),1);
        $root = dirname(__DIR__,2);
        $this->process = proc_open([PHP_BINARY,$root.'/websocket/bin/server.php','--host=127.0.0.1','--port='.$this->port],
            [0=>['pipe','r'],1=>['file',sys_get_temp_dir().'/ecollab-live-ws-out.log','a'],2=>['file',sys_get_temp_dir().'/ecollab-live-ws-err.log','a']],
            $pipes,$root,array_merge($_ENV,['DB_HOST'=>DB_HOST,'DB_PORT'=>(string)DB_PORT,'DB_NAME'=>DB_NAME,'DB_USER'=>DB_USER,'DB_PASS'=>DB_PASS,'APP_ENV'=>'testing']));
        if (!is_resource($this->process)) throw new \RuntimeException('Could not start Ratchet server.');
        $ready=false;
        for($i=0;$i<80;$i++){ $probe=@fsockopen('127.0.0.1',$this->port,$errno,$errstr,0.1); if($probe){fclose($probe);$ready=true;break;} usleep(100000); }
        if(!$ready) throw new \RuntimeException('Ratchet server did not start.');
    }

    private array $tokens = [];

    private function connect(): int
    {
        $s=stream_socket_client('tcp://127.0.0.1:'.$this->port,$errno,$errstr,3);
        if(!$s) throw new \RuntimeException("WebSocket TCP connect failed: {$errstr}");
        stream_set_timeout($s,2);
        $key=base64_encode(random_bytes(16));
        fwrite($s,"GET / HTTP/1.1\r\nHost: 127.0.0.1:{$this->port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {$key}\r\nSec-WebSocket-Version: 13\r\n\r\n");
        $response='';
        while(!str_contains($response,"\r\n\r\n")){ $chunk=fread($s,1024); if($chunk===false||$chunk==='')break; $response.=$chunk; }
        self::assertStringContainsString('101 Switching Protocols',$response);
        $this->sockets[]=$s;
        return count($this->sockets)-1;
    }

    private function sendFrame(int $index,array $payload): void
    {
        $data=json_encode($payload,JSON_THROW_ON_ERROR); $len=strlen($data);
        $head=chr(0x81);
        if($len<126)$head.=chr(0x80|$len);
        elseif($len<65536)$head.=chr(0x80|126).pack('n',$len);
        else $head.=chr(0x80|127).pack('J',$len);
        $mask=random_bytes(4); $masked='';
        for($i=0;$i<$len;$i++)$masked.=$data[$i]^$mask[$i%4];
        fwrite($this->sockets[$index],$head.$mask.$masked);
    }

    private function readFrame(int $index,float $timeout=2.0): ?array
    {
        $s=$this->sockets[$index]; $start=microtime(true); $header='';
        while(strlen($header)<2 && microtime(true)-$start<$timeout){$v=fread($s,2-strlen($header));if($v!==false&&$v!=='')$header.=$v;}
        if(strlen($header)<2)return null;
        $a=ord($header[0]);$b=ord($header[1]);$len=$b&127;
        if($len===126){$x=fread($s,2);if(strlen($x)!==2)return null;$len=unpack('n',$x)[1];}
        elseif($len===127){$x=fread($s,8);if(strlen($x)!==8)return null;$len=(int)unpack('J',$x)[1];}
        $masked=($b&128)!==0;$mask=$masked?fread($s,4):'';$data='';
        while(strlen($data)<$len){$v=fread($s,$len-strlen($data));if($v===false||$v==='')break;$data.=$v;}
        if($masked&&strlen($mask)===4)for($i=0;$i<strlen($data);$i++)$data[$i]=$data[$i]^$mask[$i%4];
        if(($a&15)===8)return null;
        $decoded=json_decode($data,true);
        return is_array($decoded)?$decoded:null;
    }

    private function awaitType(int $index,string $type): array
    {
        $deadline=microtime(true)+4;
        while(microtime(true)<$deadline){$event=$this->readFrame($index,0.5);if(($event['type']??'')===$type)return $event;}
        self::fail("Timed out waiting for WebSocket event {$type}.");
    }

    protected function tearDown(): void
    {
        foreach($this->sockets as $s)if(is_resource($s))fclose($s);
        if(is_resource($this->process)){proc_terminate($this->process);proc_close($this->process);}
        if(isset($this->serverId))$this->db->prepare('DELETE FROM servers WHERE id=?')->execute([$this->serverId]);
        foreach(['ownerId','senderId','receiverId'] as $k)if(isset($this->{$k}))$this->db->prepare('DELETE FROM users WHERE id=?')->execute([$this->{$k}]);
    }

    public function testRealAuthenticatedClientsReceiveOnlyCleanChannelMessages(): void
    {
        $sender=$this->connect();$receiver=$this->connect();
        $this->sendFrame($sender,['type'=>'auth','ws_token'=>$this->tokens[$this->senderId]]);
        $this->sendFrame($receiver,['type'=>'auth','ws_token'=>$this->tokens[$this->receiverId]]);
        $this->awaitType($sender,'auth_ok');$this->awaitType($receiver,'auth_ok');
        $this->sendFrame($sender,['type'=>'join_channel','channel_id'=>$this->channelId]);
        $this->sendFrame($receiver,['type'=>'join_channel','channel_id'=>$this->channelId]);
        $this->awaitType($sender,'joined_channel');$this->awaitType($receiver,'joined_channel');

        $this->sendFrame($sender,['type'=>'message','channel_id'=>$this->channelId,'message'=>['content'=>'f.u.c.k this']]);
        $this->awaitType($sender,'moderation_blocked');
        self::assertNull($this->readFrame($receiver,0.5),'Blocked message reached the second real WebSocket client.');

        $this->sendFrame($sender,['type'=>'message','channel_id'=>$this->channelId,'message'=>['content'=>'Clean realtime message']]);
        $delivered=$this->awaitType($receiver,'message');
        self::assertSame('Clean realtime message',$delivered['message']['content']??$delivered['content']??null);
    }
}
