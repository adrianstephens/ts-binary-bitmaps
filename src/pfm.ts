import {Image, linearPixels} from './common.js';

// Portable float map (.pfm): 'PF' (colour) or 'Pf' (grey), the size, then a scale whose sign is the byte order (negative,
// little-endian), then rows of 32-bit floats from the bottom up; read as linear floats

export class PFM extends Image {
	static check(data: Uint8Array): boolean {
		return data[0] === 0x50 && (data[1] === 0x46 || data[1] === 0x66) && (data[2] === 0x0a || data[2] === 0x20 || data[2] === 0x0d);
	}

	static load(data: Uint8Array): PFM {
		// three whitespace-separated header tokens after the magic, the last followed by a single whitespace byte
		const text = new TextDecoder('latin1').decode(data.subarray(0, Math.min(data.length, 256)));
		const m = /^(P[Ff])\s+(\d+)\s+(\d+)\s+([-+0-9.eE]+)\s/.exec(text);
		if (!m)
			throw new Error('Not a PFM file');
		const colour = m[1] === 'PF', width = +m[2], height = +m[3], le = +m[4] < 0, n = colour ? 3 : 1;
		const view = new DataView(data.buffer, data.byteOffset + m[0].length, width * height * n * 4);
		const pixels = async () => {
			const out = new Float32Array(width * height * n);
			for (let y = 0; y < height; y++)
				for (let i = 0, o = (height - 1 - y) * width * n, s = y * width * n * 4; i < width * n; i++)
					out[o + i] = view.getFloat32(s + i * 4, le);
			return out;
		};
		return new PFM('2d', width, height, {[colour ? 'RGB' : 'Y']: {width, height, array: Float32Array, linear: true, getPixels: pixels}});
	}

	// The image as linear floats (taken from sRGB unless linear already): grey if it is all grey, else colour; little-endian
	static async save(image: Image): Promise<Uint8Array> {
		const grey = Object.keys(image.planes).every(n => n === 'Y' || n === 'V' || n === 'A' || n === 'YA');
		const {width, height, pixels} = await linearPixels(image, grey ? 'Y' : 'RGB');
		const n = grey ? 1 : 3, head = new TextEncoder().encode(`${grey ? 'Pf' : 'PF'}\n${width} ${height}\n-1.0\n`);
		const out = new Uint8Array(head.length + pixels.length * 4), view = new DataView(out.buffer, head.length);
		out.set(head);
		for (let y = 0; y < height; y++)
			for (let i = 0, s = (height - 1 - y) * width * n, o = y * width * n * 4; i < width * n; i++)
				view.setFloat32(o + i * 4, pixels[s + i], true);
		return out;
	}
}
