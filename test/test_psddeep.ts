import {readFileSync} from 'fs';
import {PSD, PlaneName} from '../dist/index';

// Each fixture in psd/ (made by psd/make.py, checked there with psd-tools) gives exactly its samples at 8, 16 and 32 bits,
// raw, RLE, zip and zip with prediction: the merged image, and its one layer (whose alpha is its transparency channel)

const only = process.argv[2];

(async () => {
	const dir = `${__dirname}/psd`;
	const manifest: Record<string, {width: number, height: number, channels: number, depth: number}> = JSON.parse(readFileSync(`${dir}/manifest.json`, 'utf8'));
	let failed = 0;

	for (const [name, {width, height, channels, depth}] of Object.entries(manifest)) {
		if (only && name !== only)
			continue;
		const ref		= readFileSync(`${dir}/${name}.ref`);
		const buffer	= ref.buffer.slice(ref.byteOffset, ref.byteOffset + ref.byteLength);
		const array		= depth === 8 ? Uint8Array : depth === 16 ? Uint16Array : Float32Array;
		const expected	= new array(buffer);
		const plane		= (['Y', '', 'RGB', 'RGBA'] as PlaneName[])[channels - 1];
		const errors: string[] = [];
		const compare = (what: string, got: {width: number, height: number, pixels: ArrayLike<number>}) => {
			let at = -1;
			for (let i = 0; i < expected.length && at < 0; i++)
				if (got.pixels[i] !== expected[i])
					at = i;
			if (got.width !== width || got.height !== height || got.pixels.length !== expected.length || at >= 0)
				errors.push(`${what} differs at ${at}: ${got.pixels[at]} vs ${expected[at]} (${got.width}x${got.height}, ${got.pixels.length})`);
		};
		try {
			const psd	= await PSD.load(new Uint8Array(readFileSync(`${dir}/${name}.psd`)));
			const first	= Object.values(psd.planes)[0];
			if (first?.array !== (depth === 8 ? undefined : array) || !!first?.linear !== (depth === 32))
				errors.push(`plane ${first?.array?.name} linear ${first?.linear}`);
			compare('merged', await psd.getPixels({plane, array}));
			compare('layer', await psd.getPixels({plane, array, layer: 0}));
			if (!((await psd.getPixels({plane})).pixels instanceof Uint8Array))
				errors.push('not bytes by default');
		} catch (e) {
			errors.push(String(e));
		}
		console.log(`${errors.length ? 'FAIL' : 'ok  '} ${name}${errors.length ? ': ' + errors.join('; ') : ''}`);
		failed += +!!errors.length;
	}
	process.exitCode = failed ? 1 : 0;
})();
