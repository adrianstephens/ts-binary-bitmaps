# Deep and float TIFF fixtures written by tifffile (+imagecodecs), each with its samples as raw little-endian
# arrays and a manifest.json: run with assistant/venv/bin/python test/tiff/make.py
import json, os
import numpy as np
import tifffile

here = os.path.dirname(os.path.abspath(__file__))
W, H = 37, 23
y, x = np.mgrid[0:H, 0:W]

def ramp(channels, dtype):
	c = np.arange(channels).reshape(1, 1, channels)
	f = ((x[..., None] * 7 + y[..., None] * 13 + c * 101 + (x * y % 5)[..., None] * 17) % 256) / 255.0
	if dtype == np.uint16:
		a = (f * 65535 + c * 3).astype(np.uint16)
	elif dtype == np.uint32:
		a = (f * 4294967295).astype(np.uint32)
	else:
		a = ((f * 4 - 0.5) * (1 + c)).astype(dtype)	# (beyond 0..1, as HDR is)
	return a[..., 0] if channels == 1 else a

cases = [
	('u16_grey',		ramp(1, np.uint16), {}),
	('u16_grey_lzw_pred',	ramp(1, np.uint16), dict(compression='lzw', predictor=2)),
	('u16_grey_be',		ramp(1, np.uint16), dict(byteorder='>')),
	('u16_rgb_zip_pred',	ramp(3, np.uint16), dict(compression='zlib', predictor=2, photometric='rgb')),
	('u16_rgb_be_pred',	ramp(3, np.uint16), dict(compression='zlib', predictor=2, photometric='rgb', byteorder='>')),
	('u16_rgba',		ramp(4, np.uint16), dict(photometric='rgb', extrasamples=['unassalpha'])),
	('u16_rgb_planar',	ramp(3, np.uint16), dict(photometric='rgb', planarconfig='separate', compression='lzw', predictor=2)),
	('u16_rgb_tiled',	ramp(3, np.uint16)[:, :32], dict(photometric='rgb', tile=(16, 16), compression='zlib')),
	('f32_rgb',		ramp(3, np.float32), dict(photometric='rgb')),
	('f32_rgb_zip_pred',	ramp(3, np.float32), dict(compression='zlib', predictor=3, photometric='rgb')),
	('f32_rgb_be_pred',	ramp(3, np.float32), dict(compression='zlib', predictor=3, photometric='rgb', byteorder='>')),
	('f16_grey',		ramp(1, np.float16), {}),
	('f16_grey_pred',	ramp(1, np.float16), dict(compression='zlib', predictor=3)),
	('u32_grey',		ramp(1, np.uint32), {}),
]

manifest = {}
for name, a, kw in cases:
	planar = kw.get('planarconfig') == 'separate'
	tifffile.imwrite(os.path.join(here, name + '.tif'), np.moveaxis(a, -1, 0) if planar else a, **kw)
	back = tifffile.imread(os.path.join(here, name + '.tif'))
	assert np.array_equal(np.moveaxis(back, 0, -1) if planar else back, a), name
	ref = a.astype('<f4' if a.dtype.kind == 'f' else '<u%d' % a.dtype.itemsize)
	ref.tofile(os.path.join(here, name + '.ref'))
	manifest[name] = dict(width=a.shape[1], height=a.shape[0], channels=1 if a.ndim == 2 else a.shape[2], dtype=str(ref.dtype.str))
json.dump(manifest, open(os.path.join(here, 'manifest.json'), 'w'), indent='\t')
print('wrote', len(manifest))
