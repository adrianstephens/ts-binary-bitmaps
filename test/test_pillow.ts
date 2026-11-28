import * as assert from 'assert';
import { readFileSync } from 'fs';
import { GIF, JPEG, PNG, TIFF } from '../dist/index';

// Files from another encoder (Pillow's: pillow/make.py makes them), where its bits are laid out as ours might not be

const file	= (name: string) => new Uint8Array(readFileSync(`${__dirname}/pillow/${name}`));
const rgba	= async (image: {getPixels(options: {plane: 'RGBA'}): Promise<{pixels: ArrayLike<number>}>}) => Array.from((await image.getPixels({plane: 'RGBA'})).pixels);

(async () => {
	// restart markers change nothing in what is decoded: the same coefficients without them give the same pixels
	for (const name of ['restart', 'restart-grey']) {
		assert.deepEqual(await rgba(JPEG.load(file(`${name}.jpg`))), await rgba(JPEG.load(file(`no${name}.jpg`))), name);
		console.log(`ok   ${name}.jpg`);
	}

	// LZW codes from the high bit (TIFF) and from the low bit (GIF), as Pillow decodes them
	for (const [name, format] of [['lzw.tif', TIFF], ['lzw.gif', GIF]] as const) {
		assert.deepEqual(await rgba(format.load(file(name))), await rgba(await PNG.load(file(`${name}.png`))), name);
		console.log(`ok   ${name}`);
	}
})().catch(error => {
	console.error(`FAIL ${error.message}`);
	process.exitCode = 1;
});
