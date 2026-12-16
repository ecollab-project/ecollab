<?php
declare(strict_types=1);

require_once __DIR__ . '/ProfanityModerationService.php';

/**
 * Bounded text extraction for OOXML collaboration documents.
 * No external process, network access, macros, or archive extraction to disk.
 */
final class ProfanityDocumentScanner
{
    private const MAX_ARCHIVE_BYTES = 25 * 1024 * 1024;
    private const MAX_EXPANDED_BYTES = 100 * 1024 * 1024;
    private const MAX_ENTRIES = 2000;
    private const MAX_XML_PART_BYTES = 10 * 1024 * 1024;
    private const MAX_TOTAL_TEXT_BYTES = 20 * 1024 * 1024;

    /** @return array<int,array{term:string,matched:string,source:string,language:string}> */
    public static function scanOfficeFile(PDO $db, string $path, int $serverId, string $type): array
    {
        if (!class_exists(ZipArchive::class) || !is_file($path) || filesize($path) > self::MAX_ARCHIVE_BYTES) {
            throw new RuntimeException('Document cannot be safely inspected.', 422);
        }
        $zip = new ZipArchive();
        if ($zip->open($path, ZipArchive::RDONLY) !== true) {
            throw new RuntimeException('Invalid Office document.', 422);
        }
        try {
            if ($zip->numFiles < 1 || $zip->numFiles > self::MAX_ENTRIES) {
                throw new RuntimeException('Office document contains too many archive entries.', 422);
            }
            $requiredPart = ['docx'=>'word/document.xml','xlsx'=>'xl/workbook.xml','pptx'=>'ppt/presentation.xml'][$type] ?? null;
            if ($requiredPart === null || $zip->locateName('[Content_Types].xml') === false || $zip->locateName($requiredPart) === false) {
                throw new RuntimeException('Unsupported Office document package.', 422);
            }
            $expanded = 0;
            $parts = [];
            for ($i = 0; $i < $zip->numFiles; $i++) {
                $stat = $zip->statIndex($i);
                if (!is_array($stat)) throw new RuntimeException('Invalid Office archive entry.', 422);
                $name = (string)$stat['name'];
                $size = (int)$stat['size'];
                $expanded += $size;
                if ($expanded > self::MAX_EXPANDED_BYTES) {
                    throw new RuntimeException('Office document expands beyond the inspection limit.', 422);
                }
                if (str_contains($name, '../') || str_starts_with($name, '/') || str_contains($name, '\\')) {
                    throw new RuntimeException('Unsafe Office archive path.', 422);
                }
                if (str_ends_with(strtolower($name), 'vbaproject.bin')) {
                    throw new RuntimeException('Macro-enabled Office documents are not accepted.', 422);
                }
                $lower = strtolower($name);
                $isTextPart = preg_match('~^(word/(document|comments|footnotes|endnotes|header[0-9]*|footer[0-9]*)|xl/(sharedstrings|comments[0-9]*|worksheets/sheet[0-9]+)|ppt/(slides/slide[0-9]+|notesSlides/notesSlide[0-9]+|comments/comment[0-9]+))\\.xml$~', $lower) === 1;
                if ($isTextPart) {
                    if ($size > self::MAX_XML_PART_BYTES) {
                        throw new RuntimeException('An Office text section exceeds the inspection limit.', 422);
                    }
                    $parts[] = $name;
                }
            }
            if (!$parts) throw new RuntimeException('No supported document text sections were found.', 422);

            $allText = '';
            foreach ($parts as $part) {
                $xml = $zip->getFromName($part);
                if (!is_string($xml) || strlen($xml) > self::MAX_XML_PART_BYTES) {
                    throw new RuntimeException('Could not safely read an Office text section.', 422);
                }
                $reader = new XMLReader();
                $flags = LIBXML_NONET | LIBXML_COMPACT;
                if (!$reader->XML($xml, null, $flags)) {
                    throw new RuntimeException('Invalid Office document XML.', 422);
                }
                try {
                    $reader->setParserProperty(XMLReader::LOADDTD, false);
                    $reader->setParserProperty(XMLReader::SUBST_ENTITIES, false);
                    while ($reader->read()) {
                        if ($reader->nodeType === XMLReader::DOC_TYPE || $reader->nodeType === XMLReader::ENTITY) {
                            throw new RuntimeException('Office XML entities are not accepted.', 422);
                        }
                        if ($reader->nodeType === XMLReader::TEXT || $reader->nodeType === XMLReader::CDATA) {
                            $allText .= ' ' . $reader->value;
                            if (strlen($allText) > self::MAX_TOTAL_TEXT_BYTES) {
                                throw new RuntimeException('Document text exceeds the inspection limit.', 422);
                            }
                        }
                    }
                } finally {
                    $reader->close();
                }
            }
            return (new ProfanityModerationService())->scan($db, $allText, $serverId);
        } finally {
            $zip->close();
        }
    }

    public static function assertCleanOfficeFile(PDO $db, string $path, int $serverId, string $type): void
    {
        if (self::scanOfficeFile($db, $path, $serverId, $type)) {
            throw new RuntimeException('Please revise the document before saving. It contains language blocked by the community guidelines.', 422);
        }
    }
    /**
     * Scan supported text-bearing uploads. Binary media is deliberately not
     * decoded here; PDF extraction needs a separately reviewed parser.
     */
    public static function assertCleanUpload(PDO $db, string $path, string $mime, int $serverId): void
    {
        $office = [
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document' => 'docx',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' => 'xlsx',
            'application/vnd.openxmlformats-officedocument.presentationml.presentation' => 'pptx',
        ];
        if (isset($office[$mime])) {
            self::assertCleanOfficeFile($db, $path, $serverId, $office[$mime]);
            return;
        }
        if (in_array($mime, ['text/plain', 'text/csv'], true)) {
            $size = filesize($path);
            if ($size === false || $size > 2 * 1024 * 1024) {
                throw new RuntimeException('Text attachment exceeds the inspection limit.', 422);
            }
            $text = file_get_contents($path);
            if (!is_string($text) || !mb_check_encoding($text, 'UTF-8')) {
                throw new RuntimeException('Text attachment is not valid UTF-8.', 422);
            }
            if ((new ProfanityModerationService())->scan($db, $text, $serverId)) {
                throw new RuntimeException('Please revise the attachment before uploading. It contains language blocked by the community guidelines.', 422);
            }
        }
    }

}
