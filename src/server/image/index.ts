import sharp from 'sharp';
import { checkRateLimit } from '../ai/rate-limit';
import { getSession } from '../auth';
import { trustedClientIp } from '../client-ip';
import {
  IMAGE_PRESETS,
  needsThumbnail,
  resolveThumbPreset,
  type ImagePreset,
  type ImagePresetConfig,
  type ThumbPresetConfig,
} from '../../shared/image';

export {
  IMAGE_PRESETS,
  isLowResolution,
  LOW_RESOLUTION_MIN_SIDE,
  needsThumbnail,
  presetForPurpose,
  THUMB_MAX_SIDE,
  THUMB_PRESET_NAMES,
  isThumbPresetName,
  resolveThumbPreset,
  type ImagePreset,
  type ImagePresetConfig,
  type ThumbPresetConfig,
  type ThumbPresetName,
} from '../../shared/image';

/**
 * Otimização de imagens no próprio servidor com sharp (libvips) — grátis, sem limite e sem rede.
 * Corrige a rotação do EXIF, tira metadados (inclui GPS), redimensiona e converte para WebP.
 * Usado pelo upload (`storage-service`) e exposto como API por `createImageOptimizeHandler`.
 */

/**
 * Teto de pixels da ENTRADA do sharp (40 MP; o padrão dele é ~268 MP). Uma foto de celular tem
 * 12–50 MP... 50 MP é raro e passa de 40: acima disso a imagem é recusada. Sem o teto, um PNG
 * pequeno em bytes (ex.: 20000×20000 de uma cor) descomprime para gigabytes e trava o servidor.
 */
export const MAX_INPUT_PIXELS = 40_000_000;

/** Mensagem quando a imagem passa de `MAX_INPUT_PIXELS`. */
export const IMAGE_TOO_LARGE_MESSAGE =
  'Essa imagem tem resolução grande demais (máximo 40 megapixels). Reduza o tamanho e envie de novo.';

/** O sharp recusou pelo `limitInputPixels` (mensagem dele: "Input image exceeds pixel limit"). */
function isPixelLimitError(error: unknown): boolean {
  return error instanceof Error && /pixel limit/i.test(error.message);
}

const SUPPORTED = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif']);

export type OptimizedImage = {
  buffer: Buffer;
  mimeType: string;
  width: number | null;
  height: number | null;
  optimized: boolean;
  /** `true` quando não otimizou porque passou de `MAX_INPUT_PIXELS`. */
  tooLarge?: boolean;
};

export function isOptimizableImage(mimeType?: string | null): boolean {
  return !!mimeType && SUPPORTED.has(mimeType.toLowerCase());
}

/** Otimiza; se o formato não for suportado ou o sharp falhar, devolve o original intacto. */
export async function optimizeImage(
  input: Buffer,
  mimeType: string | null,
  preset: ImagePreset | ImagePresetConfig = 'default'
): Promise<OptimizedImage> {
  const original: OptimizedImage = {
    buffer: input,
    mimeType: mimeType ?? 'application/octet-stream',
    width: null,
    height: null,
    optimized: false,
  };
  if (!isOptimizableImage(mimeType)) return original;

  const cfg = typeof preset === 'string' ? IMAGE_PRESETS[preset] : preset;
  try {
    const { data, info } = await sharp(input, { animated: false, limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize(cfg.width, cfg.height, { fit: cfg.fit, withoutEnlargement: cfg.fit === 'inside' })
      .webp({ quality: cfg.quality, effort: 4 })
      .toBuffer({ resolveWithObject: true });
    return {
      buffer: data,
      mimeType: 'image/webp',
      width: info.width,
      height: info.height,
      optimized: true,
    };
  } catch (error) {
    if (isPixelLimitError(error)) return { ...original, tooLarge: true };
    console.error('[image] optimize_failed', error instanceof Error ? error.message : error);
    return original;
  }
}

/** Mensagem para o usuário quando a foto não dá para ler/limpar (HEIC sem decodificador, TIFF,
 * BMP, arquivo corrompido ou com MIME falso). */
export const IMAGE_UNREADABLE_MESSAGE = 'Não conseguimos ler essa foto. Envie em JPG ou PNG.';

/**
 * Só tira os metadados (EXIF com GPS, XMP, IPTC, comentários), sem redimensionar nem mudar o
 * formato: o sharp regrava a imagem e, sem `keepMetadata`/`withMetadata`, não copia nada disso.
 * Usado quando o cliente pede `optimizeImages=false` (GIF animado continua animado). Devolve
 * `null` se o formato não for suportado ou o sharp não conseguir ler — quem chama recusa.
 */
export async function stripImageMetadata(
  input: Buffer,
  mimeType: string | null
): Promise<OptimizedImage | null> {
  if (!isOptimizableImage(mimeType)) return null;
  const mime = (mimeType as string).toLowerCase();
  try {
    const animated = mime === 'image/gif' || mime === 'image/webp';
    let pipeline = sharp(input, { animated, limitInputPixels: MAX_INPUT_PIXELS }).rotate();
    if (mime === 'image/jpeg') pipeline = pipeline.jpeg({ quality: 90, mozjpeg: true });
    else if (mime === 'image/png') pipeline = pipeline.png();
    else if (mime === 'image/webp') pipeline = pipeline.webp({ quality: 90 });
    else if (mime === 'image/avif') pipeline = pipeline.avif({ quality: 70 });
    else pipeline = pipeline.gif();
    const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
    return {
      buffer: data,
      mimeType: mime,
      width: info.width,
      height: info.pageHeight ?? info.height,
      optimized: true,
    };
  } catch (error) {
    if (isPixelLimitError(error)) return null;
    console.error('[image] strip_failed', error instanceof Error ? error.message : error);
    return null;
  }
}

export type OptimizedImageWithThumbnail = {
  image: OptimizedImage;
  /** `null` quando a imagem já cabe na miniatura (a rota `?size=thumb` devolve a própria) ou não
   * deu pra otimizar. */
  thumb: OptimizedImage | null;
};

/** Versão grande (pelo `preset`) + miniatura (pelo `thumbPreset`, o do projeto em
 * `images.thumbPreset`), as duas em WebP. A miniatura sai da versão grande já otimizada (menos
 * trabalho que reprocessar o original) e só é gerada se a imagem for maior que ela. */
export async function optimizeImageWithThumbnail(
  input: Buffer,
  mimeType: string | null,
  preset: ImagePreset = 'default',
  thumbPreset: ThumbPresetConfig = resolveThumbPreset()
): Promise<OptimizedImageWithThumbnail> {
  const image = await optimizeImage(input, mimeType, preset);
  if (!image.optimized || !needsThumbnail(image.width, image.height, thumbPreset.side)) {
    return { image, thumb: null };
  }
  const thumb = await optimizeImage(image.buffer, image.mimeType, {
    width: thumbPreset.side,
    height: thumbPreset.side,
    fit: 'inside',
    quality: thumbPreset.quality,
  });
  return { image, thumb: thumb.optimized ? thumb : null };
}

/**
 * `POST` multipart `{ file, preset? }` → a imagem otimizada (WebP) no corpo da resposta.
 * Um projeto liga em `src/app/api/images/optimize/route.ts`:
 * `export const POST = createImageOptimizeHandler({ maxFileSizeMb: 20 })`.
 */
/** Limite por usuário da API de otimização: cada chamada é CPU do sharp. */
export const OPTIMIZE_RATE_MAX = 30;
export const OPTIMIZE_RATE_WINDOW_MS = 5 * 60 * 1000;

export function createImageOptimizeHandler(
  options: { maxFileSizeMb?: number; requireAuth?: boolean } = {}
) {
  const maxBytes = (options.maxFileSizeMb ?? 20) * 1024 * 1024;
  const requireAuth = options.requireAuth ?? true;
  return async function POST(request: Request): Promise<Response> {
    // Processar imagem custa CPU: por padrão só para quem está logado.
    const session = await getSession();
    if (requireAuth && !session) {
      return Response.json({ message: 'Entre na sua conta.' }, { status: 401 });
    }
    // Freio por usuário (em memória, por instância). Sem login (requireAuth: false), por IP.
    const who = session?.user_id ?? `ip:${trustedClientIp(request)}`;
    if (!checkRateLimit(`image-optimize:${who}`, OPTIMIZE_RATE_MAX, OPTIMIZE_RATE_WINDOW_MS)) {
      return Response.json(
        { message: 'Muitas imagens em pouco tempo. Aguarde alguns minutos e tente de novo.' },
        { status: 429 }
      );
    }
    const form = await request.formData().catch(() => null);
    const file = form?.get('file');
    if (!(file instanceof File)) {
      return Response.json({ message: 'Envie a imagem no campo "file".' }, { status: 400 });
    }
    if (file.size > maxBytes) {
      return Response.json({ message: 'Imagem acima do limite.' }, { status: 413 });
    }
    if (!isOptimizableImage(file.type)) {
      return Response.json({ message: 'Use JPEG, PNG, WebP, AVIF ou GIF.' }, { status: 415 });
    }
    const presetRaw = String(form?.get('preset') ?? 'default');
    const preset = (presetRaw in IMAGE_PRESETS ? presetRaw : 'default') as ImagePreset;
    const out = await optimizeImage(Buffer.from(await file.arrayBuffer()), file.type, preset);
    if (out.tooLarge) {
      return Response.json({ message: IMAGE_TOO_LARGE_MESSAGE }, { status: 413 });
    }
    // O sharp não leu: não devolve o original (ele ainda teria os metadados, GPS incluso).
    if (!out.optimized) {
      return Response.json({ message: IMAGE_UNREADABLE_MESSAGE }, { status: 422 });
    }
    return new Response(new Uint8Array(out.buffer), {
      headers: {
        'Content-Type': out.mimeType,
        'X-Image-Width': String(out.width ?? ''),
        'X-Image-Height': String(out.height ?? ''),
        'X-Image-Original-Bytes': String(file.size),
      },
    });
  };
}
