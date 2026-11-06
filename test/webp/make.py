# Makes the WebP fixtures test_webp.ts reads, each with what libwebp decodes it to as a PNG (an animation's frames, put
# together on the canvas, one above another). Needs Pillow, whose wheels carry libwebp: python3 make.py
import ctypes, os, PIL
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

def palette(colours, w, h):
	image = Image.new('RGB', (w, h))
	image.putdata([colours[(x // 3 + y * 7 + x * y // 5) % len(colours)] for y in range(h) for x in range(w)])
	return image

def expect(name):
	image = Image.open(os.path.join(here, name + '.webp'))
	frames = []
	for i in range(getattr(image, 'n_frames', 1)):
		image.seek(i)
		frames.append(image.convert('RGBA'))
	out = Image.new('RGBA', (image.width, image.height * len(frames)))
	for i, f in enumerate(frames):
		out.paste(f, (0, i * image.height))
	out.save(os.path.join(here, name + '.png'))

def save(name, image, **options):
	image.save(os.path.join(here, name + '.webp'), 'WEBP', **options)
	expect(name)


# libwebp's own encoder, for what Pillow does not ask of it: the simple loop filter, and partitions
lib = ctypes.CDLL(os.path.join(os.path.dirname(PIL.__file__), '.dylibs', 'libwebp.7.dylib'))

class Config(ctypes.Structure):
	_fields_ = [(n, ctypes.c_float if n in ('quality', 'target_PSNR') else ctypes.c_int) for n in (
		'lossless', 'quality', 'method', 'image_hint', 'target_size', 'target_PSNR', 'segments', 'sns_strength',
		'filter_strength', 'filter_sharpness', 'filter_type', 'autofilter', 'alpha_compression', 'alpha_filtering',
		'alpha_quality', 'pass_', 'show_compressed', 'preprocessing', 'partitions', 'partition_limit',
		'emulate_jpeg_size', 'thread_level', 'low_memory', 'near_lossless', 'exact', 'use_delta_palette',
		'use_sharp_yuv', 'qmin', 'qmax')]

class MemoryWriter(ctypes.Structure):
	_fields_ = [('mem', ctypes.POINTER(ctypes.c_uint8)), ('size', ctypes.c_size_t), ('max_size', ctypes.c_size_t), ('pad', ctypes.c_uint32 * 1)]

class Picture(ctypes.Structure):
	_fields_ = [
		('use_argb', ctypes.c_int), ('colorspace', ctypes.c_int), ('width', ctypes.c_int), ('height', ctypes.c_int),
		('y', ctypes.c_void_p), ('u', ctypes.c_void_p), ('v', ctypes.c_void_p), ('y_stride', ctypes.c_int), ('uv_stride', ctypes.c_int),
		('a', ctypes.c_void_p), ('a_stride', ctypes.c_int), ('pad1', ctypes.c_uint32 * 2),
		('argb', ctypes.c_void_p), ('argb_stride', ctypes.c_int), ('pad2', ctypes.c_uint32 * 3),
		('writer', ctypes.c_void_p), ('custom_ptr', ctypes.c_void_p),
		('extra_info_type', ctypes.c_int), ('extra_info', ctypes.c_void_p), ('stats', ctypes.c_void_p), ('error_code', ctypes.c_int),
		('progress_hook', ctypes.c_void_p), ('user_data', ctypes.c_void_p),
		('pad3', ctypes.c_uint32 * 3), ('pad4', ctypes.c_void_p), ('pad5', ctypes.c_void_p), ('pad6', ctypes.c_uint32 * 8),
		('memory_', ctypes.c_void_p), ('memory_argb_', ctypes.c_void_p), ('pad7', ctypes.c_void_p * 2)]

def encode(name, image, quality, **fields):
	config = Config()
	assert lib.WebPConfigInitInternal(ctypes.byref(config), 0, ctypes.c_float(quality), 0x0200)
	for k, v in fields.items():
		setattr(config, k, v)
	picture	= Picture()
	writer	= MemoryWriter()
	assert lib.WebPPictureInitInternal(ctypes.byref(picture), 0x0200)
	picture.width, picture.height = image.size
	rgba = image.convert('RGBA').tobytes()
	assert lib.WebPPictureImportRGBA(ctypes.byref(picture), rgba, image.width * 4)
	lib.WebPMemoryWriterInit(ctypes.byref(writer))
	picture.writer		= ctypes.cast(lib.WebPMemoryWrite, ctypes.c_void_p)
	picture.custom_ptr	= ctypes.cast(ctypes.byref(writer), ctypes.c_void_p)
	assert lib.WebPEncode(ctypes.byref(config), ctypes.byref(picture)), picture.error_code
	with open(os.path.join(here, name + '.webp'), 'wb') as f:
		f.write(ctypes.string_at(writer.mem, writer.size))
	lib.WebPPictureFree(ctypes.byref(picture))
	lib.WebPMemoryWriterClear(ctypes.byref(writer))
	expect(name)


photo = crop(110, 100, 75, 61)

save('lossless', photo, lossless=True)
save('lossless-alpha', with_alpha(photo), lossless=True, exact=True)
save('lossless-fast', crop(100, 100, 50, 40), lossless=True, method=0, quality=0)
save('palette2', palette([(255, 0, 0), (0, 0, 255)], 29, 17), lossless=True)
save('palette4', palette([(255, 0, 0), (0, 255, 0), (0, 0, 255), (250, 250, 0)], 31, 19), lossless=True)
save('palette11', palette([(i * 23, 255 - i * 20, (i * 97) % 256) for i in range(11)], 33, 21), lossless=True)
save('palette40', palette([(i * 6, 255 - i * 5, (i * 97) % 256) for i in range(40)], 35, 23), lossless=True)
save('pixel', Image.new('RGB', (1, 1), (12, 34, 56)), lossless=True)

save('lossy', photo, quality=80)
save('lossy-low', crop(0, 0, 100, 90), quality=10, method=6)
save('lossy-high', crop(140, 30, 33, 47), quality=100)
save('lossy-alpha', with_alpha(photo), quality=75, alpha_quality=100)
save('lossy-alpha-filtered', with_alpha(crop(60, 150, 48, 40)), quality=75, alpha_quality=40, method=6)
encode('lossy-simple', crop(150, 150, 70, 50), 50, filter_type=0, filter_strength=60, autofilter=0)
encode('lossy-partitions', crop(180, 160, 64, 80), 70, partitions=3, segments=1, filter_sharpness=4)
encode('lossy-nofilter', crop(20, 200, 40, 30), 60, filter_strength=0, autofilter=0)

def moving(alpha):
	frames = []
	for i in range(4):
		frame = crop(100 + i * 4, 120, 60, 44).convert('RGBA')
		if alpha:
			frame = with_alpha(frame) if i % 2 else frame
		frames.append(frame)
	return frames

anim = moving(False)
save('anim-lossless', anim[0], save_all=True, append_images=anim[1:], duration=[100, 50, 70, 120], loop=0, lossless=True)
anim = moving(True)
save('anim-lossy', anim[0], save_all=True, append_images=anim[1:], duration=80, loop=3, quality=70, background=(10, 20, 30, 0))
