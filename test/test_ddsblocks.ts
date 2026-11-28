import {DDS, BlockTexture, BlockFormat} from '../dist/index';

// A texture's blocks written by DDS.saveBlocks read back by DDS.load as the same blocks (DDS.blocks): one picture with levels of
// mipmaps, a cube's faces, an array's layers and a volume's slices (each level of a volume with half the slices); under the legacy
// header's FourCC where it has one for the format, else DX10's (sRGB, BC6H and BC7, arrays); and the legacy BC1 blocks still decode here.
// Sizes that are not multiples of 4 have levels halved and rounded down, as D3D's are, each in whole blocks. A file with fewer levels
// than its header says gives those it has.

let failed = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failed++; };

const level	= (size: number, i: number) => Math.max(1, size >> i);
const blocks = (size: number) => (size + 3) >> 2;

// every level of a texture, of bytes that say where they are (so that one put in the wrong place is seen)
function texture(type: BlockTexture['type'], width: number, height: number, depth: number, format: BlockFormat, levels: number): BlockTexture {
	const bytes = /^BC[14]_/.test(format) ? 8 : 16;
	const mips = Array.from({length: levels}, (_, i) => {
		const layers = type === '3d' ? level(depth, i) : depth;
		return Uint8Array.from({length: blocks(level(width, i)) * blocks(level(height, i)) * bytes * layers}, (_, j) => (j * 7 + i * 31 + 1) & 255);
	});
	return {type, width, height, depth, format, mips};
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);
const fourCC = (file: Uint8Array) => String.fromCharCode(...file.subarray(84, 88));

for (const [name, t, header] of [
	['BC1 with levels',		texture('2d', 37, 22, 1, 'BC1_UNORM', 6), 'DXT1'],
	['BC3 cube',			texture('cube', 16, 16, 6, 'BC3_UNORM', 5), 'DXT5'],
	['BC4',					texture('2d', 9, 5, 1, 'BC4_UNORM', 1), 'ATI1'],
	['BC5',					texture('2d', 9, 5, 1, 'BC5_UNORM', 1), 'ATI2'],
	['BC7 array',			texture('2d-array', 20, 12, 3, 'BC7_UNORM', 3), 'DX10'],
	['BC7 cube',			texture('cube', 8, 8, 6, 'BC7_UNORM', 2), 'DX10'],
	['BC7 sRGB',			texture('2d', 8, 8, 1, 'BC7_UNORM_SRGB', 4), 'DX10'],
	['BC6H volume',			texture('3d', 8, 8, 4, 'BC6H_UF16', 4), 'DX10'],
	['BC1 volume',			texture('3d', 12, 8, 5, 'BC1_UNORM', 2), 'DXT1'],
] as const) {
	const file	= DDS.saveBlocks(t);
	const dds	= DDS.load(file), back = dds.blocks;
	check(fourCC(file) === header, `${name}: written under ${fourCC(file)}`);
	check(!!back && back.format === t.format && back.type === t.type && back.width === t.width && back.height === t.height && back.depth === t.depth
		&& back.mips.length === t.mips.length && back.mips.every((m, i) => same(m, t.mips[i])),
		`${name}: read back the same (${back?.format} ${back?.type} ${back?.width}x${back?.height}x${back?.depth}, ${back?.mips.map(m => m.length)} for ${t.mips.map(m => m.length)})`);
}

(async () => {
	// BC1 of one colour, pure red (0xf800, both endpoints): every pixel red
	const red = new Uint8Array(8);
	red.set([0x00, 0xf8, 0x00, 0xf8]);
	const pixels = (await DDS.load(DDS.saveBlocks({type: '2d', width: 4, height: 4, depth: 1, format: 'BC1_UNORM', mips: [red]})).getPixels({plane: 'RGBA'})).pixels;
	check(Array.from({length: 16}, (_, i) => [...pixels.subarray(i * 4, i * 4 + 4)].join()).every(p => p === '255,0,0,255'), `BC1 still decodes here (${[...pixels.subarray(0, 4)]})`);

	// a file with fewer levels than its header says (as some writers make them): those it has, each face's own
	const short = DDS.saveBlocks(texture('cube', 16, 16, 6, 'BC1_UNORM', 3));
	new DataView(short.buffer, short.byteOffset).setUint32(28, 5, true);
	const logged: unknown[] = [], log = console.log;
	console.log = (...a: unknown[]) => logged.push(a);
	const cut = DDS.load(short).blocks;
	console.log = log;
	check(cut?.mips.length === 3 && cut.mips.every((m, i) => same(m, texture('cube', 16, 16, 6, 'BC1_UNORM', 3).mips[i])) && !logged.length, `a file of fewer levels than it says reads those it has (${cut?.mips.length}${logged.length ? `; ${logged}` : ''})`);

	// BC7 is kept, not decoded here
	const bc7 = DDS.load(DDS.saveBlocks(texture('2d', 4, 4, 1, 'BC7_UNORM', 1)));
	const refused = await bc7.getPixels({plane: 'RGBA'}).then(() => '', e => String(e));
	check(refused.includes('not decoded here') && bc7.blocks?.format === 'BC7_UNORM', `BC7 loads with its blocks, and is not decoded here (${refused})`);

	console.log(failed ? `${failed} failed` : 'all passed');
	process.exit(failed ? 1 : 0);
})();
