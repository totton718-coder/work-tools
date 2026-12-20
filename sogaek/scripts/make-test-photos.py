"""개발용: 사진대지 테스트 사진 생성 (실제 업무 사진 아님)
사용: python3 scripts/make-test-photos.py <출력폴더> <한글폰트.ttf>
"""
import sys, os
from PIL import Image, ImageDraw, ImageFont

out, font_path = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
big = ImageFont.truetype(font_path, 120)
small = ImageFont.truetype(font_path, 56)
specs = [
    ("20261104_090101.jpg", (1600, 1200), (70, 120, 180), "작업 전 1"),
    ("20261104_090205.jpg", (1600, 1200), (90, 140, 90), "작업 전 2"),
    ("20261104_101530.jpg", (1200, 1600), (160, 110, 60), "작업 중 (세로)"),
    ("20261104_101610.jpg", (2000, 1000), (120, 80, 150), "작업 중 (파노라마)"),
    ("20261104_113000.jpg", (1600, 1200), (180, 70, 70), "작업 후 1"),
    ("20261104_113045.png", (1200, 1200), (60, 150, 150), "작업 후 2 (PNG)"),
    ("20261104_113100.jpg", (1600, 1200), (100, 100, 100), "작업 후 3"),
]
def draw(size, color, label):
    im = Image.new("RGB", size, color)
    d = ImageDraw.Draw(im)
    w, h = size
    for i in range(0, max(w, h), 80):  # 격자 (잘림 확인용)
        d.line([(i, 0), (i, h)], fill=tuple(min(255, c + 25) for c in color), width=3)
        d.line([(0, i), (w, i)], fill=tuple(min(255, c + 25) for c in color), width=3)
    d.rectangle([6, 6, w - 7, h - 7], outline="white", width=12)  # 가장자리 (cover 잘림 확인)
    d.text((w / 2, h / 2), label, font=big, fill="white", anchor="mm")
    d.text((w / 2, 90), "▲ 위쪽", font=small, fill="yellow", anchor="mm")
    return im
for name, size, color, label in specs:
    im = draw(size, color, label)
    im.save(os.path.join(out, name), quality=90)
# 휴대폰처럼 EXIF 회전값(6 = 90° 돌려서 표시)이 들어간 사진: 저장된 픽셀은 누워 있지만 바로 보여야 정상
upright = draw((1200, 1600), (40, 90, 60), "EXIF 회전")
stored = upright.rotate(90, expand=True)  # 반시계 90° → 표시할 때 시계 90° 돌리면 바로 섬
exif = Image.Exif(); exif[0x0112] = 6
stored.save(os.path.join(out, "20261104_120000_exif.jpg"), quality=90, exif=exif.tobytes())
# 열 수 없는 파일들
open(os.path.join(out, "IMG_0001.heic"), "wb").write(os.urandom(2000))
open(os.path.join(out, "메모.txt"), "w", encoding="utf-8").write("이미지 아님")
print("\n".join(sorted(os.listdir(out))))
