import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// `image/config` lê o kizuna.config.json do projeto (alias `@/`), que não existe nos testes do core.
vi.mock('./image/config', () => ({ projectThumbPreset: { name: 'xl', side: 480, quality: 65 } }));
vi.mock('./postrest/conn', () => ({ pgrstTable: vi.fn() }));

import { IMAGE_UNREADABLE_MESSAGE, stripImageMetadata } from './image';
import { pgrstTable } from './postrest/conn';
import { getStorageService } from './storage-service';

const table = vi.mocked(pgrstTable);
const AUTH = 'Bearer qualquer';

/** JPEG 800x600 com EXIF de GPS (IFD3) e câmera — o que um celular grava. */
async function jpegComGps(): Promise<Buffer> {
  return sharp({ create: { width: 800, height: 600, channels: 3, background: '#3a7' } })
    .jpeg()
    .withExif({
      IFD0: { Make: 'CelularTeste', Model: 'X1' },
      IFD3: {
        GPSLatitudeRef: 'S',
        GPSLatitude: '23/1 33/1 0/1',
        GPSLongitudeRef: 'W',
        GPSLongitude: '46/1 38/1 0/1',
      },
    })
    .toBuffer();
}

/** Cabeçalho de um HEIC de iPhone (caixa `ftyp` com marca `heic`) + lixo: o sharp do build não
 * decodifica HEVC, então isto representa o HEIC real que chega do iOS. */
function heicFalso(): Buffer {
  const ftyp = Buffer.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0x00, 0x00, 0x00, 0x00,
    0x6d, 0x69, 0x66, 0x31, 0x68, 0x65, 0x69, 0x63,
  ]);
  return Buffer.concat([ftyp, Buffer.alloc(512, 7)]);
}

function arquivo(buffer: Buffer, name: string, type: string): File {
  return new File([new Uint8Array(buffer)], name, { type });
}

/** Corpo do POST /files gravado (o que iria para o banco). */
function gravado(): Record<string, unknown> {
  const post = table.mock.calls.find(([, init]) => (init as RequestInit)?.method === 'POST');
  expect(post).toBeTruthy();
  return JSON.parse(String((post![1] as RequestInit).body)) as Record<string, unknown>;
}

function bytea(value: unknown): Buffer {
  return Buffer.from(String(value).slice(2), 'hex');
}

async function enviar(file: File, purpose: string, optimizeImages: boolean) {
  return getStorageService().uploadFiles({
    authHeader: AUTH,
    files: [{ file, purpose, optimizeImages, maxFileSizeBytes: 5 * 1024 * 1024 }],
  });
}

describe('upload de imagem — nunca grava metadados (GPS) do original', () => {
  beforeEach(() => {
    table.mockReset();
    table.mockImplementation(async () =>
      Response.json([{ id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', purpose: 'ad_image' }], {
        status: 201,
      })
    );
  });

  it('o JPEG de teste tem mesmo EXIF com GPS', async () => {
    const meta = await sharp(await jpegComGps()).metadata();
    expect(meta.exif).toBeDefined();
  });

  it('JPEG com GPS sai sem EXIF (otimizado)', async () => {
    const r = await enviar(arquivo(await jpegComGps(), 'casa.jpg', 'image/jpeg'), 'ad_image', true);
    expect(r.errors).toEqual([]);
    const body = gravado();
    const meta = await sharp(bytea(body.content)).metadata();
    expect(body.mime_type).toBe('image/webp');
    expect(meta.exif).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
  });

  it('JPEG com GPS sai sem EXIF mesmo com optimizeImages=false', async () => {
    const r = await enviar(
      arquivo(await jpegComGps(), 'casa.jpg', 'image/jpeg'),
      'ad_image',
      false
    );
    expect(r.errors).toEqual([]);
    const meta = await sharp(bytea(gravado().content)).metadata();
    expect(meta.exif).toBeUndefined();
  });

  it('GIF com optimizeImages=false continua GIF animado, regravado pelo sharp', async () => {
    const gif = await sharp({
      create: { width: 20, height: 40, channels: 4, background: '#f00' },
    })
      .gif()
      .toBuffer();
    const r = await enviar(arquivo(gif, 'a.gif', 'image/gif'), 'ad_image', false);
    expect(r.errors).toEqual([]);
    const body = gravado();
    expect(body.mime_type).toBe('image/gif');
    expect(bytea(body.content).equals(gif)).toBe(false);
  });

  it('HEIC (sem decodificador no servidor) é recusado com mensagem clara', async () => {
    const r = await enviar(arquivo(heicFalso(), 'IMG_0001.HEIC', 'image/heic'), 'ad_image', false);
    expect(r.uploaded).toEqual([]);
    expect(r.errors[0]?.message).toBe(IMAGE_UNREADABLE_MESSAGE);
    expect(table).not.toHaveBeenCalled();
  });

  it('HEIC disfarçado de JPEG (MIME falso) é recusado, não grava o original', async () => {
    const r = await enviar(arquivo(heicFalso(), 'foto.jpg', 'image/jpeg'), 'service_image', true);
    expect(r.errors[0]?.message).toBe(IMAGE_UNREADABLE_MESSAGE);
    expect(table).not.toHaveBeenCalled();
  });

  it('TIFF é recusado', async () => {
    const tiff = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#000' } })
      .tiff()
      .toBuffer();
    const r = await enviar(arquivo(tiff, 'scan.tiff', 'image/tiff'), 'avatar', true);
    expect(r.errors[0]?.message).toBe(IMAGE_UNREADABLE_MESSAGE);
    expect(table).not.toHaveBeenCalled();
  });

  it('finalidade de foto com MIME não-imagem é recusada', async () => {
    const r = await enviar(
      arquivo(await jpegComGps(), 'foto', 'application/octet-stream'),
      'ad_image',
      false
    );
    expect(r.errors[0]?.message).toBe(IMAGE_UNREADABLE_MESSAGE);
    expect(table).not.toHaveBeenCalled();
  });

  it('documento (PDF) não é afetado', async () => {
    const pdf = Buffer.from('%PDF-1.4\n%%EOF\n');
    const r = await enviar(arquivo(pdf, 'contrato.pdf', 'application/pdf'), 'document', false);
    expect(r.errors).toEqual([]);
    expect(bytea(gravado().content).equals(pdf)).toBe(true);
  });
});

describe('stripImageMetadata', () => {
  it('tira o EXIF de um JPEG sem mudar formato nem tamanho', async () => {
    const out = await stripImageMetadata(await jpegComGps(), 'image/jpeg');
    expect(out).not.toBeNull();
    const meta = await sharp(out!.buffer).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.width).toBe(800);
    expect(meta.exif).toBeUndefined();
  });

  it('devolve null para o que não lê', async () => {
    expect(await stripImageMetadata(heicFalso(), 'image/heic')).toBeNull();
    expect(await stripImageMetadata(Buffer.from('lixo'), 'image/png')).toBeNull();
  });
});
