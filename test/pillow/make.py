# Makes the fixtures test_pillow.ts reads: files from another encoder, each with what Pillow decodes it to as a PNG where
# that is exact. Needs Pillow (binary_bitmaps/assistant/venv has it): python3 make.py
import os
from PIL import Image

here	= os.path.dirname(os.path.abspath(__file__))
image	= Image.open(os.path.join(here, '..', 'lenna.bmp')).convert('RGB').crop((200, 200, 296, 280))

# the same image, with and without restart markers, so the same coefficients
image.save(os.path.join(here, 'restart.jpg'), quality=90, restart_marker_blocks=7)
image.save(os.path.join(here, 'norestart.jpg'), quality=90)
image.convert('L').save(os.path.join(here, 'restart-grey.jpg'), quality=90, restart_marker_rows=1)
image.convert('L').save(os.path.join(here, 'norestart-grey.jpg'), quality=90)

# LZW: codes from the high bit (TIFF) and from the low bit (GIF), long enough for the table to be cleared
for name, im in [('lzw.tif', image), ('lzw.gif', image.quantize(200))]:
	im.save(os.path.join(here, name), compression='tiff_lzw') if name.endswith('.tif') else im.save(os.path.join(here, name))
	Image.open(os.path.join(here, name)).convert('RGBA').save(os.path.join(here, name + '.png'))
