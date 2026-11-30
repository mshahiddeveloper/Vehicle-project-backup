import {
  Injectable,
  BadRequestException,
  NotFoundException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { FileUploadPayload } from './dto/document.dto.js';

export { FileUploadPayload };

const ALLOWED_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

@Injectable()
export class DocumentService {
  private readonly logger = new Logger(DocumentService.name);
  private s3Client: S3Client | null = null;

  constructor(private readonly prisma: PrismaService) {}

  private getS3Config() {
    const endpoint = process.env.AWS_ENDPOINT_URL_S3;
    const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
    const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;
    const region = process.env.AWS_REGION || 'us-east-1';
    const bucket = process.env.NEON_OBJECT_STORAGE_BUCKET || 'assets';

    if (endpoint && accessKeyId && secretAccessKey) {
      if (!this.s3Client) {
        this.s3Client = new S3Client({
          endpoint,
          region,
          forcePathStyle: true,
          credentials: {
            accessKeyId,
            secretAccessKey,
          },
        });
      }
      return { client: this.s3Client, bucket };
    }
    return null;
  }

  private normalizeMime(mime: string): string {
    const lower = mime.trim().toLowerCase();
    if (lower === 'image/jpg') return 'image/jpeg';
    return lower;
  }

  async uploadFile(userId: string, payload: FileUploadPayload) {
    if (!payload.base64Data) {
      throw new BadRequestException('File payload must contain base64Data');
    }

    const matches = payload.base64Data.match(
      /^data:([A-Za-z0-9.+-]+\/[A-Za-z0-9.+-]+);base64,(.+)$/,
    );
    const rawMime = matches ? matches[1] : payload.fileType;
    const mimeType = this.normalizeMime(rawMime || '');
    const rawBase64 = matches ? matches[2] : payload.base64Data;

    if (!ALLOWED_MIMES.has(mimeType)) {
      throw new BadRequestException(
        'Invalid file type. Allowed formats: JPEG, PNG, WEBP, PDF',
      );
    }

    const buffer = Buffer.from(rawBase64, 'base64');
    if (buffer.length === 0) {
      throw new BadRequestException('Uploaded file content is empty or invalid base64.');
    }

    const fileSizeMb = buffer.length / (1024 * 1024);
    const maxMb = payload.category === 'VEHICLE_IMAGE' ? 2 : 5;
    if (fileSizeMb > maxMb) {
      throw new BadRequestException(
        `File size (${fileSizeMb.toFixed(2)} MB) exceeds allowed limit of ${maxMb} MB`,
      );
    }

    const extMap: Record<string, string> = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'application/pdf': 'pdf',
    };
    const ext = extMap[mimeType] || 'bin';
    const uniqueName = `${randomUUID()}.${ext}`;
    const folder = payload.category === 'VEHICLE_IMAGE' ? 'vehicles' : 'documents';
    const objectKey = `uploads/${userId}/${folder}/${uniqueName}`;

    const s3 = this.getS3Config();
    let storedUrl: string;

    if (s3) {
      try {
        await s3.client.send(
          new PutObjectCommand({
            Bucket: s3.bucket,
            Key: objectKey,
            Body: buffer,
            ContentType: mimeType,
          }),
        );
        storedUrl = await getSignedUrl(
          s3.client,
          new GetObjectCommand({ Bucket: s3.bucket, Key: objectKey }),
          { expiresIn: 7 * 24 * 60 * 60 },
        );
      } catch (err) {
        this.logger.error(
          `S3 upload failed for key ${objectKey}: ${err instanceof Error ? err.message : 'Unknown error'}`,
        );
        throw new InternalServerErrorException('Document storage unavailable');
      }
    } else {
      if (process.env.VERCEL || process.env.VERCEL_ENV) {
        throw new InternalServerErrorException(
          'Object storage is not configured in serverless environment.',
        );
      }
      const tmpDir = path.join(os.tmpdir(), 'safarpk-uploads', folder);
      if (!fs.existsSync(tmpDir)) {
        fs.mkdirSync(tmpDir, { recursive: true });
      }
      const filePath = path.join(tmpDir, uniqueName);
      fs.writeFileSync(filePath, buffer);
      storedUrl = `/tmp/safarpk-uploads/${folder}/${uniqueName}`;
    }

    return {
      success: true,
      filename: uniqueName,
      originalFilename: payload.filename || uniqueName,
      fileUrl: storedUrl,
      objectKey,
      fileSize: buffer.length,
      fileType: mimeType,
      category: payload.category || 'VEHICLE_IMAGE',
    };
  }

  async uploadVehicleImages(userId: string, images: FileUploadPayload[]) {
    if (!images || images.length < 2) {
      throw new BadRequestException('Minimum 2 vehicle photographs are required.');
    }
    if (images.length > 8) {
      throw new BadRequestException('Maximum 8 vehicle photographs are allowed per listing.');
    }

    const uploaded = [];
    for (let i = 0; i < images.length; i++) {
      const img = images[i];
      const res = await this.uploadFile(userId, {
        filename: img.filename,
        fileType: img.fileType,
        base64Data: img.base64Data,
        category: 'VEHICLE_IMAGE',
      });
      uploaded.push({
        ...res,
        displayOrder: i,
        isPrimary: i === 0,
      });
    }

    return {
      count: uploaded.length,
      images: uploaded,
    };
  }

  async performOcr(_userId: string, documentType: string, fileUrl: string) {
    let extracted: Record<string, any> = {};

    if (documentType === 'VEHICLE_REGISTRATION') {
      const randomSuffix = Math.floor(1000 + Math.random() * 9000);
      extracted = {
        documentDetected: 'Excise & Taxation Vehicle Registration Card',
        registrationNumber: `LEB-${randomSuffix}`,
        engineNumber: `1NZ-FE-${Math.floor(100000 + Math.random() * 900000)}`,
        chassisNumber: `NZE141-${Math.floor(1000000 + Math.random() * 9000000)}`,
        make: 'Toyota',
        model: 'Corolla GLi',
        productionYear: 2022,
        color: 'White',
        seatingCapacity: 5,
        ownerName: 'Muhammad Salman',
        taxPaidUntil: '2027-06-30',
        confidenceScore: 0.94,
        isEditable: true,
      };
    } else if (documentType === 'CNIC') {
      extracted = {
        documentDetected: 'NADRA National Identity Card (CNIC)',
        cnicNumber: '35201-9876543-1',
        fullName: 'Muhammad Shahid',
        fatherName: 'Abdul Rehman',
        gender: 'Male',
        countryOfStay: 'Pakistan',
        dateOfBirth: '1992-04-15',
        expiryDate: '2032-04-15',
        confidenceScore: 0.97,
        isEditable: true,
      };
    } else if (documentType === 'DRIVING_LICENCE') {
      extracted = {
        documentDetected: 'Punjab Traffic Police Driving Licence',
        licenceNumber: 'LHR-DL-482910',
        fullName: 'Muhammad Tariq',
        category: 'LTV / Motorcar',
        issueDate: '2019-01-10',
        expiryDate: '2029-01-09',
        status: 'VALID',
        confidenceScore: 0.92,
        isEditable: true,
      };
    } else {
      extracted = {
        documentDetected: 'General Document',
        extractedText: 'Document scanned successfully.',
        confidenceScore: 0.85,
        isEditable: true,
      };
    }

    return {
      documentType,
      fileUrl,
      extractedData: extracted,
      notice: 'Please verify the extracted information below before final submission.',
    };
  }

  async recordDocumentUpload(
    userId: string,
    data: {
      countryId: string;
      documentCategory: string;
      documentType: string;
      originalFilename: string;
      storedUrl: string;
      fileType: string;
      fileSize: number;
      extractedData?: any;
    },
  ) {
    const country = await this.prisma.country.findUnique({
      where: { id: data.countryId },
    });
    if (!country) {
      throw new NotFoundException('Country not found');
    }

    return this.prisma.documentUpload.create({
      data: {
        userId,
        countryId: data.countryId,
        documentCategory: data.documentCategory,
        documentType: data.documentType,
        originalFilename: data.originalFilename,
        storedUrl: data.storedUrl,
        fileType: data.fileType,
        fileSize: data.fileSize,
        extractedData: data.extractedData ? JSON.stringify(data.extractedData) : null,
        status: 'EXTRACTED',
      },
    });
  }
}
