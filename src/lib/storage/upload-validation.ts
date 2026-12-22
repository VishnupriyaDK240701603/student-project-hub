import { APP_LIMITS } from "@/config/limits";

export interface FileValidationResult {
  valid: boolean;
  error?: string;
  detectedType?: string;
  sanitizedFilename?: string;
}

// Common file signatures (magic numbers)
const MAGIC_NUMBERS = {
  pdf: [0x25, 0x50, 0x44, 0x46], // %PDF
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], // \x89PNG\r\n\x1a\n
  jpeg: [0xff, 0xd8, 0xff], // \xFF\xD8\xFF
  zipOffice: [0x50, 0x4b, 0x03, 0x04], // PK\x03\x04 (zip-based formats)
  oleCompound: [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1],
  peExe: [0x4d, 0x5a], // MZ (DOS/Windows Executable)
  elf: [0x7f, 0x45, 0x4c, 0x46], // ELF (Linux binary)
};

const MIME_TYPES_BY_EXTENSION: Record<string, string> = {
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".txt": "text/plain",
};

function matchesSignature(bytes: Uint8Array, signature: number[]): boolean {
  if (bytes.length < signature.length) return false;
  for (let i = 0; i < signature.length; i++) {
    if (bytes[i] !== signature[i]) return false;
  }
  return true;
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    bytes[offset] |
    (bytes[offset + 1] << 8) |
    (bytes[offset + 2] << 16) |
    (bytes[offset + 3] << 24)
  ) >>> 0;
}

function containsOfficePackageEntry(bytes: Uint8Array, requiredEntry: string): boolean {
  const minimumOffset = Math.max(0, bytes.length - 22 - 0xffff);
  let endRecordOffset = -1;
  for (let offset = bytes.length - 22; offset >= minimumOffset; offset--) {
    if (
      bytes[offset] === 0x50 &&
      bytes[offset + 1] === 0x4b &&
      bytes[offset + 2] === 0x05 &&
      bytes[offset + 3] === 0x06
    ) {
      endRecordOffset = offset;
      break;
    }
  }
  if (endRecordOffset < 0 || endRecordOffset + 22 > bytes.length) return false;

  const entryCount = readUint16LE(bytes, endRecordOffset + 10);
  const directorySize = readUint32LE(bytes, endRecordOffset + 12);
  const directoryOffset = readUint32LE(bytes, endRecordOffset + 16);
  if (
    entryCount === 0xffff ||
    directorySize === 0xffffffff ||
    directoryOffset === 0xffffffff ||
    directoryOffset + directorySize > endRecordOffset
  ) {
    return false;
  }

  let offset = directoryOffset;
  const decoder = new TextDecoder();
  let containsRequiredEntry = false;
  for (let index = 0; index < entryCount; index++) {
    if (
      offset + 46 > endRecordOffset ||
      readUint32LE(bytes, offset) !== 0x02014b50
    ) {
      return false;
    }
    const nameLength = readUint16LE(bytes, offset + 28);
    const extraLength = readUint16LE(bytes, offset + 30);
    const commentLength = readUint16LE(bytes, offset + 32);
    const nextOffset = offset + 46 + nameLength + extraLength + commentLength;
    if (nextOffset > endRecordOffset) return false;
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    const localOffset = readUint32LE(bytes, offset + 42);
    if (
      localOffset + 30 > directoryOffset ||
      readUint32LE(bytes, localOffset) !== 0x04034b50
    ) {
      return false;
    }
    const localNameLength = readUint16LE(bytes, localOffset + 26);
    const localExtraLength = readUint16LE(bytes, localOffset + 28);
    const localDataOffset = localOffset + 30 + localNameLength + localExtraLength;
    const compressedSize = readUint32LE(bytes, offset + 20);
    const localName = decoder.decode(
      bytes.subarray(localOffset + 30, localOffset + 30 + localNameLength),
    );
    if (
      localName !== name ||
      localDataOffset + compressedSize > directoryOffset ||
      compressedSize === 0xffffffff
    ) {
      return false;
    }
    if (name === requiredEntry) containsRequiredEntry = true;
    offset = nextOffset;
  }
  return offset === directoryOffset + directorySize && containsRequiredEntry;
}

/**
 * Validates a file's size, extension, MIME type, and binary magic bytes.
 * Blocks all zip archives, executables, renamed binaries, and oversized files.
 */
export function validateUploadFile(
  filename: string,
  declaredMimeType: string,
  sizeBytes: number,
  headerBytes?: Uint8Array,
): FileValidationResult {
  // 1. File Size check (10 MB limit)
  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0) {
    return { valid: false, error: "Uploaded file is empty." };
  }
  if (sizeBytes > APP_LIMITS.maxFileSizeBytes) {
    return {
      valid: false,
      error: `File size exceeds the 10 MB limit (${(sizeBytes / (1024 * 1024)).toFixed(1)} MB).`,
    };
  }

  // 2. Sanitize filename and extract extension
  if (typeof filename !== "string" || filename.length === 0 || filename.length > 255) {
    return { valid: false, error: "File name must be between 1 and 255 characters." };
  }
  const cleanFilename = filename.replace(/[^a-zA-Z0-9._-]/g, "_").toLowerCase();
  const extMatch = cleanFilename.match(/\.[0-9a-z]+$/);
  if (!extMatch) {
    return { valid: false, error: "File must have a valid extension." };
  }
  const ext = extMatch[0];

  // 3. Reject forbidden extensions explicitly
  const blockedExtensions = [
    ".exe",
    ".dll",
    ".bat",
    ".cmd",
    ".sh",
    ".msi",
    ".vbs",
    ".zip",
    ".rar",
    ".7z",
    ".tar",
    ".gz",
    ".iso",
  ];
  if (blockedExtensions.includes(ext)) {
    return {
      valid: false,
      error: `File type '${ext}' is not permitted. Zip archives and executables are blocked.`,
    };
  }

  // 4. Verify extension is in allowlist
  if (!APP_LIMITS.allowedFileExtensions.includes(ext as (typeof APP_LIMITS.allowedFileExtensions)[number])) {
    return {
      valid: false,
      error: `File extension '${ext}' is not allowed. Allowed: PDF, DOC, DOCX, PPT, PPTX, XLS, XLSX, PNG, JPG, TXT.`,
    };
  }

  const detectedMimeType = MIME_TYPES_BY_EXTENSION[ext];
  const normalizedDeclaredMime = typeof declaredMimeType === "string"
    ? declaredMimeType.trim().toLowerCase()
    : "";
  if (
    normalizedDeclaredMime &&
    normalizedDeclaredMime !== "application/octet-stream" &&
    normalizedDeclaredMime !== detectedMimeType
  ) {
    return { valid: false, error: "The declared file type does not match its extension." };
  }

  // 5. Inspect magic bytes if provided
  if (headerBytes && headerBytes.length >= 2) {
    // Check for executable signatures regardless of extension
    if (matchesSignature(headerBytes, MAGIC_NUMBERS.peExe)) {
      return {
        valid: false,
        error: "Malicious file detected: Executable binary disguised with an allowed extension.",
      };
    }
    if (matchesSignature(headerBytes, MAGIC_NUMBERS.elf)) {
      return {
        valid: false,
        error: "Malicious file detected: ELF binary disguised with an allowed extension.",
      };
    }

    // Specific format signature checks
    if (ext === ".pdf") {
      if (!matchesSignature(headerBytes, MAGIC_NUMBERS.pdf)) {
        return {
          valid: false,
          error: "Invalid PDF file: Missing standard PDF file header.",
        };
      }
    } else if (ext === ".png") {
      if (!matchesSignature(headerBytes, MAGIC_NUMBERS.png)) {
        return {
          valid: false,
          error: "Invalid PNG file: Corrupt or invalid image header.",
        };
      }
    } else if (ext === ".jpg" || ext === ".jpeg") {
      if (!matchesSignature(headerBytes, MAGIC_NUMBERS.jpeg)) {
        return {
          valid: false,
          error: "Invalid JPEG file: Corrupt or invalid image header.",
        };
      }
    } else if ([".docx", ".pptx", ".xlsx"].includes(ext)) {
      const requiredEntry = ext === ".docx"
        ? "word/document.xml"
        : ext === ".pptx"
          ? "ppt/presentation.xml"
          : "xl/workbook.xml";
      if (
        !matchesSignature(headerBytes, MAGIC_NUMBERS.zipOffice) ||
        !containsOfficePackageEntry(headerBytes, "[Content_Types].xml") ||
        !containsOfficePackageEntry(headerBytes, requiredEntry)
      ) {
        return {
          valid: false,
          error: "Invalid Office document: Required package structure is missing.",
        };
      }
    } else if ([".doc", ".ppt", ".xls"].includes(ext)) {
      if (!matchesSignature(headerBytes, MAGIC_NUMBERS.oleCompound)) {
        return {
          valid: false,
          error: "Invalid Office document: Missing the standard document signature.",
        };
      }
    } else if (ext === ".txt") {
      // Plain text files should not contain null bytes
      for (let i = 0; i < headerBytes.length; i++) {
        if (headerBytes[i] === 0x00) {
          return {
            valid: false,
            error: "Binary file cannot be uploaded as a text document.",
          };
        }
      }
    }
  }

  return {
    valid: true,
    detectedType: detectedMimeType,
    sanitizedFilename: cleanFilename,
  };
}

/**
 * Generate secure random storage path for uploaded file
 * Path format: applications/{applicationId}/{uuid}.{ext}
 */
export function generateSecureStoragePath(
  applicationId: string,
  filename: string,
): string {
  const ext = filename.split(".").pop()?.toLowerCase() || "bin";
  const uniqueId = typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  return `applications/${applicationId}/${uniqueId}.${ext}`;
}
