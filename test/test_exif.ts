import * as fs from 'fs';
import {JPEG} from '../dist/index';
import {exifOrientation} from '../dist/exif';

// A file's EXIF orientation is read, from a JPEG's APP1 (either byte order, with the "Exif" prefix) and from a bare TIFF structure
// (a PNG's eXIf); none, or a value that is not 1 to 8, gives none

let failed = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failed++; };

function tiff(be: boolean, orientation: number) {
	const b = new Uint8Array(8 + 2 + 12 + 4), v = new DataView(b.buffer), le = !be;
	b.set([be ? 0x4D : 0x49, be ? 0x4D : 0x49]);
	v.setUint16(2, 42, le); v.setUint32(4, 8, le);
	v.setUint16(8, 1, le);
	v.setUint16(10, 0x0112, le); v.setUint16(12, 3, le); v.setUint32(14, 1, le); v.setUint16(18, orientation, le);
	return b;
}
const withExif = (jpeg: Uint8Array, t: Uint8Array) => {
	const body = Uint8Array.of(0x45, 0x78, 0x69, 0x66, 0, 0, ...t), len = body.length + 2;
	return Uint8Array.of(...jpeg.subarray(0, 2), 0xFF, 0xE1, len >> 8, len & 255, ...body, ...jpeg.subarray(2));
};

const jpg = new Uint8Array(fs.readFileSync(__dirname + '/test.jpg'));
check(JPEG.load(jpg).orientation === undefined, 'a JPEG with no EXIF has no orientation');
for (const be of [false, true])
	for (const o of [2, 6, 8])
		check(JPEG.load(withExif(jpg, tiff(be, o))).orientation === o, `JPEG, ${be ? 'big' : 'little'} endian, orientation ${o}`);
check(exifOrientation(tiff(false, 3)) === 3, 'a bare TIFF structure');
check(exifOrientation(tiff(false, 9)) === undefined, 'orientation 9 is none');
check(exifOrientation(Uint8Array.of(1, 2, 3)) === undefined, 'junk is none');
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
