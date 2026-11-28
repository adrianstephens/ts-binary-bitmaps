import * as bin from '@isopodlabs/binary';
import {Image, Options, Samples, SamplesConstructor, Window, range, sampleMax, windowed} from './common.js';
export type {Window};

//-----------------------------------------------------------------------------
// data sets
//-----------------------------------------------------------------------------

const UNDEFINED		= 0xffffffff;		// the length of a sequence or item that ends at its delimiter
const ITEM			= 0xfffee000;

// The tags read here, with their VRs (which an implicit VR file does not give)
export const Tag = {
	TransferSyntaxUID:			{tag: 0x00020010, vr: 'UI'},
	OffsetOfFirstRecord:		{tag: 0x00041200, vr: 'UL'},
	DirectoryRecordSequence:	{tag: 0x00041220, vr: 'SQ'},
	NextRecordOffset:			{tag: 0x00041400, vr: 'UL'},
	LowerLevelOffset:			{tag: 0x00041420, vr: 'UL'},
	DirectoryRecordType:		{tag: 0x00041430, vr: 'CS'},
	ReferencedFileID:			{tag: 0x00041500, vr: 'CS'},
	SOPClassUID:				{tag: 0x00080016, vr: 'UI'},
	StudyDate:					{tag: 0x00080020, vr: 'DA'},
	Modality:					{tag: 0x00080060, vr: 'CS'},
	StudyDescription:			{tag: 0x00081030, vr: 'LO'},
	SeriesDescription:			{tag: 0x0008103e, vr: 'LO'},
	PatientName:				{tag: 0x00100010, vr: 'PN'},
	SliceThickness:				{tag: 0x00180050, vr: 'DS'},
	SpacingBetweenSlices:		{tag: 0x00180088, vr: 'DS'},
	StudyInstanceUID:			{tag: 0x0020000d, vr: 'UI'},
	SeriesInstanceUID:			{tag: 0x0020000e, vr: 'UI'},
	SeriesNumber:				{tag: 0x00200011, vr: 'IS'},
	InstanceNumber:				{tag: 0x00200013, vr: 'IS'},
	ImagePositionPatient:		{tag: 0x00200032, vr: 'DS'},
	ImageOrientationPatient:	{tag: 0x00200037, vr: 'DS'},
	SamplesPerPixel:			{tag: 0x00280002, vr: 'US'},
	PhotometricInterpretation:	{tag: 0x00280004, vr: 'CS'},
	PlanarConfiguration:		{tag: 0x00280006, vr: 'US'},
	NumberOfFrames:				{tag: 0x00280008, vr: 'IS'},
	Rows:						{tag: 0x00280010, vr: 'US'},
	Columns:					{tag: 0x00280011, vr: 'US'},
	PixelSpacing:				{tag: 0x00280030, vr: 'DS'},
	BitsAllocated:				{tag: 0x00280100, vr: 'US'},
	BitsStored:					{tag: 0x00280101, vr: 'US'},
	PixelRepresentation:		{tag: 0x00280103, vr: 'US'},
	WindowCenter:				{tag: 0x00281050, vr: 'DS'},
	WindowWidth:				{tag: 0x00281051, vr: 'DS'},
	RescaleIntercept:			{tag: 0x00281052, vr: 'DS'},
	RescaleSlope:				{tag: 0x00281053, vr: 'DS'},
	RescaleType:				{tag: 0x00281054, vr: 'LO'},
	PixelData:					{tag: 0x7fe00010, vr: 'OW'},
} as const;
export type TagName = keyof typeof Tag;
const IMPLICIT_VR = new Map<number, string>(Object.values(Tag).map(t => [t.tag, t.vr]));

// An element's value, read as its VR says: text (split where it has more than one), numbers (binary or written out), the items
// of a sequence, or bytes (pixel data, and what an implicit VR file does not say the VR of)
export interface Element {
	tag:		number;
	vr:			string;
	text?:		string[];
	numbers?:	number[];
	items?:		DataSet[];
	bytes?:		Uint8Array;
}

// A data set's elements by tag (group << 16 | element)
export class DataSet extends Map<number, Element> {
	// `offset`: where it (or the item holding it) starts in the buffer, which is how directory records link to each other
	constructor(elements: Element[], public le: boolean, public offset: number) {
		super(elements.map(e => [e.tag, e]));
	}
	element(tag: TagName | number) {
		return this.get(typeof tag === 'number' ? tag : Tag[tag].tag);
	}
	strings(tag: TagName | number) {
		return this.element(tag)?.text ?? [];
	}
	string(tag: TagName | number) {
		return this.element(tag)?.text?.join('\\');
	}
	numbers(tag: TagName | number) {
		return this.element(tag)?.numbers ?? [];
	}
	number(tag: TagName | number) {
		return this.numbers(tag).at(0);
	}
	sequence(tag: TagName | number) {
		return this.element(tag)?.items ?? [];
	}
}

const VR		= bin.String(2, 'latin1');
// explicit VRs whose length is 32 bits (after two reserved bytes)
const LONG_VRS	= new Set(['OB', 'OD', 'OF', 'OL', 'OV', 'OW', 'SQ', 'SV', 'UC', 'UN', 'UR', 'UT', 'UV']);

const padded	= bin.as(bin.RemainingString('latin1'), v => v.replace(/[\0 ]+$/, '').trimStart());
const split		= bin.as(padded, v => v.split('\\').map(s => s.trim()));
const TEXT		= {text: split};
const DECIMAL	= {_: bin.Merge(bin.as(split, text => ({text, numbers: text.filter(s => s).map(Number)})))};	// (numbers written out: both)
const ONE_TEXT	= {text: bin.as(padded, v => [v])};		// (text that may hold backslashes)

// where in the buffer the stream is
const position	= bin.Func((s: bin._stream) => s.masterOffset + s.tell());
const sized		= <T extends bin.Type>(length: number, type: T) => length === UNDEFINED ? type : bin.Size(length, type);
const isItem	= (s: bin._stream) => s.peek(4).every((b, i) => b === [0xfe, 0xff, 0x00, 0xe0][i]);

// The data sets of a transfer syntax: with VRs (explicit) or without (implicit, when Tag gives them, else UN), and its byte order
function syntax(explicit: boolean, be: boolean) {
	const [u16, u32, i16, i32, f32, f64] = be
		? [bin.UINT16_BE, bin.UINT32_BE, bin.INT16_BE, bin.INT32_BE, bin.Float32_BE, bin.Float64_BE]
		: [bin.UINT16_LE, bin.UINT32_LE, bin.INT16_LE, bin.INT32_LE, bin.Float32_LE, bin.Float64_LE];
	const values: Record<string, bin.Type> = {
		US: {numbers: bin.RemainingArray(u16)},	SS: {numbers: bin.RemainingArray(i16)},
		UL: {numbers: bin.RemainingArray(u32)},	SL: {numbers: bin.RemainingArray(i32)},
		FL: {numbers: bin.RemainingArray(f32)},	FD: {numbers: bin.RemainingArray(f64)},
		DS: DECIMAL,							IS: DECIMAL,
		AE: TEXT, AS: TEXT, CS: TEXT, DA: TEXT, DT: TEXT, LO: TEXT, PN: TEXT, SH: TEXT, TM: TEXT, UC: TEXT, UI: TEXT,
		LT: ONE_TEXT, ST: ONE_TEXT, UR: ONE_TEXT, UT: ONE_TEXT,
		default: {bytes: bin.Remainder},
	};
	const tag = bin.as([u16, u16] as const, t => (t[0] << 16 | t[1]) >>> 0);		// group, element

	// an element; a delimiter (of an item, or of a sequence) has no VR, and reads as undefined, which ends the list it is in
	const element: bin.TypeT<Element | undefined> = bin.as(bin.Steps({tag}).next(e => e.tag >>> 16 === 0xfffe
		? {vr: bin.Const(''), length: u32}
		: explicit
		? bin.Steps({vr: VR}).next(v => ({length: LONG_VRS.has(v.vr) ? bin.AfterSkip(2, u32) : u16}))
		: {vr: bin.Const(IMPLICIT_VR.get(e.tag) ?? 'UN'), length: u32}
	).next((e): bin.Type => !e.vr ? {}
		: e.vr === 'SQ' || e.length === UNDEFINED ? {items: sized(e.length, items)}
		// (in an implicit VR file, a sequence Tag does not name is known by its first item)
		: !explicit && e.vr === 'UN' && e.length >= 8 ? {_: bin.Merge(bin.FuncType((s): bin.Type => isItem(s) ? {items: bin.Size(e.length, items)} : {bytes: bin.Buffer(e.length)}))}
		: {_: bin.Merge(bin.Size(e.length, values[e.vr] ?? values.default))}
	), e => e.vr ? e : undefined);

	const set = (at: number): bin.TypeT<DataSet> => bin.as(bin.RemainingArray(element), elements => new DataSet(elements, !be, at));
	const items: bin.TypeT<DataSet[]> = bin.RemainingArray(bin.as(
		bin.Steps({at: position, tag, length: u32}).next((i): {set: bin.TypeT<DataSet | undefined>} => ({set: i.tag === ITEM ? sized(i.length, set(i.at)) : bin.Const(undefined)})),
		i => i.set
	));
	return {tag, set: set(0)};		// (a file's own data set is not linked to, so where it is does not matter)
}

const IMPLICIT_LE	= syntax(false, false);
const EXPLICIT_LE	= syntax(true, false);
const TRANSFER_SYNTAX: Record<string, ReturnType<typeof syntax>> = {
	'1.2.840.10008.1.2':	IMPLICIT_LE,
	'1.2.840.10008.1.2.1':	EXPLICIT_LE,
	'1.2.840.10008.1.2.2':	syntax(true, true),
};

// A DICOM file: a 128 byte preamble, 'DICM', the file meta group (explicit VR little endian, its length first), then the data set in
// the transfer syntax the meta group names
const File = bin.Steps({
	preamble:	bin.Buffer(128),
	magic:		bin.Expect(bin.String(4, 'latin1'), 'DICM'),
	lengthTag:	bin.Expect(EXPLICIT_LE.tag, 0x00020000),
	lengthVR:	bin.Expect(VR, 'UL'),
	lengthSize:	bin.Expect(bin.UINT16_LE, 4),
	length:		bin.UINT32_LE,
}).next(file => ({
	meta:		bin.Size(file.length, EXPLICIT_LE.set),
})).next(file => {
	const uid = file.meta.string('TransferSyntaxUID') ?? '';
	const syntax = TRANSFER_SYNTAX[uid];
	if (!syntax)
		throw new Error(`DICOM: transfer syntax ${uid} (compressed) is not supported`);
	return {body: syntax.set};
});

// The data set of a DICOM file, with its meta group; or of one with no preamble (implicit VR little endian, as older files are)
export function readFile(data: Uint8Array): DataSet {
	const s = new bin.stream(data);
	if (!DICOM.check(data))
		return s.read(IMPLICIT_LE.set);
	const {meta, body} = s.read(File);
	meta.forEach((e, tag) => body.set(tag, e));
	return body;
}

//-----------------------------------------------------------------------------
// DICOMDIR
//-----------------------------------------------------------------------------

export interface DirectoryRecord {
	type:		string;			// PATIENT, STUDY, SERIES, IMAGE, ...
	data:		DataSet;
	file?:		string[];		// of an IMAGE (or another record which refers to a file): its path's parts, from the DICOMDIR's folder
	children:	DirectoryRecord[];
}

// The records of a DICOMDIR (as a CD of scans has), as the tree its offsets make
export function readDirectory(data: Uint8Array): DirectoryRecord[] {
	const ds		= readFile(data);
	const records	= new Map(ds.sequence('DirectoryRecordSequence').map(r => [r.offset - data.byteOffset, r]));
	const siblings	= (offset: number | undefined): DirectoryRecord[] => {
		const out: DirectoryRecord[] = [];
		for (let r = offset ? records.get(offset) : undefined; r; r = records.get(r.number('NextRecordOffset') || -1)) {
			const file = r.strings('ReferencedFileID');
			out.push({type: r.string('DirectoryRecordType') ?? '', data: r, file: file.length ? file : undefined, children: siblings(r.number('LowerLevelOffset'))});
		}
		return out;
	};
	return siblings(ds.number('OffsetOfFirstRecord'));
}

//-----------------------------------------------------------------------------
// images
//-----------------------------------------------------------------------------

const samples = (bits: number, be: boolean) => bits === 8 ? bin.typedArray.Uint(8, be) : bits === 16 ? bin.typedArray.Uint(16, be) : bits === 32 ? bin.typedArray.Uint(32, be) : undefined;

// The values of a frame's samples: masked to the bits stored (and sign extended), then rescaled
function frameValues(ds: DataSet, frame: number, slope = 1, intercept = 0): Float32Array {
	const rows		= ds.number('Rows')!, cols = ds.number('Columns')!, n = rows * cols * (ds.number('SamplesPerPixel') ?? 1);
	const allocated	= ds.number('BitsAllocated')!, stored = ds.number('BitsStored') ?? allocated;
	const shift		= 32 - stored, signed = ds.number('PixelRepresentation') === 1;
	const array		= samples(allocated, !ds.le);
	if (!array)
		throw new Error(`DICOM: ${allocated} bits a sample is not supported`);
	const s			= new bin.stream(ds.element('PixelData')!.bytes!);
	s.seek(frame * n * allocated / 8);
	const out		= new Float32Array(n);
	let i = 0;
	for (const v of s.read(bin.Buffer(n, array)))		// (for..of, as indexing a view that is not native is slow)
		out[i++] = (signed ? v << shift >> shift : (v << shift) >>> shift) * slope + intercept;
	return out;
}

// The array a frame's values fit in as they are: 16-bit integers if they are whole numbers in range of one, else floats
function valueArray(ds: DataSet, slope: number, intercept: number): SamplesConstructor {
	const stored	= ds.number('BitsStored') ?? ds.number('BitsAllocated') ?? 16, signed = ds.number('PixelRepresentation') === 1;
	const ends		= (signed ? [-(2 ** (stored - 1)), 2 ** (stored - 1) - 1] : [0, 2 ** stored - 1]).map(v => v * slope + intercept);
	const [lo, hi]	= [Math.min(...ends), Math.max(...ends)];
	return !Number.isInteger(slope) || !Number.isInteger(intercept) ? Float32Array
		: lo >= -32768 && hi <= 32767 ? Int16Array
		: lo >= 0 && hi <= 65535 ? Uint16Array
		: Float32Array;
}

// A frame of grey (MONOCHROME1 or 2) or colour (RGB) samples. Grey is given through its window, as a viewer shows it: the
// one the file names (or the range of its values) unless `window` is set (as a volume sets one for all of its slices); its
// values (V) are given as they are, in the array they fit (see valueArray), with that window and their units.
export class DICOMFrame extends Image {
	readonly slope:		number;
	readonly intercept:	number;

	constructor(public data: DataSet, public frame = 0) {
		if (!data.element('PixelData'))
			throw new Error('DICOM: there is no picture in this file');
		const width			= data.number('Columns')!, height = data.number('Rows')!;
		const photometric	= data.string('PhotometricInterpretation') ?? 'MONOCHROME2';
		const grey			= photometric.startsWith('MONOCHROME');
		if (!grey && photometric !== 'RGB')
			throw new Error(`DICOM: ${photometric} pixels are not supported`);
		super('2d', width, height, {
			[grey ? 'Y' : 'RGB']: {width, height, getPixels: async (options: Options) => grey ? this.grey(options.array ?? Uint8Array) : this.rgb(options.array ?? Uint8Array)}
		});
		this.slope		= data.number('RescaleSlope') ?? 1;
		this.intercept	= data.number('RescaleIntercept') ?? 0;
		if (grey) {
			// (MONOCHROME1 is seen the other way about: its window runs from its highest, black, down to its lowest; with none in the file, all of them)
			const center = data.number('WindowCenter'), wide = data.number('WindowWidth'), type = data.string('RescaleType'), inverted = photometric === 'MONOCHROME1';
			const ends = ({min, max}: Window) => inverted ? {min: max, max: min} : {min, max};
			this.planes.V = {
				width, height,
				array:	valueArray(data, this.slope, this.intercept),
				window:	center !== undefined && wide ? ends({min: center - wide / 2, max: center + wide / 2}) : inverted ? ends(range(this.values())) : undefined,
				units:	type && type !== 'US' ? type : data.string('Modality') === 'CT' ? 'HU' : undefined,	// (US: unspecified)
				getPixels: async () => this.values(),
			};
		}
	}

	get window()	{ return this.planes.V?.window; }
	set window(window: Window | undefined) {
		if (this.planes.V)
			this.planes.V.window = window;
	}

	// the values of its samples after the modality's rescale (Hounsfield units, for CT)
	values(): Float32Array {
		return frameValues(this.data, this.frame, this.slope, this.intercept);
	}

	private grey(array: SamplesConstructor): Samples {
		return windowed(this.values(), this.window, array);
	}
	private rgb(array: SamplesConstructor): Samples {
		const values = frameValues(this.data, this.frame), n = this.width * this.height, out = new array(n * 3);
		const max = sampleMax(array), scale = max / ((1 << (this.data.number('BitsStored') ?? 8)) - 1), planar = this.data.number('PlanarConfiguration') === 1;
		for (let i = 0; i < n; i++)
			for (let c = 0; c < 3; c++) {
				const v = values[planar ? c * n + i : i * 3 + c] * scale;
				out[i * 3 + c] = max === 1 ? v : Math.round(v);
			}
		return out;
	}
}

// A volume of grey frames (the slices of a series, or the frames of one file), in order along the normal of their plane,
// all through one window. Spacing is in mm: x and y between columns and rows, z between slices.
export class DICOMVolume extends Image {
	spacing:	[number, number, number];

	constructor(public slices: DICOMFrame[], z: number) {
		const first = slices[0], v = first.planes.V;
		// (its values are its slices', in the array all of theirs fit)
		super('3d', first.width, first.height, v && {V: {
			width: v.width, height: v.height, units: v.units,
			array:	slices.every(s => s.planes.V?.array === v.array) ? v.array : Float32Array,
			get window() { return first.window; },
		}});
		this.depth = slices.length;
		const [row, col] = first.data.numbers('PixelSpacing');
		this.spacing = [col ?? 1, row ?? 1, z || 1];
		if (!slices.every(s => s.window && s.window.min === first.window?.min && s.window.max === first.window.max)) {
			// (all of their values, the way about the first is seen)
			const ranges = slices.map(s => range(s.values())), min = Math.min(...ranges.map(r => r.min)), max = Math.max(...ranges.map(r => r.max));
			first.window = first.window && first.window.min > first.window.max ? {min: max, max: min} : {min, max};
		}
		slices.forEach(s => s.window = first.window);
	}
	getLayer(layer: string | number) {
		return this.slices[+layer];
	}
}

const dot		= (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const normalOf	= ([x0, y0, z0, x1, y1, z1]: number[]) => [y0 * z1 - z0 * y1, z0 * x1 - x0 * z1, x0 * y1 - y0 * x1];

export const DICOM = {
	check(data: Uint8Array): boolean {
		return data.length > 132 && data[128] === 0x44 && data[129] === 0x49 && data[130] === 0x43 && data[131] === 0x4d;	// DICM
	},

	// A file: its frame, or its frames as a volume
	load(data: Uint8Array): DICOMFrame | DICOMVolume {
		const ds = readFile(data), frames = ds.number('NumberOfFrames') ?? 1;
		if (frames === 1)
			return new DICOMFrame(ds);
		const slices = Array.from({length: frames}, (_, i) => new DICOMFrame(ds, i));
		return new DICOMVolume(slices, ds.number('SpacingBetweenSlices') ?? ds.number('SliceThickness') ?? 1);
	},

	// The files of a series as a volume: the slices of the plane most of them are in (not the scouts across them), ordered
	// along its normal, spaced as their positions are
	volume(files: Uint8Array[]): DICOMVolume {
		const frames	= files.map(f => new DICOMFrame(readFile(f)));
		const key		= (f: DICOMFrame) => `${f.width}x${f.height} ${f.data.numbers('ImageOrientationPatient').map(v => v.toFixed(3))}`;
		const counts	= new Map<string, number>();
		frames.forEach(f => counts.set(key(f), (counts.get(key(f)) ?? 0) + 1));
		const most		= [...counts].reduce((a, b) => b[1] > a[1] ? b : a)[0];
		const slices	= frames.filter(f => key(f) === most);
		const normal	= normalOf(slices[0].data.numbers('ImageOrientationPatient'));
		const along		= (f: DICOMFrame) => {
			const p = f.data.numbers('ImagePositionPatient');
			return p.length === 3 && normal.some(v => v) ? dot(p, normal) : f.data.number('InstanceNumber') ?? 0;
		};
		slices.sort((a, b) => along(a) - along(b));
		const z = slices.length > 1 ? (along(slices.at(-1)!) - along(slices[0])) / (slices.length - 1) : slices[0].data.number('SliceThickness') ?? 1;
		return new DICOMVolume(slices, Math.abs(z));
	},

	directory: readDirectory,
};
