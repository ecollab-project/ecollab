<?php
declare(strict_types=1);

namespace Tests\\Integration;

use PHPUnit\\Framework\\TestCase;

final class ProfanityAttachmentScannerTest extends TestCase
{
    private \\PDO $db;
    private string $dir;

    protected function setUp(): void
    {
        $this->db = \\Database::getInstance();
        $this->dir = sys_get_temp_dir() . '/ecollab-prof-attach-' . bin2hex(random_bytes(6));
        if (!mkdir($this->dir, 0700, true)) throw new \\RuntimeException('Cannot create scanner test directory.');
    }

    protected function tearDown(): void
    {
        foreach (glob($this->dir . '/*') ?: [] as $path) @unlink($path);
        @rmdir($this->dir);
    }

    public function testPlainTextAttachmentIsScannedBeforeStorage(): void
    {
        $path = $this->dir . '/message.txt';
        file_put_contents($path, 'This is a clean study note.');
        \\ProfanityDocumentScanner::assertCleanUpload($this->db, $path, 'text/plain', 0);

        file_put_contents($path, 'fuck this assignment');
        try {
            \\ProfanityDocumentScanner::assertCleanUpload($this->db, $path, 'text/plain', 0);
            self::fail('Profanity in a text attachment should be rejected.');
        } catch (\\RuntimeException $e) {
            self::assertSame(422, $e->getCode());
        }
    }

    public function testDocxBodyAndWordCommentsAreScanned(): void
    {
        if (!class_exists(\\ZipArchive::class) || !class_exists(\\XMLReader::class)) {
            self::markTestSkipped('ZIP and XMLReader extensions are required.');
        }
        $path = $this->dir . '/sample.docx';
        $zip = new \\ZipArchive();
        self::assertSame(true, $zip->open($path, \\ZipArchive::CREATE | \\ZipArchive::OVERWRITE));
        $zip->addFromString('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>');
        $zip->addFromString('word/document.xml', '<?xml version="1.0"?><w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>Clean body text</w:t></w:r></w:p></w:body></w:document>');
        $zip->addFromString('word/comments.xml', '<?xml version="1.0"?><w:comments xmlns:w="urn:w"><w:comment><w:p><w:r><w:t>fuck in comment</w:t></w:r></w:p></w:comment></w:comments>');
        $zip->close();

        try {
            \\ProfanityDocumentScanner::assertCleanUpload(
                $this->db,
                $path,
                'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                0
            );
            self::fail('Profanity in Word comments should be rejected.');
        } catch (\\RuntimeException $e) {
            self::assertSame(422, $e->getCode());
        }
    }

    public function testUnsupportedBinaryTypeIsNotMistakenForScannedText(): void
    {
        $path = $this->dir . '/opaque.bin';
        file_put_contents($path, 'not a supported text format');
        \\ProfanityDocumentScanner::assertCleanUpload($this->db, $path, 'application/octet-stream', 0);
        self::assertFileExists($path);
    }
}
