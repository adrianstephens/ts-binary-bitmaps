# Makes the HEIC fixtures test_heic.ts reads, each with what libheif (libde265) decodes it to: its Y, Cb and Cr planes as
# grey PNGs (name.y.png ...; 16-bit when deeper than 8), and as RGB(A) (name.png). Needs pillow-heif: python3 make.py
import ctypes, os, struct, subprocess, glob, zlib, pillow_heif
from PIL import Image

here	= os.path.dirname(os.path.abspath(__file__))
lenna	= Image.open(os.path.join(here, '..', 'lenna.bmp')).convert('RGB')

def crop(x, y, w, h):
	return lenna.crop((x, y, x + w, y + h))

def with_alpha(image):
	w, h = image.size
	alpha = Image.new('L', (w, h))
	alpha.putdata([0 if (x + y) % 11 == 0 else min(255, x * 255 // w + y * 3) for y in range(h) for x in range(w)])
	image = image.copy()
	image.putalpha(alpha)
	return image

def deep(image):
	# 16-bit samples, with low bits that differ from the high ones
	w, h = image.size
	data = bytearray()
	for i, (r, g, b) in enumerate(zip(*[iter(image.tobytes())] * 3)):
		data += struct.pack('<3H', r * 257 ^ (i * 37 & 0xff), g * 257 ^ (i * 59 & 0xff), b * 257)
	return data

lib = ctypes.CDLL(glob.glob(os.path.join(os.path.dirname(pillow_heif.__file__), '.dylibs', 'libheif.*.dylib'))[0])

class Error(ctypes.Structure):
	_fields_ = [('code', ctypes.c_int), ('subcode', ctypes.c_int), ('message', ctypes.c_char_p)]

for f, res, args in [
	('heif_context_alloc', ctypes.c_void_p, []),
	('heif_context_read_from_file', Error, [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_void_p]),
	('heif_context_get_primary_image_handle', Error, [ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)]),
	('heif_decode_image', Error, [ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p), ctypes.c_int, ctypes.c_int, ctypes.c_void_p]),
	('heif_image_get_chroma_format', ctypes.c_int, [ctypes.c_void_p]),
	('heif_image_get_width', ctypes.c_int, [ctypes.c_void_p, ctypes.c_int]),
	('heif_image_get_height', ctypes.c_int, [ctypes.c_void_p, ctypes.c_int]),
	('heif_image_get_bits_per_pixel_range', ctypes.c_int, [ctypes.c_void_p, ctypes.c_int]),
	('heif_image_handle_has_alpha_channel', ctypes.c_int, [ctypes.c_void_p]),
	('heif_image_get_plane_readonly', ctypes.POINTER(ctypes.c_uint8), [ctypes.c_void_p, ctypes.c_int, ctypes.POINTER(ctypes.c_int)]),
]:
	getattr(lib, f).restype, getattr(lib, f).argtypes = res, args

def check(error):
	if error.code:
		raise Exception(error.message.decode())

def decode(path, colorspace, chroma):
	ctx, handle, image = lib.heif_context_alloc(), ctypes.c_void_p(), ctypes.c_void_p()
	check(lib.heif_context_read_from_file(ctx, path.encode(), None))
	check(lib.heif_context_get_primary_image_handle(ctx, ctypes.byref(handle)))
	check(lib.heif_decode_image(handle, ctypes.byref(image), colorspace, chroma, None))
	return image

def plane(image, channel, bpp):
	w, h, stride = lib.heif_image_get_width(image, channel), lib.heif_image_get_height(image, channel), ctypes.c_int()
	p = lib.heif_image_get_plane_readonly(image, channel, ctypes.byref(stride))
	return w, h, b''.join(ctypes.string_at(ctypes.addressof(p.contents) + y * stride.value, w * bpp) for y in range(h))

def png16(path, w, h, channels, samples):
	# (Pillow can't write 16-bit colour PNGs)
	raw = b''.join(b'\0' + struct.pack(f'>{w * channels}H', *samples[y * w * channels:(y + 1) * w * channels]) for y in range(h))
	chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
	with open(path, 'wb') as f:
		f.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 16, {1: 0, 2: 4, 3: 2, 4: 6}[channels], 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b''))

# What libheif decodes the primary image to: the planes as they come from the decoder (name.y.png ...), and RGB(A) or grey
# by its default conversion (name.png), 16 bits deep (scaled from the decoder's) when the planes are deeper than 8. Planes
# coded as G, B and R (`gbr`) are converted back to YCbCr by libheif, so are taken from its planar RGB. A picture of another matrix
# or range than its default has no planes (`planes` false): libheif gives them converted, not as they come from the decoder
def expect(name, gbr=False, planes=True):
	path = os.path.join(here, name + '.heic')
	image = decode(path, 1, 3) if gbr else decode(path, 99, 99)
	mono, deep = lib.heif_image_get_chroma_format(image) == 0, lib.heif_image_get_bits_per_pixel_range(image, 4 if gbr else 0) > 8
	for channel, suffix in [(4, 'y'), (5, 'cb'), (3, 'cr')] if gbr else [(0, 'y'), (1, 'cb'), (2, 'cr')]:
		if planes and lib.heif_image_get_width(image, channel) >= 0:
			w, h, rows = plane(image, channel, 2 if deep else 1)
			Image.frombytes('I;16' if deep else 'L', (w, h), rows).save(os.path.join(here, f'{name}.{suffix}.png'))
	handle = ctypes.c_void_p()
	ctx = lib.heif_context_alloc()
	check(lib.heif_context_read_from_file(ctx, path.encode(), None))
	check(lib.heif_context_get_primary_image_handle(ctx, ctypes.byref(handle)))
	alpha = lib.heif_image_handle_has_alpha_channel(handle)
	if mono:
		image = decode(path, 2, 0)
		w, h, rows = plane(image, 0, 2 if deep else 1)
		grey = Image.frombytes('I;16' if deep else 'L', (w, h), rows)
		if alpha:
			grey = Image.merge('LA', [grey, Image.frombytes('L', (w, h), plane(image, 6, 1)[2])])
		grey.save(os.path.join(here, name + '.png'))
	elif deep:
		image = decode(path, 1, 15 if alpha else 14)
		w, h, rows = plane(image, 10, 8 if alpha else 6)
		bits = lib.heif_image_get_bits_per_pixel_range(image, 10)
		png16(os.path.join(here, name + '.png'), w, h, 4 if alpha else 3, [round(v * 65535 / ((1 << bits) - 1)) for v in struct.unpack(f'<{len(rows) // 2}H', rows)])
	else:
		image = decode(path, 1, 11 if alpha else 10)
		w, h, rows = plane(image, 10, 4 if alpha else 3)
		Image.frombytes('RGBA' if alpha else 'RGB', (w, h), rows).save(os.path.join(here, name + '.png'))

def save(name, image, **options):
	pillow_heif.from_pillow(image).save(os.path.join(here, name + '.heic'), **options)
	expect(name, options.get('matrix_coefficients') == 0, options.get('matrix_coefficients', 0) == 0 and 'full_range_flag' not in options)

def x265(**params):
	return {'enc_params': {f'x265:{k.replace("_", "-")}': str(v) for k, v in params.items()}}


save('q50',			crop(128, 128, 256, 256), quality=50)
save('q90',			lenna, quality=90)
save('odd',			crop(100, 200, 203, 117), quality=70)
save('c444',		crop(200, 200, 160, 144), quality=80, chroma=444)
save('c422',		crop(200, 200, 160, 144), quality=80, chroma=422)
save('alpha',		with_alpha(crop(150, 150, 96, 80)), quality=80)
save('grey',		crop(64, 64, 128, 96).convert('L'), quality=80)
save('grid',		crop(0, 0, 300, 200), quality=60, tile_size=128)
save('lossless',	crop(220, 220, 64, 64), quality=-1, chroma=444, matrix_coefficients=0)
save('ctu16',		crop(128, 128, 128, 128), quality=60, **x265(ctu=16, min_cu_size=8, wpp=0))
# (no SAO: libde265 finds the slice of a chroma CTB by its chroma position, so filters across slice boundaries wrongly)
save('ctu32-slices', crop(128, 128, 192, 192), quality=60, **x265(ctu=32, slices=3, sao=0))
save('tskip',		crop(128, 128, 128, 128), quality=85, **x265(tskip=1, rdoq_level=0))
save('scaling',		crop(128, 128, 128, 128), quality=70, **x265(scaling_list='default'))
save('nosignhide',	crop(128, 128, 128, 128), quality=70, **x265(signhide=0, sao=0, deblock='3:-2'))
save('cu-lossless',	crop(128, 128, 128, 128), quality=50, **x265(cu_lossless=1))
save('aq',			crop(0, 0, 256, 192), quality=60, **x265(aq_mode=2, cbqpoffs=3, crqpoffs=-2, tu_intra_depth=4, strong_intra_smoothing=0))

# other matrices and limited range: BT.709, YCgCo, and each in limited range (16-235)
save('bt709',		crop(150, 150, 96, 64), quality=80, matrix_coefficients=1, color_primaries=1)
save('limited',		crop(150, 150, 96, 64), quality=80, full_range_flag=0)
save('limited709',	crop(150, 150, 96, 64), quality=80, matrix_coefficients=1, color_primaries=1, full_range_flag=0)
save('ycgco',		crop(150, 150, 96, 64), quality=80, matrix_coefficients=8)

# EXIF orientations, which libheif writes as irot (and imir)
for orientation in (6, 5, 3):
	exif = Image.Exif()
	exif[0x0112] = orientation
	save(f'orient{orientation}', crop(100, 100, 96, 64), quality=80, exif=exif.tobytes())

h = pillow_heif.from_bytes('RGB;16', (128, 96), bytes(deep(crop(150, 150, 128, 96))))
h.save(os.path.join(here, 'deep10.heic'), quality=80)
expect('deep10')
h.save(os.path.join(here, 'deep10-limited.heic'), quality=80, full_range_flag=0)
expect('deep10-limited', planes=False)

# Apple's encoder, which tiles anything over 1024 pixels across in a grid of 512 pixel tiles
big = lenna.resize((1030, 300), Image.LANCZOS)
big.save(os.path.join(here, 'apple.png'))
subprocess.run(['sips', '-s', 'format', 'heic', os.path.join(here, 'apple.png'), '--out', os.path.join(here, 'apple.heic')], check=True, capture_output=True)
expect('apple')
