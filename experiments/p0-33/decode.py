import zxingcpp as z
from PIL import Image,ImageOps
from pathlib import Path
for n,mode in [('open','nopass'),('locked','WPA')]:
 result=z.read_barcode(ImageOps.expand(Image.open(Path(__file__).parent/(n+'.png')).convert('RGB'),border=30,fill='white'))
 expected='WIFI:T:'+mode+r';S:Lab \"A\"\;\,'+(';P:practice123' if mode=='WPA' else '')+';;'
 assert result.text==expected,result.text
 print('PASS QR',mode,'exact escaped SSID and credential policy')
