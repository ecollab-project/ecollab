<?php
declare(strict_types=1);

namespace Tests\Integration;

use PHPUnit\Framework\TestCase;

/** Exercises the real facilitator moderation endpoint over HTTP. */
final class ProfanityFacilitatorReviewTest extends TestCase
{
    private \PDO $db;
    private int $facilitatorId;
    private int $reporterId;
    private int $serverId;
    private int $channelId;
    private int $messageId;
    private int $reportId;
    private string $sessionDir;
    private string $sessionId;
    private string $csrf;
    private int $port;
    private $process = null;

    protected function setUp(): void
    {
        $this->db=\Database::getInstance();$suffix=bin2hex(random_bytes(5));
        $insert=$this->db->prepare("INSERT INTO users (username,email,full_name,role,status) VALUES (?,?,?,'facilitator','offline')");
        $insert->execute(["pm_fac_{$suffix}","pm_fac_{$suffix}@example.test",'Profanity Facilitator']);
        $this->facilitatorId=(int)$this->db->lastInsertId();
        $this->db->prepare("INSERT INTO users (username,email,full_name,role,status) VALUES (?,?,?,'student','offline')")
            ->execute(["pm_reporter_{$suffix}","pm_reporter_{$suffix}@example.test",'Profanity Reporter']);
        $this->reporterId=(int)$this->db->lastInsertId();
        $this->db->prepare("INSERT INTO servers (owner_id,name,slug,type,status) VALUES (?,? ,?,'private','active')")
            ->execute([$this->facilitatorId,"Profanity Review {$suffix}","profanity-review-{$suffix}"]);
        $this->serverId=(int)$this->db->lastInsertId();
        $this->db->prepare("INSERT INTO server_members (server_id,user_id,server_role) VALUES (?,?,'owner')")
            ->execute([$this->serverId,$this->facilitatorId]);
        $this->db->prepare("INSERT INTO server_members (server_id,user_id,server_role) VALUES (?,?,'member')")
            ->execute([$this->serverId,$this->reporterId]);
        $this->db->prepare("INSERT INTO channels (server_id,name,slug,type,is_private,is_locked,created_by) VALUES (?,'Review','review','text',0,0,?)")
            ->execute([$this->serverId,$this->facilitatorId]);
        $this->channelId=(int)$this->db->lastInsertId();
        $this->db->prepare("INSERT INTO messages (channel_id,sender_id,content) VALUES (?,?,?)")
            ->execute([$this->channelId,$this->reporterId,'you are a dumbass']);
        $this->messageId=(int)$this->db->lastInsertId();
        $this->db->prepare("INSERT INTO content_reports (reporter_id,reported_user_id,message_id,server_id,reason,status) VALUES (?,?,?,?,'inappropriate','pending')")
            ->execute([$this->reporterId,$this->reporterId,$this->messageId,$this->serverId]);
        $this->reportId=(int)$this->db->lastInsertId();
        $this->db->prepare("INSERT INTO profanity_report_scans (report_id,message_id,scan_status,matches_json,content_sha256) VALUES (?,?,'matched','[]',?)")
            ->execute([$this->reportId,$this->messageId,hash('sha256','you are a dumbass')]);

        $this->sessionDir=sys_get_temp_dir().'/ecollab-fac-session-'.bin2hex(random_bytes(5));mkdir($this->sessionDir,0700,true);
        $this->sessionId=bin2hex(random_bytes(24));$this->csrf=bin2hex(random_bytes(32));
        session_save_path($this->sessionDir);session_id($this->sessionId);session_start();
        $_SESSION=['user_id'=>$this->facilitatorId,'username'=>"pm_fac_{$suffix}",'email'=>"pm_fac_{$suffix}@example.test",'full_name'=>'Profanity Facilitator','role'=>'facilitator','csrf_token'=>$this->csrf];
        session_write_close();
        $sock=stream_socket_server('tcp://127.0.0.1:0',$errno,$errstr);if(!$sock)throw new \RuntimeException($errstr);
        $address=stream_socket_get_name($sock,false);fclose($sock);$this->port=(int)substr(strrchr($address,':'),1);
        $root=dirname(__DIR__,2);
        $this->process=proc_open([PHP_BINARY,'-d','session.save_path='.$this->sessionDir,'-d','session.use_strict_mode=0','-S','127.0.0.1:'.$this->port,'-t',$root],
            [0=>['pipe','r'],1=>['file',$this->sessionDir.'/out.log','a'],2=>['file',$this->sessionDir.'/err.log','a']],$pipes,$root,
            array_merge($_ENV,['DB_HOST'=>DB_HOST,'DB_PORT'=>(string)DB_PORT,'DB_NAME'=>DB_NAME,'DB_USER'=>DB_USER,'DB_PASS'=>DB_PASS,'APP_ENV'=>'testing','SESSION_SECURE'=>'false']));
        if(!is_resource($this->process))throw new \RuntimeException('Could not start PHP HTTP server.');
        $ready=false;for($i=0;$i<60;$i++){$p=@fsockopen('127.0.0.1',$this->port,$errno,$errstr,.1);if($p){fclose($p);$ready=true;break;}usleep(100000);}
        if(!$ready)throw new \RuntimeException('PHP HTTP server did not start.');
    }

    private function post(array $payload): array
    {
        $ctx=stream_context_create(['http'=>['method'=>'POST','header'=>"Content-Type: application/json\r\nCookie: PHPSESSID={$this->sessionId}\r\nX-CSRF-Token: {$this->csrf}\r\n",'content'=>json_encode($payload,JSON_THROW_ON_ERROR),'ignore_errors'=>true,'timeout'=>5]]);
        $body=file_get_contents('http://127.0.0.1:'.$this->port.'/API/facilitator/profanity-review.php',false,$ctx);
        $status=0;foreach($http_response_header??[] as $h)if(preg_match('/^HTTP\/\S+\s+(\d+)/',$h,$m)){$status=(int)$m[1];break;}
        return ['status'=>$status,'body'=>$body===false?'':$body];
    }

    protected function tearDown(): void
    {
        if(is_resource($this->process)){proc_terminate($this->process);proc_close($this->process);}
        if(isset($this->reportId))$this->db->prepare('DELETE FROM content_reports WHERE id=?')->execute([$this->reportId]);
        if(isset($this->messageId))$this->db->prepare('DELETE FROM messages WHERE id=?')->execute([$this->messageId]);
        if(isset($this->serverId))$this->db->prepare('DELETE FROM servers WHERE id=?')->execute([$this->serverId]);
        foreach(['facilitatorId','reporterId'] as $k)if(isset($this->{$k}))$this->db->prepare('DELETE FROM users WHERE id=?')->execute([$this->{$k}]);
        if(isset($this->sessionDir)&&is_dir($this->sessionDir)){foreach(glob($this->sessionDir.'/*')?:[] as $f)@unlink($f);@rmdir($this->sessionDir);}
    }

    public function testConfirmedReportAddsServerScopedTermAndSoftDeletesMessage(): void
    {
        $response=$this->post(['report_id'=>$this->reportId,'decision'=>'confirmed','term'=>'dumbass','language'=>'en']);
        self::assertSame(200,$response['status'],$response['body']);
        $report=$this->db->prepare('SELECT status,resolved_by FROM content_reports WHERE id=?');$report->execute([$this->reportId]);$row=$report->fetch(\PDO::FETCH_ASSOC);
        self::assertSame('resolved',$row['status']);self::assertSame($this->facilitatorId,(int)$row['resolved_by']);
        $message=$this->db->prepare('SELECT is_deleted FROM messages WHERE id=?');$message->execute([$this->messageId]);self::assertSame(1,(int)$message->fetchColumn());
        $term=$this->db->prepare("SELECT status,source,source_report_id FROM profanity_terms WHERE normalized_term=? AND scope_server_id=?");
        $term->execute(['dumbass',$this->serverId]);$entry=$term->fetch(\PDO::FETCH_ASSOC);
        self::assertSame('approved',$entry['status']);self::assertSame('facilitator',$entry['source']);self::assertSame($this->reportId,(int)$entry['source_report_id']);
    }

    public function testDismissedReportCanCreateServerScopedFalsePositiveExemption(): void
    {
        $response=$this->post(['report_id'=>$this->reportId,'decision'=>'dismissed','term'=>'dumbass','language'=>'en','note'=>'Contextual false positive']);
        self::assertSame(200,$response['status'],$response['body']);
        $report=$this->db->prepare('SELECT status FROM content_reports WHERE id=?');$report->execute([$this->reportId]);self::assertSame('dismissed',$report->fetchColumn());
        $term=$this->db->prepare("SELECT status,source FROM profanity_terms WHERE normalized_term=? AND scope_server_id=?");
        $term->execute(['dumbass',$this->serverId]);$entry=$term->fetch(\PDO::FETCH_ASSOC);
        self::assertSame('disabled',$entry['status']);self::assertSame('facilitator',$entry['source']);
        $message=$this->db->prepare('SELECT is_deleted FROM messages WHERE id=?');$message->execute([$this->messageId]);self::assertSame(0,(int)$message->fetchColumn());
    }

    public function testConfirmedTermMustActuallyAppearInReportedMessage(): void
    {
        $response=$this->post(['report_id'=>$this->reportId,'decision'=>'confirmed','term'=>'unrelatedword','language'=>'en']);
        self::assertSame(422,$response['status'],$response['body']);
        $report=$this->db->prepare('SELECT status FROM content_reports WHERE id=?');$report->execute([$this->reportId]);self::assertSame('pending',$report->fetchColumn());
    }
}
