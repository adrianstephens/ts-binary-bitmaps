# Uncompressed DX10 DDS fixtures of the deep and float layouts, with the samples each must read as (floats as stored,
# integers over 8 bits scaled to 16, one channel as grey) as raw little-endian arrays and a manifest.json:
# run with assistant/venv/bin/python test/dds/make.py
import json, os, struct
import numpy as np

here = os.path.dirname(os.path.abspath(__file__))
W, H = 13, 7
y, x = np.mgrid[0:H, 0:W]

def field(c):
	return ((x * 7 + y * 13 + c * 101 + (x * y % 5) * 17) % 256) / 255.0

def dds(dxgi, data):
	ddspf = struct.pack('<II4s5I', 32, 4, b'DX10', 0, 0, 0, 0, 0)
	header = struct.pack('<7I', 124, 0x1 | 0x2 | 0x4 | 0x1000, H, W, 0, 0, 0) + bytes(44) + ddspf + struct.pack('<5I', 0x1000, 0, 0, 0, 0)
	dx10 = struct.pack('<5I', dxgi, 3, 0, 1, 0)
	return b'DDS ' + header + dx10 + data

def uf(v, mantissa):	# a non-negative float to an unsigned small float, rounding down, and back
	e = np.floor(np.log2(np.maximum(v, 2.0 ** -14))).astype(int)
	m = np.floor((v / 2.0 ** e - 1) * (1 << mantissa)).astype(int)
	bits = np.where(v < 2.0 ** -14, np.floor(v / 2.0 ** (-14 - mantissa)).astype(int), ((e + 15) << mantissa) | m)
	back = np.where(bits >> mantissa == 0, (bits & ((1 << mantissa) - 1)) * 2.0 ** (-14 - mantissa), 2.0 ** ((bits >> mantissa) - 15) * (1 + (bits & ((1 << mantissa) - 1)) / (1 << mantissa)))
	return bits, back

assert uf(np.array([1.0]), 6)[0][0] == 0x3c0 and uf(np.array([0.5]), 5)[0][0] == 14 << 5

cases = {}
f = np.stack([field(c) for c in range(4)], -1)
hdr = ((f * 4 - 0.5) * np.array([1, 2, 3, 0.25])).astype(np.float32)

cases['R32G32B32A32_FLOAT'] = (2, hdr.astype('<f4').tobytes(), hdr, 4)
cases['R32G32B32_FLOAT'] = (6, hdr[..., :3].astype('<f4').tobytes(), np.concatenate([hdr[..., :3], np.ones((H, W, 1), np.float32)], -1), 4)
h16 = hdr.astype(np.float16)
cases['R16G16B16A16_FLOAT'] = (10, h16.astype('<f2').tobytes(), h16.astype(np.float32), 4)
u16 = (f * 65535).astype(np.uint16)
cases['R16G16B16A16_UNORM'] = (11, u16.astype('<u2').tobytes(), u16, 4)
u10 = (f * 1023).astype(np.uint32)
u10[..., 3] = (f[..., 3] * 3).astype(np.uint32)
packed = u10[..., 0] | u10[..., 1] << 10 | u10[..., 2] << 20 | u10[..., 3] << 30
exp10 = np.round(u10 * 65535.0 / np.array([1023, 1023, 1023, 3])).astype(np.uint16)
cases['R10G10B10A2_UNORM'] = (24, packed.astype('<u4').tobytes(), exp10, 4)
pos = np.abs(hdr[..., :3]) * 3
(rb, rv), (gb, gv), (bb, bv) = uf(pos[..., 0], 6), uf(pos[..., 1], 6), uf(pos[..., 2], 5)
cases['R11G11B10_FLOAT'] = (26, (rb | gb << 11 | bb << 22).astype('<u4').tobytes(), np.stack([rv, gv, bv, np.ones_like(rv)], -1).astype(np.float32), 4)
cases['R32_FLOAT'] = (41, hdr[..., 0].astype('<f4').tobytes(), hdr[..., 0], 1)
cases['R16_FLOAT'] = (54, h16[..., 1].astype('<f2').tobytes(), h16[..., 1].astype(np.float32), 1)
cases['R16_UNORM'] = (56, u16[..., 2].astype('<u2').tobytes(), u16[..., 2], 1)
u8 = (f * 255).astype(np.uint8)
cases['R8_UNORM'] = (61, u8[..., 0].tobytes(), u8[..., 0], 1)

manifest = {}
for name, (dxgi, data, expected, channels) in cases.items():
	open(os.path.join(here, name + '.dds'), 'wb').write(dds(dxgi, data))
	ref = expected.astype('<f4' if expected.dtype.kind == 'f' else '<u%d' % expected.dtype.itemsize)
	ref.tofile(os.path.join(here, name + '.ref'))
	manifest[name] = dict(width=W, height=H, channels=channels, dtype=ref.dtype.str)
json.dump(manifest, open(os.path.join(here, 'manifest.json'), 'w'), indent='\t')
print('wrote', len(manifest))
