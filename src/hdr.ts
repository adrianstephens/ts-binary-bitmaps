import {Image, linearPixels} from './common.js';

// Radiance HDR (.hdr, .pic): a text header, then scanlines of RGBE pixels (a shared exponent for three 8-bit mantissas),
// flat, in old run lengths or in new per-channel ones; read as linear floats (rgbe.c's: a mantissa m is m * 2^(e - 136))

// the orientations a resolution line can give: the first axis (rows) then the second, each signed
const ORIENTATION = /^([-+])([XY]) (\d+) ([-+])([XY]) (\d+)$/;

function header(data: Uint8Array) {
	let at = 0;
	const line = () => {
		const end = data.indexOf(10, at);
		if (end < 0)
			throw new Error('Radiance HDR header has no end');
		const text = new TextDecoder().decode(data.subarray(at, end));
		at = end + 1;
		return text;
	};
	const magic = line();
	if (!magic.startsWith('#?'))
		throw new Error('Not a Radiance HDR file');
	const vars: Record<string, string> = {};
	for (let text = line(); text; text = line()) {
		const eq = text.indexOf('=');
		if (eq > 0 && !text.startsWith('#'))
			vars[text.slice(0, eq).trim()] = text.slice(eq + 1).trim();
	}
	const m = ORIENTATION.exec(line().trim());
	if (!m)
		throw new Error('Radiance HDR has no resolution line');
	return {vars, at, rows: {flip: m[1] === '+', axis: m[2], n: +m[3]}, cols: {flip: m[4] === '-', axis: m[5], n: +m[6]}};
}

// a scanline of `width` RGBE pixels from `at`, and where the next one starts
function scanline(data: Uint8Array, at: number, width: number, out: Uint8Array) {
	if (width >= 8 && width < 32768 && data[at] === 2 && data[at + 1] === 2 && ((data[at + 2] << 8) | data[at + 3]) === width) {
		at += 4;
		for (let c = 0; c < 4; c++) {
			for (let x = 0; x < width;) {
				const n = data[at++];
				if (n > 128) {
					const v = data[at++];
					for (const end = x + n - 128; x < end; x++)
						out[x * 4 + c] = v;
				} else {
					if (!n)
						throw new Error('Radiance HDR scanline has an empty run');
					for (const end = x + n; x < end; x++)
						out[x * 4 + c] = data[at++];
				}
			}
		}
		return at;
	}
	// flat, with old run lengths: a pixel of 1, 1, 1, n repeats the one before n << shift times, the shift growing with each such in a row
	for (let x = 0, shift = 0; x < width; at += 4) {
		if (data[at] === 1 && data[at + 1] === 1 && data[at + 2] === 1) {
			if (!x)
				throw new Error('Radiance HDR scanline repeats before a pixel');
			for (let n = data[at + 3] << shift; n > 0 && x < width; n--, x++)
				out.copyWithin(x * 4, x * 4 - 4, x * 4);
			shift += 8;
		} else {
			out.set(data.subarray(at, at + 4), x++ * 4);
			shift = 0;
		}
	}
	return at;
}

// XYZ (CIE, E white as Radiance's xyze is) to linear sRGB
const XYZ_RGB = [3.2404542, -1.5371385, -0.4985314, -0.9692660, 1.8760108, 0.0415560, 0.0556434, -0.2040259, 1.0572252];

export class HDR extends Image {
	exposure?: number;	// what the pixels were multiplied by (they are given as stored)

	static check(data: Uint8Array): boolean {
		return data[0] === 0x23 && data[1] === 0x3f && /^#\?(RADIANCE|RGBE)/.test(new TextDecoder().decode(data.subarray(0, 12)));
	}

	static load(data: Uint8Array): HDR {
		const {vars, at, rows, cols} = header(data);
		const xyz = vars.FORMAT === '32-bit_rle_xyze';
		if (vars.FORMAT && !xyz && vars.FORMAT !== '32-bit_rle_rgbe')
			throw new Error(`Unsupported Radiance HDR format ${vars.FORMAT}`);
		const width = rows.axis === 'Y' ? cols.n : rows.n, height = rows.axis === 'Y' ? rows.n : cols.n;

		const pixels = async () => {
			const out = new Float32Array(width * height * 3), line = new Uint8Array(cols.n * 4);
			for (let r = 0, p = at; r < rows.n; r++) {
				p = scanline(data, p, cols.n, line);
				for (let c = 0; c < cols.n; c++) {
					const e = line[c * 4 + 3], f = e ? 2 ** (e - 136) : 0;
					const [x, y] = rows.axis === 'Y'
						? [cols.flip ? cols.n - 1 - c : c, rows.flip ? rows.n - 1 - r : r]
						: [rows.flip ? rows.n - 1 - r : r, cols.flip ? cols.n - 1 - c : c];
					const o = (y * width + x) * 3, [a, b, d] = [line[c * 4] * f, line[c * 4 + 1] * f, line[c * 4 + 2] * f];
					if (xyz) {
						out[o]		= XYZ_RGB[0] * a + XYZ_RGB[1] * b + XYZ_RGB[2] * d;
						out[o + 1]	= XYZ_RGB[3] * a + XYZ_RGB[4] * b + XYZ_RGB[5] * d;
						out[o + 2]	= XYZ_RGB[6] * a + XYZ_RGB[7] * b + XYZ_RGB[8] * d;
					} else {
						out[o] = a;
						out[o + 1] = b;
						out[o + 2] = d;
					}
				}
			}
			return out;
		};
		const image = new HDR('2d', width, height, {RGB: {width, height, array: Float32Array, linear: true, getPixels: pixels}});
		if (vars.EXPOSURE)
			image.exposure = +vars.EXPOSURE;
		return image;
	}

	// The image's colour in linear light (taken from sRGB unless it is linear already), its scanlines in new run lengths
	static async save(image: Image): Promise<Uint8Array> {
		const {width, height, pixels} = await linearPixels(image, 'RGB');
		const head = new TextEncoder().encode(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`);
		const out: Uint8Array[] = [head], rgbe = new Uint8Array(width * 4);
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const o = (y * width + x) * 3, r = Math.max(0, pixels[o]), g = Math.max(0, pixels[o + 1]), b = Math.max(0, pixels[o + 2]);
				const v = Math.max(r, g, b);
				if (!(v >= 1e-32) || !Number.isFinite(v)) {
					rgbe.fill(0, x * 4, x * 4 + 4);
					continue;
				}
				const e = Math.floor(Math.log2(v)) + 1, scale = 256 / 2 ** e;
				// (frexp's exponent: v / 2^e is in [0.5, 1), which floating error can push to 1)
				const [ee, s] = v * scale >= 256 ? [e + 1, scale / 2] : [e, scale];
				rgbe.set([r * s, g * s, b * s, ee + 128], x * 4);
			}
			out.push(width >= 8 && width < 32768 ? runs(rgbe, width) : rgbe.slice());
		}
		const total = out.reduce((n, a) => n + a.length, 0), file = new Uint8Array(total);
		out.reduce((at, a) => (file.set(a, at), at + a.length), 0);
		return file;
	}
}

// a scanline's channels each in new run lengths: runs of 4 or more as runs, the rest in literal stretches of up to 128
function runs(rgbe: Uint8Array, width: number) {
	const out = [2, 2, width >> 8, width & 255];
	for (let c = 0; c < 4; c++) {
		const at = (x: number) => rgbe[x * 4 + c];
		for (let x = 0; x < width;) {
			let run = 1;
			while (x + run < width && run < 127 && at(x + run) === at(x))
				run++;
			if (run >= 4) {
				out.push(128 + run, at(x));
				x += run;
				continue;
			}
			let n = 0;
			while (x + n < width && n < 128) {
				let ahead = 1;
				while (x + n + ahead < width && ahead < 4 && at(x + n + ahead) === at(x + n))
					ahead++;
				if (ahead >= 4)
					break;
				n++;
			}
			out.push(n);
			for (let i = 0; i < n; i++)
				out.push(at(x + i));
			x += n;
		}
	}
	return Uint8Array.from(out);
}
