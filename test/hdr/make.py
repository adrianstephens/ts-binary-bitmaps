# Radiance HDR and PFM fixtures: OpenCV writes the plain ones (and reads back what each must decode to); the orientations
# OpenCV can't write, old run lengths and XYZE are written here from an OpenCV file's pixels. Each has a .ref of
# little-endian float32 RGB (or grey) and an entry in manifest.json: run with assistant/venv/bin/python test/hdr/make.py
import json, os
import numpy as np
import cv2

here = os.path.dirname(os.path.abspath(__file__))

def picture(w, h, channels=3):
	y, x = np.mgrid[0:h, 0:w]
	c = np.arange(channels).reshape(1, 1, channels)
	f = ((x[..., None] * 7 + y[..., None] * 13 + c * 101 + (x * y % 5)[..., None] * 17) % 256) / 255.0
	a = (f ** 2 * 50 * (1 + c)).astype(np.float32)
	a[y < 3] = (x[y < 3] // 4 % 2 * 2.5)[..., None]	# (runs, for the run lengths)
	a[0, 0] = 0
	return a[..., 0] if channels == 1 else a

manifest = {}
def ref(name, rgb, file):
	rgb.astype('<f4').tofile(os.path.join(here, name + '.ref'))
	manifest[name] = dict(file=file, width=rgb.shape[1], height=rgb.shape[0], channels=1 if rgb.ndim == 2 else 3)

def cv_hdr(name, a):
	path = os.path.join(here, name + '.hdr')
	cv2.imwrite(path, a[..., ::-1])
	back = cv2.imread(path, cv2.IMREAD_UNCHANGED)[..., ::-1]
	ref(name, back, name + '.hdr')
	return path, back

path, wide = cv_hdr('rle', picture(37, 23))
cv_hdr('flat', picture(5, 9))

# the same pixels in the other seven orientations (the RGBE bytes of each pixel moved, so the values are exact)
data = open(path, 'rb').read()
end = data.index(b'\n\n') + 2
line_end = data.index(b'\n', end)
head = data[:end]
rgbe = np.zeros((23, 37, 4), np.uint8)
v = np.max(wide, -1)
e = np.where(v > 1e-32, np.floor(np.log2(np.maximum(v, 1e-38))) + 1, 0)
scale = np.where(v > 1e-32, 256 / 2.0 ** e, 0)
rgbe[..., :3] = (wide * scale[..., None]).astype(np.uint8)
rgbe[..., 3] = np.where(v > 1e-32, e + 128, 0)
assert np.array_equal(np.where(rgbe[..., 3:] > 0, rgbe[..., :3] * 2.0 ** (rgbe[..., 3:].astype(int) - 136), 0).astype(np.float32), wide)
for res in ['+Y 23 +X 37', '-Y 23 -X 37', '+Y 23 -X 37', '-X 37 +Y 23', '+X 37 +Y 23', '-X 37 -Y 23', '+X 37 -Y 23']:
	first, second = res.split()[0], res.split()[2]
	grid = rgbe
	if first[1] == 'X':	# (columns are the scanlines)
		grid = grid.transpose(1, 0, 2)
		rows_flip, cols_flip = first[0] == '+', second[0] == '-'
	else:
		rows_flip, cols_flip = first[0] == '+', second[0] == '-'
	if rows_flip:
		grid = grid[::-1]
	if cols_flip:
		grid = grid[:, ::-1]
	name = 'o_' + res.replace(' ', '').replace('+', 'p').replace('-', 'm')
	open(os.path.join(here, name + '.hdr'), 'wb').write(head + res.encode() + b'\n' + np.ascontiguousarray(grid).tobytes())
	ref(name, wide, name + '.hdr')

# old run lengths: a run of a pixel after its first as 1, 1, 1, n (then 1, 1, 1, m for m << 8 more)
pixels = rgbe.reshape(-1, 4)
out = bytearray()
for row in rgbe:
	x = 0
	while x < len(row):
		out += bytes(row[x])
		n = 1
		while x + n < len(row) and (row[x + n] == row[x]).all():
			n += 1
		if n > 1:
			out += bytes([1, 1, 1, n - 1])
		x += n
open(os.path.join(here, 'oldrle.hdr'), 'wb').write(head + b'-Y 23 +X 37\n' + bytes(out))
ref('oldrle', wide, 'oldrle.hdr')

# XYZE: the XYZ of the same RGB, stored with the rgbe bytes as xyz
M = np.array([[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041]])
xyz_head = head.replace(b'32-bit_rle_rgbe', b'32-bit_rle_xyze')
open(os.path.join(here, 'xyze.hdr'), 'wb').write(xyz_head + b'-Y 23 +X 37\n' + rgbe.tobytes())
ref('xyze', (wide.astype(np.float64) @ np.linalg.inv(M).T).astype(np.float32), 'xyze.hdr')	# (the stored values are XYZ)
manifest['xyze']['xyz'] = True

for name, a in (('pfm_rgb', picture(17, 6)), ('pfm_grey', picture(11, 4, 1))):
	path = os.path.join(here, name + '.pfm')
	cv2.imwrite(path, a[..., ::-1] if a.ndim == 3 else a)
	back = cv2.imread(path, cv2.IMREAD_UNCHANGED)
	ref(name, back[..., ::-1] if back.ndim == 3 else back, name + '.pfm')

json.dump(manifest, open(os.path.join(here, 'manifest.json'), 'w'), indent='\t')
print('wrote', len(manifest))
