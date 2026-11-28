# Deep PSD fixtures (8/16/32 bits, raw/RLE/zip/zip with prediction, merged image and one layer), each checked with
# psd-tools, an independent reader, and saved with its samples as raw little-endian arrays plus a manifest.json:
# run with assistant/venv/bin/python test/psd/make.py
import json, os, struct, zlib
import numpy as np
from psd_tools import PSDImage

here = os.path.dirname(os.path.abspath(__file__))
W, H = 19, 11
y, x = np.mgrid[0:H, 0:W]

def channels(n, depth):
	out = []
	for c in range(n):
		f = ((x * 7 + y * 13 + c * 101 + (x * y % 5) * 17) % 256) / 255.0
		if depth == 8:
			out.append((f * 255).astype(np.uint8))
		elif depth == 16:
			out.append((f * 65535 - c).clip(0).astype(np.uint16))
		else:
			out.append(((f * 4 - 0.5) * (1 + c)).astype(np.float32))
	return out

def to_bytes(a, depth):
	return a.astype({8: '>u1', 16: '>u2', 32: '>f4'}[depth]).tobytes()

def packbits(row):
	out, i = bytearray(), 0
	while i < len(row):
		j = i
		while j < len(row) and j - i < 128 and row[j] == row[i]:
			j += 1
		if j - i > 1:
			out += bytes([257 - (j - i), row[i]])
			i = j
		else:
			j = i
			while j < len(row) and j - i < 128 and not (j + 1 < len(row) and row[j] == row[j + 1]):
				j += 1
			j = max(j, i + 1)
			out += bytes([j - i - 1]) + row[i:j]
			i = j
	return bytes(out)

def predict(a, depth):
	if depth == 8:
		d = a.astype(np.int16)
		d[:, 1:] = d[:, 1:] - d[:, :-1]
		return (d & 0xff).astype('>u1').tobytes()
	if depth == 16:
		d = a.astype(np.int32)
		d[:, 1:] = d[:, 1:] - d[:, :-1]
		return (d & 0xffff).astype('>u2').tobytes()
	b = np.frombuffer(a.astype('>f4').tobytes(), np.uint8).reshape(H if a.shape[0] == H else a.shape[0], -1, 4)
	b = b.transpose(0, 2, 1).reshape(a.shape[0], -1).astype(np.int16)	# (bytes in planes, most significant first)
	b[:, 1:] = b[:, 1:] - b[:, :-1]
	return (b & 0xff).astype(np.uint8).tobytes()

def code(a, depth, compression):
	h, w = a.shape
	if compression == 0:
		return struct.pack('>H', 0) + to_bytes(a, depth)
	if compression == 1:
		raw = to_bytes(a, depth)
		rows = [packbits(raw[r * len(raw) // h:(r + 1) * len(raw) // h]) for r in range(h)]
		return struct.pack('>H', 1) + b''.join(struct.pack('>H', len(r)) for r in rows) + b''.join(rows)
	if compression == 2:
		return struct.pack('>H', 2) + zlib.compress(to_bytes(a, depth))
	return struct.pack('>H', 3) + zlib.compress(predict(a, depth))

def psd(chans, depth, compression, mode=3):
	n = len(chans)
	head = b'8BPS' + struct.pack('>H6xHIIHH', 1, n, H, W, depth, mode)
	# one layer covering the picture, its channels coded like the merged image's
	ids = list(range(n - 1)) + [-1] if n == 4 else list(range(n))
	coded = [code(chans[i], depth, compression)[0:] for i in range(n)]
	name = b'\x05layer\x00\x00'
	extra = struct.pack('>I', 0) + struct.pack('>I', 0) + name
	record = struct.pack('>iiiiH', 0, 0, H, W, n) + b''.join(struct.pack('>hI', ids[i], len(coded[i])) for i in range(n))
	record += b'8BIMnorm' + struct.pack('>BBBB', 255, 0, 0, 0) + struct.pack('>I', len(extra)) + extra
	layer_info = struct.pack('>h', n == 4 and -1 or 1) + record + b''.join(coded)
	if len(layer_info) & 1:
		layer_info += b'\0'
	lmi = struct.pack('>I', len(layer_info)) + layer_info + struct.pack('>I', 0)
	merged = code(np.concatenate(chans, 0), depth, compression)
	if compression == 1:	# (the merged image's RLE counts are all rows of all channels, then all rows)
		merged = struct.pack('>H', 1) + b''.join(code(c, depth, 1)[2:2 + 2 * H] for c in chans) + b''.join(code(c, depth, 1)[2 + 2 * H:] for c in chans)
	return head + struct.pack('>I', 0) + struct.pack('>I', 0) + struct.pack('>I', len(lmi)) + lmi + merged

manifest = {}
for depth in (8, 16, 32):
	for compression, cname in ((0, 'raw'), (1, 'rle'), (2, 'zip'), (3, 'zippred')):
		for n, mode, mname in ((3, 3, 'rgb'), (4, 3, 'rgba'), (1, 1, 'grey')):
			chans = channels(n, depth)
			name = f'd{depth}_{mname}_{cname}'
			data = psd(chans, depth, compression, mode)
			open(os.path.join(here, name + '.psd'), 'wb').write(data)
			img = PSDImage.open(os.path.join(here, name + '.psd'))
			layer = img[0].numpy() if len(img) else None
			ref = np.stack(chans, -1)
			check = img.numpy() if n != 4 else layer	# (Photoshop mattes a merged image with alpha on white)
			scale = {8: 255.0, 16: 65535.0, 32: 1.0}[depth]
			if check.shape[-1] != ref.shape[-1]:
				check = check[..., :ref.shape[-1]]
			assert np.allclose(check * (1 if depth == 32 else scale), ref, atol=0.6 if depth != 32 else 1e-6), (name, abs(check * scale - ref).max())
			ref.astype('<f4' if depth == 32 else '<u%d' % (depth // 8)).tofile(os.path.join(here, name + '.ref'))
			manifest[name] = dict(width=W, height=H, channels=n, depth=depth)
json.dump(manifest, open(os.path.join(here, 'manifest.json'), 'w'), indent='\t')
print('wrote', len(manifest))
