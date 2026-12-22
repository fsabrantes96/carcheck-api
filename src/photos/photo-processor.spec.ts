import sharp from 'sharp';
import {
  gif,
  hasGpsBlock,
  jpeg,
  jpegWithGps,
  jpegWithSosWarning,
  png,
  transparentPng,
  webp,
} from '../../test/support/images.js';
import { PhotoProcessor } from './photo-processor.js';

// Espião sobre o sharp de verdade, para saber o que chegou a ele.
const sharpSpy = vi.hoisted(() => ({ calls: [] as unknown[] }));
vi.mock('sharp', async (importOriginal) => {
  const actual = await importOriginal<{ default: typeof sharp }>();
  const spy = (...args: Parameters<typeof sharp>) => {
    sharpSpy.calls.push(args[0]);
    return actual.default(...args);
  };
  return { default: Object.assign(spy, actual.default) };
});

const INVALID_PHOTO = { response: { code: 'INVALID_PHOTO' } };

/** Começa como JPEG, mas o resto é lixo. */
const corrupted = () =>
  Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200, 7)]);

async function sizeOf(data: Buffer) {
  expect(data.length).toBeGreaterThan(0);
  const { format, width, height } = await sharp(data).metadata();
  return { format, width, height };
}

describe('PhotoProcessor', () => {
  let processor: PhotoProcessor;

  beforeEach(() => {
    processor = new PhotoProcessor();
  });

  it.each([
    ['JPEG', jpeg],
    ['PNG', png],
    ['WebP', webp],
  ])('aceita %s e devolve as duas versões em WebP', async (_nome, image) => {
    const out = await processor.process(await image(32, 24));

    expect((await sizeOf(out.full)).format).toBe('webp');
    expect((await sizeOf(out.card)).format).toBe('webp');
  });

  it('recusa SVG, GIF, HEIC e texto com INVALID_PHOTO, sem entregá-los ao sharp', async () => {
    const inputs = [
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>',
      ),
      await gif(10, 10),
      Buffer.from('\0\0\0\x18ftypheic\0\0\0\0heicmif1', 'latin1'),
      Buffer.from('isto não é uma imagem'),
    ];
    sharpSpy.calls.length = 0;

    for (const input of inputs) {
      await expect(processor.process(input)).rejects.toMatchObject(
        INVALID_PHOTO,
      );
    }
    expect(sharpSpy.calls).toEqual([]);
  });

  // Controle do teste acima: sem o espião no lugar, a lista ficaria vazia.
  it('entrega ao sharp a imagem válida, que o espião registra', async () => {
    const input = await jpeg(32, 24);
    sharpSpy.calls.length = 0;

    await processor.process(input);

    expect(sharpSpy.calls).toContain(input);
  });

  it('processa no máximo 2 imagens ao mesmo tempo, e todas terminam', async () => {
    let running = 0;
    let peak = 0;
    const release: (() => void)[] = [];
    vi.spyOn(
      processor as unknown as { encode: () => Promise<unknown> },
      'encode',
    ).mockImplementation(async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise<void>((resolve) => release.push(resolve));
      running--;
      return {};
    });
    const input = Buffer.from([0xff, 0xd8, 0xff]);

    const all = Array.from({ length: 5 }, () => processor.process(input));

    expect(release).toHaveLength(2);
    for (let finished = 0; finished < all.length; finished++) {
      release[finished]!();
      // Esvazia as microtarefas: a próxima da fila começa antes de seguir.
      await new Promise((resolve) => setImmediate(resolve));
    }
    await Promise.all(all);
    expect(release).toHaveLength(5);
    expect(peak).toBe(2);
  });

  it('recusa uma imagem truncada com INVALID_PHOTO', async () => {
    const whole = await jpeg(400, 300);

    await expect(
      processor.process(whole.subarray(0, Math.floor(whole.length / 2))),
    ).rejects.toMatchObject(INVALID_PHOTO);
  });

  it('aceita um JPEG que só gera aviso no cabeçalho', async () => {
    const input = await jpegWithSosWarning(800, 600);
    await expect(
      sharp(input, { failOn: 'warning' }).raw().toBuffer(),
    ).rejects.toThrow('Invalid SOS parameters');

    const processing = processor.process(input);

    await expect(processing).resolves.toMatchObject({
      width: 800,
      height: 600,
    });
    const out = await processing;
    expect(await sizeOf(out.full)).toEqual({
      format: 'webp',
      width: 800,
      height: 600,
    });
    expect(await sizeOf(out.card)).toEqual({
      format: 'webp',
      width: 640,
      height: 480,
    });
  });

  it('recusa uma imagem acima de 50 milhões de pixels com INVALID_PHOTO', async () => {
    const huge = await png(10_000, 5_001);

    await expect(processor.process(huge)).rejects.toMatchObject(INVALID_PHOTO);
  }, 30_000);

  it('limita a full ao lado maior de 1600 e a card à largura de 640', async () => {
    const out = await processor.process(await jpeg(4000, 3000));

    expect(await sizeOf(out.full)).toMatchObject({
      width: 1600,
      height: 1200,
    });
    expect(await sizeOf(out.card)).toMatchObject({ width: 640, height: 480 });
    expect([out.width, out.height]).toEqual([1600, 1200]);
  });

  it('não amplia uma imagem pequena', async () => {
    const out = await processor.process(await jpeg(300, 200));

    expect(await sizeOf(out.full)).toMatchObject({ width: 300, height: 200 });
    expect(await sizeOf(out.card)).toMatchObject({ width: 300, height: 200 });
  });

  it('aplica a orientação do EXIF', async () => {
    const input = await jpegWithGps(1600, 800);
    expect((await sharp(input).metadata()).orientation).toBe(6);

    const out = await processor.process(input);

    expect(await sizeOf(out.full)).toMatchObject({ width: 800, height: 1600 });
    expect([out.width, out.height]).toEqual([800, 1600]);
  });

  it('pinta a transparência de branco', async () => {
    const out = await processor.process(await transparentPng(16, 16));

    expect(out.full.length).toBeGreaterThan(0);
    const pixels = await sharp(out.full).removeAlpha().raw().toBuffer();
    expect([...pixels.subarray(0, 3)]).toEqual([255, 255, 255]);
  });

  it('não deixa passar EXIF, GPS nem XMP', async () => {
    const input = await jpegWithGps(1600, 1200);
    const before = await sharp(input).metadata();
    expect(before.orientation).toBe(6);
    expect(before.exif?.includes('CarCheckCam')).toBe(true);
    expect(hasGpsBlock(before.exif!)).toBe(true);
    expect(before.xmp?.includes('CarCheckCam')).toBe(true);

    const out = await processor.process(input);

    for (const data of [out.full, out.card]) {
      expect(data.length).toBeGreaterThan(0);
      const after = await sharp(data).metadata();
      expect([after.exif, after.xmp, after.iptc, after.orientation]).toEqual([
        undefined,
        undefined,
        undefined,
        undefined,
      ]);
    }
  });

  it('imagens corrompidas não impedem o processamento da próxima imagem válida', async () => {
    for (let i = 0; i < 3; i++) {
      await expect(processor.process(corrupted())).rejects.toMatchObject(
        INVALID_PHOTO,
      );
    }

    const next = processor.process(await jpeg(32, 24)).then(() => 'processou');
    const stuck = new Promise((resolve) =>
      setTimeout(() => resolve('travou'), 3000),
    );

    expect(await Promise.race([next, stuck])).toBe('processou');
  });
});
