#!/bin/sh
# 사이트에 올릴 것만 _site/ 로 복사(원본·메모·스크립트는 올리지 않음)
# Cloudflare는 파일 하나가 25MiB를 넘으면 배포 전체가 실패하므로 그런 파일은 빼고 알림
set -e
cd "$(dirname "$0")/.."
mkdir -p _site
find index.html tools.js common tools -type f -size +25600k -exec echo "경고: 25MiB 초과로 제외" {} \;
find index.html tools.js common tools -type f ! -size +25600k -print0 | tar --null -cf - -T - | tar -xf - -C _site
