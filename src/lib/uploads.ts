export interface UploadPartPlan {
  partNumber: number;
  offset: number;
  sizeBytes: number;
}

export interface CompletedUploadPart {
  partNumber: number;
  etag: string;
}

export function buildUploadPartPlan(sizeBytes: number, partSizeBytes: number): UploadPartPlan[] {
  const totalParts = Math.max(1, Math.ceil(sizeBytes / partSizeBytes));
  return Array.from({ length: totalParts }, (_, index) => {
    const offset = index * partSizeBytes;
    return {
      partNumber: index + 1,
      offset,
      sizeBytes: Math.min(partSizeBytes, sizeBytes - offset),
    };
  });
}

export function expectedLegacyPartSize(input: {
  fileSizeBytes: number;
  partSizeBytes: number;
  totalParts: number;
  partNumber: number;
}): number | null {
  if (input.partNumber < 1 || input.partNumber > input.totalParts) {
    return null;
  }
  if (input.totalParts === 1) {
    return input.fileSizeBytes;
  }
  if (input.partNumber < input.totalParts) {
    return input.partSizeBytes;
  }
  const finalSize = input.fileSizeBytes - input.partSizeBytes * (input.totalParts - 1);
  return finalSize > 0 ? finalSize : input.partSizeBytes;
}

export function validateCompletedParts(
  parts: CompletedUploadPart[],
  totalParts: number
): CompletedUploadPart[] {
  if (parts.length !== totalParts) {
    throw new Error("Missing uploaded parts");
  }
  const byPartNumber = new Map<number, CompletedUploadPart>();
  for (const part of parts) {
    if (
      !Number.isInteger(part.partNumber) ||
      part.partNumber < 1 ||
      part.partNumber > totalParts ||
      !part.etag
    ) {
      throw new Error("Invalid uploaded part");
    }
    if (byPartNumber.has(part.partNumber)) {
      throw new Error("Duplicate uploaded part");
    }
    byPartNumber.set(part.partNumber, part);
  }
  const sorted = Array.from(byPartNumber.values()).sort(
    (left, right) => left.partNumber - right.partNumber
  );
  for (let index = 0; index < totalParts; index += 1) {
    if (sorted[index]?.partNumber !== index + 1) {
      throw new Error("Missing uploaded part");
    }
  }
  return sorted;
}
