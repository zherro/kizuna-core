import { crc32, deflateSync } from 'node:zlib';
import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../auth', () => ({ getSession: vi.fn() }));

import { getSession } from '../auth';
import { __resetRateLimit } from '../ai/rate-limit';
import {
  createImageOptimizeHandler,
  IMAGE_TOO_LARGE_MESSAGE,
  MAX_INPUT_PIXELS,
  OPTIMIZE_RATE_MAX,
  optimizeImage,
  stripImageMetadata,
} from './index';

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

/**
 * PNG minúsculo em bytes que DECLARA `width`×`height` (cinza 8 bits): o sharp confere o teto de
 * pixels pelo cabeçalho, antes de descomprimir — é o ataque de "bomba de descompressão".
 */
function pngDeclaring(width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // profundidade
  ihdr[9] = 0; // cinza
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.alloc(width + 1))), // só a 1ª linha
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function smallPng(): Promise<Buffer> {
  return sharp({ create: { width: 8, height: 8, channels: 3, background: '#336699' } })
    .png()
    .toBuffer();
}

function upload(buffer: Buffer, type = 'image/png'): Request {
  const form = new FormData();
  form.set('file', new File([new Uint8Array(buffer)], 'foto.png', { type }));
  return new Request('http://x/api/images/optimize', { method: 'POST', body: form });
}

describe('teto de pixels da entrada (R6-8)', () => {
  it('imagem acima de 40 MP não é processada e volta marcada como grande demais', async () => {
    const bomb = pngDeclaring(10_000, 5_000); // 50 MP
    expect(10_000 * 5_000).toBeGreaterThan(MAX_INPUT_PIXELS);
    const out = await optimizeImage(bomb, 'image/png');
    expect(out.optimized).toBe(false);
    expect(out.tooLarge).toBe(true);
    expect(await stripImageMetadata(bomb, 'image/png')).toBeNull();
  });

  it('imagem normal continua sendo otimizada', async () => {
    const out = await optimizeImage(await smallPng(), 'image/png');
    expect(out.optimized).toBe(true);
    expect(out.tooLarge).toBeUndefined();
  });
});

describe('POST /api/images/optimize (R6-8)', () => {
  const handler = createImageOptimizeHandler();

  beforeEach(() => {
    __resetRateLimit();
    vi.mocked(getSession).mockResolvedValue({ user_id: 'u1', tenant_id: 't1' });
  });

  it('acima do teto de pixels → 413 com mensagem clara', async () => {
    const res = await handler(upload(pngDeclaring(10_000, 5_000)));
    expect(res.status).toBe(413);
    expect((await res.json()).message).toBe(IMAGE_TOO_LARGE_MESSAGE);
  });

  it('limite por usuário: passa de 30 em 5 min → 429; outro usuário segue', async () => {
    const png = await smallPng();
    for (let i = 0; i < OPTIMIZE_RATE_MAX; i++) {
      expect((await handler(upload(png))).status).toBe(200);
    }
    const blocked = await handler(upload(png));
    expect(blocked.status).toBe(429);
    expect((await blocked.json()).message).toMatch(/Aguarde/);

    vi.mocked(getSession).mockResolvedValue({ user_id: 'u2', tenant_id: 't2' });
    expect((await handler(upload(png))).status).toBe(200);
  });

  it('sem login → 401 (não conta no limite)', async () => {
    vi.mocked(getSession).mockResolvedValue(null);
    expect((await handler(upload(await smallPng()))).status).toBe(401);
  });
});
