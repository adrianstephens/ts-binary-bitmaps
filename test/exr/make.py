# OpenEXR fixtures written by the OpenEXR library in every compression it has a reader here for, half and float, scanline
# and tiled; each with what the library reads it back as (its channels in order, as little-endian float32) in name.ref
# and manifest.json: run with assistant/venv/bin/python test/exr/make.py
import json, os
import numpy as np
import OpenEXR

here = os.path.dirname(os.path.abspath(__file__))
W, H = 37, 23
y, x = np.mgrid[0:H, 0:W]

def channel(c, dtype):
	f = ((x * 7 + y * 13 + c * 101 + (x * y % 5) * 17) % 256) / 255.0
	v = (f ** 3 * 40 - 2) * (1 + c)
	v[y < 6] = (x[y < 6] // 4) * 0.25 + c	# (flat 4x4 blocks, for B44A)
	v[0, :3] = [np.inf, -0.0, 65504] if dtype == np.float16 else [1e30, -0.0, 3.5e-40]
	return v.astype(dtype)

C = {name: getattr(OpenEXR, name.upper() + '_COMPRESSION') for name in ['no', 'rle', 'zips', 'zip', 'piz', 'pxr24', 'b44', 'b44a']}
cases = []
for name in C:
	cases.append((f'half_rgba_{name}', name, 'RGBA', np.float16, {}))
for name in ['no', 'zip', 'piz', 'pxr24', 'b44']:
	cases.append((f'float_rgb_{name}', name, 'RGB', np.float32, {}))
cases += [
	('half_y_piz', 'piz', 'Y', np.float16, {}),
	('uint_y_zip', 'zip', 'Y', np.uint32, {}),
	('mixed_piz', 'piz', 'RGBA', None, {}),
	('tiled_zip', 'zip', 'RGBA', np.float16, dict(tiles=(16, 8, 'one'))),
	('tiled_piz', 'piz', 'RGB', np.float32, dict(tiles=(16, 16, 'one'))),
	('tiled_rle', 'rle', 'RGBA', np.float16, dict(tiles=(8, 8, 'one'))),
	('window', 'zip', 'RGB', np.float16, dict(window=((5, -3), (5 + W - 1, -3 + H - 1)))),
	('decreasing', 'zip', 'RGB', np.float16, dict(order='decreasing')),
]

manifest = {}
for name, compression, layout, dtype, extra in cases:
	channels = {}
	for k, c in enumerate(layout):
		t = dtype or [np.float16, np.float32, np.float16, np.float32][k]
		channels[c] = channel(k, t) if t != np.uint32 else ((x * 1000003 + y * 7919) % 4000000000).astype(np.uint32)
	header = {'compression': C[compression], 'type': OpenEXR.tiledimage if 'tiles' in extra else OpenEXR.scanlineimage}
	if 'tiles' in extra:
		tx, ty, mode = extra['tiles']
		tiles = OpenEXR.TileDescription()
		tiles.xSize, tiles.ySize = tx, ty
		tiles.mode = OpenEXR.MIPMAP_LEVELS if mode == 'mip' else OpenEXR.ONE_LEVEL
		header['tiles'] = tiles
	if 'window' in extra:
		header['dataWindow'] = tuple(np.array(p, dtype=np.int32) for p in extra['window'])
		header['displayWindow'] = header['dataWindow']
	if 'order' in extra:
		header['lineOrder'] = OpenEXR.DECREASING_Y
	path = os.path.join(here, name + '.exr')
	with OpenEXR.File(header, channels) as f:
		f.write(path)
	with OpenEXR.File(path, separate_channels=True) as f:
		back = f.channels()
		ref = np.stack([back[c].pixels.astype(np.float32) if back[c].pixels.dtype != np.uint32 else back[c].pixels.astype(np.float64).astype(np.float32) for c in layout], -1)
	ref.astype('<f4').tofile(os.path.join(here, name + '.ref'))
	manifest[name] = dict(width=W, height=H, channels=layout)
# two parts: the first is what is read
first = {c: channel(k, np.float16) for k, c in enumerate('RGB')}
second = {'Z': channel(5, np.float32)}
with OpenEXR.File([OpenEXR.Part({'compression': OpenEXR.PIZ_COMPRESSION}, first, 'beauty'), OpenEXR.Part({'compression': OpenEXR.ZIP_COMPRESSION}, second, 'depth')]) as f:
	f.write(os.path.join(here, 'multipart.exr'))
with OpenEXR.File(os.path.join(here, 'multipart.exr'), separate_channels=True) as f:
	back = f.parts[0].channels
	np.stack([back[c].pixels.astype(np.float32) for c in 'RGB'], -1).astype('<f4').tofile(os.path.join(here, 'multipart.ref'))
manifest['multipart'] = dict(width=W, height=H, channels='RGB')

json.dump(manifest, open(os.path.join(here, 'manifest.json'), 'w'), indent='\t')
print('wrote', len(manifest))
