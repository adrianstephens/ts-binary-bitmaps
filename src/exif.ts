// The orientation (1 to 8, as TIFF's and EXIF's Orientation tag has it) that a block of EXIF says a picture is to be shown in, if it does:
// `data` is a TIFF structure, as a PNG's eXIf chunk and a TIFF's own header are, or one that begins with the "Exif\0\0" a JPEG's APP1
// and some WebPs put before it
export function exifOrientation(data: Uint8Array): number | undefined {
	const start = data.length >= 6 && data[0] === 0x45 && data[1] === 0x78 && data[2] === 0x69 && data[3] === 0x66 && data[4] === 0 && data[5] === 0 ? 6 : 0;
	if (data.length < start + 8)
		return undefined;
	const be = data[start] === 0x4D;
	if (!be && data[start] !== 0x49)
		return undefined;
	const view	= new DataView(data.buffer, data.byteOffset + start, data.length - start);
	if (view.getUint16(2, !be) !== 42)
		return undefined;
	const at	= view.getUint32(4, !be);
	if (at + 2 > view.byteLength)
		return undefined;
	const n		= view.getUint16(at, !be);
	for (let i = 0; i < n && at + 2 + (i + 1) * 12 <= view.byteLength; i++) {
		const e = at + 2 + i * 12;
		if (view.getUint16(e, !be) === 0x0112) {
			const value = view.getUint16(e + 8, !be);	// (a short, held in the entry itself)
			return value >= 1 && value <= 8 ? value : undefined;
		}
	}
	return undefined;
}
